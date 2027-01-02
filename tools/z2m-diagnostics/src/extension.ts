// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 SMLIGHT

import timersPromises from "node:timers/promises";
import {ZnpCommandStatus} from "zigbee-herdsman/dist/adapter/z-stack/constants/common.js";
import {Subsystem, Type} from "zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js";
import type {ZpiObjectPayload} from "zigbee-herdsman/dist/adapter/z-stack/znp/tstype.js";
import type {ZpiObject} from "zigbee-herdsman/dist/adapter/z-stack/znp/zpiObject.js";
import {
    AF_DATA_CONFIRM,
    AF_INCOMING_MSG,
    AF_INCOMING_MSG_EXT,
    AF_INCOMING_MSG_ZS,
    CAPS_COBS_MUX,
    CAPS_EXT_CONFIRM,
    CAPS_EXT_INCOMING,
    INTER_CMD_DELAY_MS,
    LOG_NS,
    MAX_CORRELATION_MAP,
    MAX_RING_EVENTS,
    MAX_TOPO_PAGES,
    MIN_SNAPSHOT_INTERVAL_MS,
    MT_CAP_ZS,
    QUEUE_TIMEOUT_EXTRA_MS,
    REQUEST_TOPIC,
    RESPONSE_TOPIC,
    registerZeroStackSysCommands,
    SREQ_TIMEOUT_MS,
    SYS_MODEL_NAME,
    SYS_ZS_CAPS,
    SYS_ZS_DIAG_STATS,
    SYS_ZS_DUP_STATS,
    SYS_ZS_TOPOLOGY_DUMP,
    TOPO_PAGE_DELAY_MS,
} from "./constants.ts";
import {
    computeDiagStatsDelta,
    decodeDiagStats,
    decodeDupStats,
    decodeExtDataConfirm,
    decodeIncomingMsg,
    decodeIncomingMsgExt,
    decodeSysZsCaps,
    decodeTopologyPage,
    summarizeTopology,
} from "./decoders.ts";
import type {
    AfTelemetryAccumulator,
    AfTelemetrySummary,
    BridgeResponseEnvelope,
    CoordinatorSnapshot,
    DiagnosticsEvent,
    DiagnosticsSnapshot,
    DiagStats,
    DiagStatsDelta,
    DupStats,
    IncomingMsgInfo,
    MqttMessageData,
    SysZsCaps,
    TopologyEntry,
    TopologySnapshot,
    Z2mEventBus,
    Z2mLogger,
    Z2mLogMessage,
    Z2mMqtt,
    Z2mSettings,
    Z2mZigbee,
    ZnpRequestFn,
    ZnpRuntime,
} from "./types.ts";
import {hex16, parseUnpiFrames, statusName} from "./unpi.ts";

const NO_ACK_STATUSES = new Set<number>([ZnpCommandStatus.MAC_NO_ACK, ZnpCommandStatus.APS_NO_ACK, ZnpCommandStatus.NWK_NO_ACK]);

export function newAfStats(): AfTelemetryAccumulator {
    return {
        tx: {
            confirms: 0,
            mac_retries: 0,
            aps_retries: 0,
            no_ack: 0,
            ack_rssi_samples: 0,
            ack_rssi_sum: 0,
            ack_rssi_min: null,
            ack_lqi_sum: 0,
            status_counts: {},
        },
        rx: {
            frames: 0,
            direct: 0,
            relayed: 0,
            lqi_sum: 0,
            lqi_min: null,
            radius_min: null,
            rssi_samples: 0,
            rssi_sum: 0,
            rssi_min: null,
            hops_max: null,
            source_routed: null,
        },
    };
}

export class ZeroStackDiagnosticsExtension {
    public active = false;
    public inFlight = false;
    public extConfirmActive = false;
    public extIncomingActive = false;
    public znp: ZnpRuntime | null = null;
    public txByTransId = new Map<number, {dst?: string; cluster?: string}>();

    private readonly zigbee: Z2mZigbee;
    private readonly mqtt: Z2mMqtt;
    private readonly eventBus: Z2mEventBus;
    private readonly settings: Z2mSettings;
    private readonly logger: Z2mLogger;
    private wantCaps = CAPS_EXT_CONFIRM;
    private capsRequested = false;
    private droppingExtIncoming = false;
    private lastSnapshotMs = 0;
    private prevDiagStats: {stats: DiagStats; timestampMs: number} | null = null;
    private events: DiagnosticsEvent[] = [];
    private afStats: AfTelemetryAccumulator = newAfStats();
    private tapRxBuf: Buffer = Buffer.alloc(0);
    private pendingSrsps: Array<{cmd1: number; captured: Buffer | null}> = [];
    private ownRequestDepth = 0;
    private boundOnZnpReceived: ((obj: ZpiObject<"Response">) => void) | null = null;
    private boundOnTransportData: ((chunk: Buffer) => void) | null = null;
    private origZnpRequest: ZnpRequestFn | null = null;
    private abortController = new AbortController();

    constructor(
        zigbee: Z2mZigbee,
        mqtt: Z2mMqtt,
        _state: unknown,
        _publishEntityState: unknown,
        eventBus: Z2mEventBus,
        _enableDisable: unknown,
        _restart: unknown,
        _addExt: unknown,
        settings: Z2mSettings,
        logger: Z2mLogger,
    ) {
        this.zigbee = zigbee;
        this.mqtt = mqtt;
        this.eventBus = eventBus;
        this.settings = settings;
        this.logger = logger;
    }

    public get aborted(): boolean {
        return this.abortController.signal.aborted;
    }

    private log(level: "debug" | "info" | "warning" | "error", msg: Z2mLogMessage): void {
        this.logger[level](msg, LOG_NS);
    }

    private logIncoming(m: IncomingMsgInfo): void {
        if (m.flags !== null) {
            this.log(
                "debug",
                () =>
                    `zs:af_rx src=${m.src} ep=${m.src_endpoint} cluster=${m.cluster} mac_src=${m.mac_src} lqi=${m.lqi} rssi=${m.rssi} hops=${m.hops} radius=${m.radius} sr=${m.source_routed ? 1 : 0}`,
            );
        }
    }

    private pushEvent(evt: {type: string; [key: string]: unknown}): void {
        if (this.events.length >= MAX_RING_EVENTS) this.events.shift();
        this.events.push({ts: new Date().toISOString(), ...evt});
    }

    private rememberTx(transId: number | undefined, meta: {dst?: string; cluster?: string}): void {
        if (typeof transId !== "number") return;
        if (this.txByTransId.size >= MAX_CORRELATION_MAP) {
            const oldest = this.txByTransId.keys().next().value;
            if (oldest !== undefined) this.txByTransId.delete(oldest);
        }
        this.txByTransId.set(transId, meta);
    }

    private resolveZnp(): ZnpRuntime | null {
        const znp = this.zigbee.zhController?.adapter?.znp;
        if (!znp || !("transport" in znp) || !znp.transport || typeof znp.requestWithReply !== "function") {
            return null;
        }
        return znp;
    }

    private sendOwnRequestWithReply(
        znp: ZnpRuntime,
        subsystem: Subsystem,
        command: string,
        payload: ZpiObjectPayload,
        timeoutMs: number,
    ): Promise<ZpiObject> {
        this.ownRequestDepth++;
        try {
            return znp.requestWithReply(subsystem, command, payload, undefined, timeoutMs);
        } finally {
            this.ownRequestDepth--;
        }
    }

    private async raceWithDeadline<T>(promise: Promise<T>, timeoutMs: number, label: string, allowAborted = false): Promise<T> {
        // Prevent unhandled rejections if the caller aborts or times out before the inner Znp promise settles.
        promise.catch(() => {});
        const stopSignal = this.abortController.signal;
        if (!allowAborted && stopSignal.aborted) {
            throw new Error("Extension stopped");
        }
        const timerAc = new AbortController();
        const signal = allowAborted ? timerAc.signal : AbortSignal.any([stopSignal, timerAc.signal]);
        const deadline = timersPromises.setTimeout(timeoutMs, undefined, {signal}).then(
            () => {
                throw new Error(`${label} queue timeout`);
            },
            () => {
                throw new Error("Extension stopped");
            },
        );
        deadline.catch(() => {});
        try {
            return await Promise.race([promise, deadline]);
        } finally {
            timerAc.abort();
        }
    }

    private async sleep(ms: number): Promise<void> {
        if (this.abortController.signal.aborted) throw new Error("Extension stopped");
        try {
            await timersPromises.setTimeout(ms, undefined, {signal: this.abortController.signal});
        } catch (err) {
            if (this.abortController.signal.aborted) throw new Error("Extension stopped");
            throw err;
        }
    }

    private attachTransportTap(znp: ZnpRuntime): void {
        if (this.boundOnTransportData) return;
        this.tapRxBuf = Buffer.alloc(0);
        this.boundOnTransportData = (chunk: Buffer) => this.onTransportTap(chunk);
        znp.transport.on("data", this.boundOnTransportData);
    }

    private detachTransportTap(): void {
        if (this.znp && this.boundOnTransportData) {
            this.znp.transport.off("data", this.boundOnTransportData);
        }
        this.boundOnTransportData = null;
        this.tapRxBuf = Buffer.alloc(0);
        this.pendingSrsps.length = 0;
    }

    private async negotiateExtCaps(): Promise<SysZsCaps | null> {
        this.capsRequested = true;
        const raw = await this.sendSysSreq("zsCaps", SYS_ZS_CAPS, {data: Buffer.from([0x01, this.wantCaps, 0x01])});
        const caps = decodeSysZsCaps(raw);
        const ok = Boolean(caps && caps.status === ZnpCommandStatus.SUCCESS);
        this.extConfirmActive = ok && caps !== null && (caps.have & CAPS_EXT_CONFIRM) !== 0;
        this.extIncomingActive = ok && caps !== null && (caps.have & CAPS_EXT_INCOMING) !== 0;
        return caps;
    }

    async start(): Promise<void> {
        if (!this.zigbee.zhController) {
            this.log(
                "warning",
                "Zigbee2MQTT 2.14.3+ (zigbee-herdsman 11.2.0+) is required (zigbee.zhController unavailable); extension inactive (no-op).",
            );
            return;
        }
        const rawZnp = this.zigbee.zhController.adapter?.znp;
        if (!rawZnp) {
            this.log("info", "Active adapter is not Z-Stack UNPI; extension inactive (no-op).");
            return;
        }
        const znp = this.resolveZnp();
        if (!znp) {
            this.log("warning", "Zigbee2MQTT 2.14.3+ (zigbee-herdsman 11.2.0+) is required (znp.transport unavailable); extension inactive (no-op).");
            return;
        }
        registerZeroStackSysCommands();
        this.znp = znp;
        this.abortController = new AbortController();
        this.attachTransportTap(znp);

        try {
            const pingRes = await this.raceWithDeadline(
                this.sendOwnRequestWithReply(znp, Subsystem.SYS, "ping", {}, SREQ_TIMEOUT_MS),
                SREQ_TIMEOUT_MS + QUEUE_TIMEOUT_EXTRA_MS,
                "SYS_PING",
            );
            if (this.aborted) return;
            const pingCaps = typeof pingRes.payload.capabilities === "number" ? pingRes.payload.capabilities : 0;
            if ((pingCaps & MT_CAP_ZS) === 0) {
                this.log("info", "Coordinator does not advertise MT_CAP_ZS (0x2000); extension inactive (no-op).");
                this.detachTransportTap();
                this.znp = null;
                return;
            }
            const probe = decodeSysZsCaps(await this.sendSysSreq("zsCaps", SYS_ZS_CAPS, {data: Buffer.alloc(0)}));
            if (this.aborted) return;
            if (probe && (probe.have & CAPS_COBS_MUX) !== 0) {
                this.log("info", "CAPS_COBS_MUX is already active (zs-herdsman); extension inactive (no-op).");
                this.detachTransportTap();
                this.znp = null;
                return;
            }
            // Gate CAPS_EXT_INCOMING strictly on CAPS_FEATURE_PASSIVE_TELEMETRY (0x4000):
            // v1.0.x lacks bit 14 and stays on 0x02; v1.1.0+ advertises bit 14 and uses the 3 B trailer on 0x44 0x81.
            this.wantCaps = probe?.supports_passive_telemetry ? CAPS_EXT_CONFIRM | CAPS_EXT_INCOMING : CAPS_EXT_CONFIRM;
            await this.negotiateExtCaps();
            if (this.aborted) return;
        } catch (err) {
            if (this.aborted) return;
            const msg = err instanceof Error ? err.message : String(err);
            this.log("warning", `Initial ZeroStack capability probe failed (${msg}); continuing passively.`);
        }

        if (this.aborted) return;

        this.active = true;
        this.boundOnZnpReceived = (obj: ZpiObject<"Response">) => this.onZnpReceived(obj);
        znp.on("received", this.boundOnZnpReceived);

        if (typeof znp.request === "function" && !znp.request.zsDiagWrapped) {
            const orig = znp.request.bind(znp);
            const wrapped: ZnpRequestFn = (subsystem, command, payload, waiterID, timeout, expectedStatuses) => {
                const dst = payload?.dstaddr;
                const cluster = payload?.clusterid;
                const formattedDst = typeof dst === "number" ? hex16(dst) : typeof dst === "string" ? dst : undefined;
                const formattedCluster = typeof cluster === "number" ? hex16(cluster) : typeof cluster === "string" ? cluster : undefined;
                const isOwn = this.ownRequestDepth > 0;
                if (command === "dataRequest" || command === "dataRequestSrcRtg" || command === "dataRequestExt") {
                    const tid = payload?.transid;
                    this.rememberTx(typeof tid === "number" ? tid : undefined, {
                        dst: formattedDst,
                        cluster: formattedCluster,
                    });
                } else if (command === "extRouteDisc") {
                    const routeDst = payload?.dstAddr;
                    this.pushEvent({
                        type: "extRouteDisc",
                        dst: typeof routeDst === "number" ? hex16(routeDst) : routeDst,
                        options: payload?.options,
                        radius: payload?.radius,
                    });
                }
                const promise = orig(subsystem, command, payload, waiterID, timeout, expectedStatuses);
                if (!isOwn) {
                    promise?.catch?.((err: unknown) => {
                        const msg = err instanceof Error ? err.message : String(err);
                        this.pushEvent({
                            type: "sreq_error",
                            subsystem,
                            command,
                            dst: formattedDst,
                            cluster: formattedCluster,
                            error: msg.slice(0, 160),
                        });
                    });
                }
                return promise;
            };
            wrapped.zsDiagWrapped = true;
            this.origZnpRequest = znp.request;
            znp.request = wrapped;
        }

        this.eventBus.onMQTTMessage(this, (data) =>
            this.onMQTTMessage(data).catch((err: unknown) => {
                this.log("error", `Diagnostics error: ${err instanceof Error ? err.message : String(err)}`);
            }),
        );
        this.log(
            "info",
            `Started (ext_confirm=${this.extConfirmActive}, ext_incoming=${this.extIncomingActive}). Trigger snapshot via MQTT topic "${REQUEST_TOPIC}".`,
        );
    }

    async stop(): Promise<void> {
        const shouldRestore = (this.capsRequested || this.extConfirmActive || this.extIncomingActive) && Boolean(this.znp?.transport?.isOpen);
        this.capsRequested = false;
        this.extConfirmActive = false;
        this.extIncomingActive = false;
        this.droppingExtIncoming = false;
        this.active = false;
        this.abortController.abort(new Error("Extension stopped"));
        this.eventBus.removeListeners(this);

        if (shouldRestore) {
            try {
                await this.sendSysSreq("zsCaps", SYS_ZS_CAPS, {data: Buffer.from([0x01, 0x00, 0x01])}, 500, true);
            } catch (err) {
                this.log("warning", `Best-effort SYS_ZS_CAPS restore on stop failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        }

        if (this.znp) {
            if (this.boundOnZnpReceived) this.znp.off("received", this.boundOnZnpReceived);
            if (this.origZnpRequest && this.znp.request?.zsDiagWrapped) this.znp.request = this.origZnpRequest;
        }
        this.detachTransportTap();
        this.boundOnZnpReceived = null;
        this.origZnpRequest = null;
        this.znp = null;
        this.txByTransId.clear();
        this.events.length = 0;
        this.prevDiagStats = null;
        this.afStats = newAfStats();
    }

    private recordIncoming(m: IncomingMsgInfo): void {
        const rx = this.afStats.rx;
        rx.frames++;
        if (m.direct === true) rx.direct++;
        else if (m.direct === false) rx.relayed++;
        rx.lqi_sum += m.lqi;
        if (rx.lqi_min === null || m.lqi < rx.lqi_min) rx.lqi_min = m.lqi;
        if (m.radius !== null && (rx.radius_min === null || m.radius < rx.radius_min)) rx.radius_min = m.radius;
        if (m.rssi !== null) {
            rx.rssi_samples++;
            rx.rssi_sum += m.rssi;
            if (rx.rssi_min === null || m.rssi < rx.rssi_min) rx.rssi_min = m.rssi;
        }
        if (m.hops !== null && (rx.hops_max === null || m.hops > rx.hops_max)) rx.hops_max = m.hops;
        if (m.source_routed !== null) {
            rx.source_routed = (rx.source_routed ?? 0) + (m.source_routed ? 1 : 0);
        }
    }

    private onTransportTap(chunk: Buffer): void {
        if (!this.boundOnTransportData) return;
        this.tapRxBuf = this.tapRxBuf.length > 0 ? Buffer.concat([this.tapRxBuf, chunk]) : Buffer.from(chunk);
        const {frames, remaining} = parseUnpiFrames(this.tapRxBuf);
        this.tapRxBuf = remaining;
        for (const f of frames) {
            if (f.type === Type.SRSP && f.subsystem === Subsystem.SYS) {
                const entry = this.pendingSrsps.find((pending) => pending.cmd1 === f.commandID && pending.captured === null);
                if (entry) entry.captured = f.data;
                continue;
            }
            if (!this.active || this.aborted || f.type !== Type.AREQ || f.subsystem !== Subsystem.AF) continue;
            if (f.commandID === AF_DATA_CONFIRM && f.data.length === 10) {
                const c = decodeExtDataConfirm(f.data);
                if (!c) continue;
                const tx = this.afStats.tx;
                tx.confirms++;
                tx.mac_retries += c.mac_retries;
                tx.aps_retries += c.aps_retries;
                tx.status_counts[c.status_name] = (tx.status_counts[c.status_name] || 0) + 1;
                if (NO_ACK_STATUSES.has(c.status)) {
                    tx.no_ack++;
                }
                if (c.ack_rssi !== null) {
                    tx.ack_rssi_samples++;
                    tx.ack_rssi_sum += c.ack_rssi;
                    tx.ack_lqi_sum += c.ack_lqi ?? 0;
                    if (tx.ack_rssi_min === null || c.ack_rssi < tx.ack_rssi_min) tx.ack_rssi_min = c.ack_rssi;
                }
                const corr = this.txByTransId.get(c.trans_id);
                this.txByTransId.delete(c.trans_id);
                const cluster = corr?.cluster ?? null;
                this.log(
                    "debug",
                    () =>
                        `zs:af_confirm dst=${c.dst} ep=${c.endpoint} cluster=${cluster} tid=${c.trans_id} status=${c.status_name} mac_retries=${c.mac_retries} aps_retries=${c.aps_retries} ack_rssi=${c.ack_rssi} ack_lqi=${c.ack_lqi}`,
                );
                if (c.status !== ZnpCommandStatus.SUCCESS || c.mac_retries > 0 || c.aps_retries > 0) {
                    this.pushEvent({type: "extDataConfirm", cluster: corr?.cluster, ...c});
                }
            } else if (f.commandID === AF_INCOMING_MSG) {
                const m = decodeIncomingMsg(f.data);
                if (m) {
                    this.logIncoming(m);
                    this.recordIncoming(m);
                }
            } else if (f.commandID === AF_INCOMING_MSG_EXT) {
                const m = decodeIncomingMsgExt(f.data);
                if (m) {
                    this.logIncoming(m);
                    this.recordIncoming(m);
                }
            } else if (f.commandID === AF_INCOMING_MSG_ZS && !this.droppingExtIncoming) {
                this.droppingExtIncoming = true;
                this.extIncomingActive = false;
                this.wantCaps = CAPS_EXT_CONFIRM;
                this.log("warning", "Unexpected AF_INCOMING_MSG_ZS (0x44 0x84) observed; dropping CAPS_EXT_INCOMING back to 0x02.");
                this.negotiateExtCaps()
                    .catch((err: unknown) => {
                        this.log("warning", `Failed to clear CAPS_EXT_INCOMING after 0x44 0x84: ${err instanceof Error ? err.message : String(err)}`);
                    })
                    .finally(() => {
                        this.droppingExtIncoming = false;
                    });
            }
        }
    }

    private onZnpReceived(obj: ZpiObject<"Response">): void {
        const name = obj?.command?.name;
        const p = obj?.payload;
        if (!name || !p) return;
        if (name === "dataConfirm") {
            if (this.extConfirmActive) {
                // Keep txByTransId entry intact for onTransportTap (which runs right after Znp's own listener).
                return;
            }
            const tid = p.transid;
            const tx = typeof tid === "number" ? this.txByTransId.get(tid) : undefined;
            if (typeof tid === "number") this.txByTransId.delete(tid);
            if (typeof p.status === "number" && p.status !== ZnpCommandStatus.SUCCESS) {
                this.pushEvent({
                    type: "dataConfirm",
                    status: p.status,
                    status_name: statusName(p.status),
                    endpoint: p.endpoint,
                    trans_id: tid,
                    dst: tx?.dst,
                    cluster: tx?.cluster,
                });
            }
        } else if (name === "resetInd") {
            this.extConfirmActive = false;
            this.extIncomingActive = false;
            this.capsRequested = false;
            this.prevDiagStats = null;
            this.pushEvent({type: "resetInd", reason: p.reason});
            if (this.active && !this.aborted) {
                this.negotiateExtCaps().catch((err: unknown) =>
                    this.log("warning", `Failed to re-enable extended AF caps after reset: ${err instanceof Error ? err.message : String(err)}`),
                );
            }
        }
    }

    async sendSysSreq(command: string, cmd1: number, payload: ZpiObjectPayload, timeoutMs = SREQ_TIMEOUT_MS, allowAborted = false): Promise<Buffer> {
        if (this.aborted && !allowAborted) throw new Error("Extension stopped");
        const znp = this.znp;
        if (!znp?.transport?.isOpen) throw new Error("ZNP transport is not open");

        const entry: {cmd1: number; captured: Buffer | null} = {cmd1, captured: null};
        this.pendingSrsps.push(entry);
        try {
            const reqPromise = this.sendOwnRequestWithReply(znp, Subsystem.SYS, command, payload, timeoutMs);
            await this.raceWithDeadline(reqPromise, timeoutMs + QUEUE_TIMEOUT_EXTRA_MS, `SYS ${command}`, allowAborted);
            if (entry.captured === null) {
                throw new Error(`SYS ${command} SRSP payload not captured`);
            }
            return entry.captured;
        } finally {
            const idx = this.pendingSrsps.indexOf(entry);
            if (idx >= 0) this.pendingSrsps.splice(idx, 1);
        }
    }

    private async trySreq<T>(
        command: string,
        cmd1: number,
        payload: ZpiObjectPayload,
        label: string,
        errors: string[] | null,
        decodeFn: (raw: Buffer) => T | null,
    ): Promise<T | null> {
        try {
            const raw = await this.sendSysSreq(command, cmd1, payload);
            await this.sleep(INTER_CMD_DELAY_MS);
            const decoded = decodeFn(raw);
            if (decoded === null && errors) {
                errors.push(`${label}: malformed response (${raw.length} B)`);
            }
            return decoded;
        } catch (err) {
            if (this.aborted) throw err;
            if (errors) errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
            return null;
        }
    }

    private isMatchingRequestTopic(topic: string): boolean {
        const baseTopic = this.settings.get().mqtt.base_topic;
        return topic === `${baseTopic}/${REQUEST_TOPIC}` || topic === REQUEST_TOPIC;
    }

    private makeEnvelope<T>(data: T, status: "ok" | "error", error?: string, transaction?: unknown): BridgeResponseEnvelope<T> {
        const env: BridgeResponseEnvelope<T> = {data, status};
        if (error !== undefined) env.error = error;
        if (transaction !== undefined) env.transaction = transaction;
        return env;
    }

    private async onMQTTMessage(data: MqttMessageData): Promise<void> {
        if (!this.active || this.aborted || typeof data?.topic !== "string") return;
        if (!this.isMatchingRequestTopic(data.topic)) return;

        let opts: {include_topology_entries?: unknown; reset_hwm?: unknown; transaction?: unknown} = {};
        if (typeof data.message === "string" && data.message.trim()) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(data.message);
            } catch {
                await this.publishResponse(this.makeEnvelope({}, "error", "Invalid JSON payload"));
                return;
            }
            if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
                await this.publishResponse(this.makeEnvelope({}, "error", "Invalid request payload: expected JSON object"));
                return;
            }
            opts = parsed as {include_topology_entries?: unknown; reset_hwm?: unknown; transaction?: unknown};
        }

        const transaction = opts.transaction;
        const now = Date.now();
        if (this.inFlight) {
            await this.publishResponse(this.makeEnvelope({}, "error", "Snapshot already in progress", transaction));
            return;
        }
        if (now - this.lastSnapshotMs < MIN_SNAPSHOT_INTERVAL_MS) {
            const retryAfterMs = MIN_SNAPSHOT_INTERVAL_MS - (now - this.lastSnapshotMs);
            await this.publishResponse(this.makeEnvelope({retry_after_ms: retryAfterMs}, "error", "Rate limited", transaction));
            return;
        }

        this.inFlight = true;
        this.lastSnapshotMs = now;
        try {
            const snapshot = await this.collectSnapshot({
                includeTopologyEntries: Boolean(opts.include_topology_entries),
                resetHwm: opts.reset_hwm === true,
            });
            if (this.active && !this.aborted) {
                await this.publishResponse(this.makeEnvelope(snapshot, "ok", undefined, transaction));
            }
        } catch (err) {
            if (this.active && !this.aborted) {
                const msg = err instanceof Error ? err.message : String(err);
                await this.publishResponse(this.makeEnvelope({}, "error", msg, transaction));
            }
        } finally {
            this.inFlight = false;
        }
    }

    private async publishResponse(payload: BridgeResponseEnvelope<unknown>): Promise<void> {
        if (this.active && !this.aborted) {
            await this.mqtt.publish(RESPONSE_TOPIC, JSON.stringify(payload), {});
        }
    }

    private async collectCoordinatorInfo(errors: string[]): Promise<CoordinatorSnapshot> {
        const info: CoordinatorSnapshot = {
            ieee: null,
            pan_id: null,
            ext_pan_id: null,
            channel: null,
            version: null,
            model_name: null,
        };
        try {
            info.ieee = this.zigbee.firstCoordinatorEndpoint()?.getDevice()?.ieeeAddr ?? null;
        } catch (err) {
            errors.push(`coordinator.ieee: ${err instanceof Error ? err.message : String(err)}`);
        }
        try {
            info.version = await this.zigbee.getCoordinatorVersion();
        } catch (err) {
            errors.push(`coordinator.version: ${err instanceof Error ? err.message : String(err)}`);
        }
        try {
            const np = await this.zigbee.getNetworkParameters();
            info.pan_id = hex16(np.panID);
            info.ext_pan_id = np.extendedPanID;
            info.channel = np.channel;
        } catch (err) {
            errors.push(`coordinator.network_parameters: ${err instanceof Error ? err.message : String(err)}`);
        }
        return info;
    }

    private async collectTopology(extended22: boolean, includeEntries: boolean, errors: string[]): Promise<TopologySnapshot> {
        const allEntries: TopologyEntry[] = [];
        let cursor = 0;
        let firstGeneration: number | null = null;
        let generationChanged = false;
        let entryBytes = extended22 ? 22 : 18;
        let pages = 0;

        for (let page = 0; page < MAX_TOPO_PAGES; page++) {
            const raw = await this.sendSysSreq("zsTopologyDump", SYS_ZS_TOPOLOGY_DUMP, {cursor});
            const decoded = decodeTopologyPage(raw, extended22);
            if (!decoded) {
                errors.push(`SYS_ZS_TOPOLOGY_DUMP(cursor=${cursor}): malformed frame (${raw.length} B)`);
                break;
            }
            if (decoded.status !== ZnpCommandStatus.SUCCESS) {
                errors.push(`SYS_ZS_TOPOLOGY_DUMP(cursor=${cursor}): status=${statusName(decoded.status)}`);
                break;
            }
            if (firstGeneration === null) firstGeneration = decoded.generation;
            else if (decoded.generation !== firstGeneration) generationChanged = true;
            if (decoded.count > 0) entryBytes = decoded.entryLen;
            pages++;
            allEntries.push(...decoded.entries);
            if (decoded.next === 0xffff) {
                cursor = 0xffff;
                break;
            }
            if (decoded.next <= cursor) {
                errors.push(`SYS_ZS_TOPOLOGY_DUMP(cursor=${cursor}): non-advancing cursor (next=${decoded.next})`);
                break;
            }
            cursor = decoded.next;
            await this.sleep(TOPO_PAGE_DELAY_MS);
        }

        return {
            entry_bytes: entryBytes,
            generation: firstGeneration,
            generation_changed: generationChanged,
            pages,
            truncated: cursor !== 0xffff,
            summary: summarizeTopology(allEntries, entryBytes === 22),
            entries: includeEntries ? allEntries : undefined,
        };
    }

    private summarizeAfTelemetry(): AfTelemetrySummary {
        const {tx, rx} = this.afStats;
        return {
            ext_confirm_active: this.extConfirmActive,
            ext_incoming_active: this.extIncomingActive,
            tx: {
                confirms: tx.confirms,
                mac_retries: tx.mac_retries,
                aps_retries: tx.aps_retries,
                no_ack: tx.no_ack,
                ack_rssi_min: tx.ack_rssi_min,
                ack_rssi_avg: tx.ack_rssi_samples ? Math.round(tx.ack_rssi_sum / tx.ack_rssi_samples) : null,
                ack_lqi_avg: tx.ack_rssi_samples ? Math.round(tx.ack_lqi_sum / tx.ack_rssi_samples) : null,
                status_counts: {...tx.status_counts},
            },
            rx: {
                frames: rx.frames,
                direct: rx.direct,
                relayed: rx.relayed,
                lqi_min: rx.lqi_min,
                lqi_avg: rx.frames ? Math.round(rx.lqi_sum / rx.frames) : null,
                radius_min: rx.radius_min,
                rssi_min: rx.rssi_min,
                rssi_avg: rx.rssi_samples ? Math.round(rx.rssi_sum / rx.rssi_samples) : null,
                hops_max: rx.hops_max,
                source_routed: rx.source_routed,
            },
        };
    }

    private async collectSnapshot({includeTopologyEntries = false, resetHwm = false} = {}): Promise<DiagnosticsSnapshot> {
        const startedAtMs = Date.now();
        const startedAt = new Date(startedAtMs).toISOString();
        const errors: string[] = [];
        const coordinator = await this.collectCoordinatorInfo(errors);

        let pingCaps = 0;
        let isZeroStack = false;
        try {
            const znp = this.znp;
            if (!znp) throw new Error("ZNP is not available");
            const pingRes = await this.raceWithDeadline(
                this.sendOwnRequestWithReply(znp, Subsystem.SYS, "ping", {}, SREQ_TIMEOUT_MS),
                SREQ_TIMEOUT_MS + QUEUE_TIMEOUT_EXTRA_MS,
                "SYS_PING",
            );
            pingCaps = typeof pingRes.payload.capabilities === "number" ? pingRes.payload.capabilities : 0;
            isZeroStack = (pingCaps & MT_CAP_ZS) !== 0;
            await this.sleep(INTER_CMD_DELAY_MS);
        } catch (err) {
            if (this.aborted) throw err;
            errors.push(`SYS_PING: ${err instanceof Error ? err.message : String(err)}`);
        }

        let caps: SysZsCaps | null = null;
        let diagStats: DiagStats | null = null;
        let diagStatsDelta: DiagStatsDelta | null = null;
        let dupStats: DupStats | null = null;
        let topology: TopologySnapshot | null = null;

        if (isZeroStack) {
            coordinator.model_name = await this.trySreq("zsModelName", SYS_MODEL_NAME, {}, "SYS_MODEL_NAME", null, (b) => {
                if (b.length === 0) return null;
                const nul = b.indexOf(0);
                return (nul >= 0 ? b.subarray(0, nul) : b).toString("utf8").trim() || null;
            });
            caps = await this.trySreq("zsCaps", SYS_ZS_CAPS, {data: Buffer.alloc(0)}, "SYS_ZS_CAPS", errors, decodeSysZsCaps);
            if (caps?.supports_passive_telemetry) {
                diagStats = await this.trySreq(
                    "zsDiagStats",
                    SYS_ZS_DIAG_STATS,
                    {flags: resetHwm ? 0x01 : 0x00},
                    "SYS_ZS_DIAG_STATS",
                    errors,
                    decodeDiagStats,
                );
                if (diagStats !== null) {
                    if (this.prevDiagStats !== null) {
                        diagStatsDelta = computeDiagStatsDelta(this.prevDiagStats.stats, diagStats, startedAtMs - this.prevDiagStats.timestampMs);
                    }
                    this.prevDiagStats = {stats: diagStats, timestampMs: startedAtMs};
                }
            }
            if (caps?.supports_dup_stats) {
                dupStats = await this.trySreq("zsDupStats", SYS_ZS_DUP_STATS, {flags: 0x01}, "SYS_ZS_DUP_STATS", errors, decodeDupStats);
            }
            if (caps?.supports_topology) {
                try {
                    topology = await this.collectTopology(caps.supports_passive_telemetry, includeTopologyEntries, errors);
                } catch (err) {
                    if (this.aborted) throw err;
                    errors.push(`SYS_ZS_TOPOLOGY_DUMP: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
        }

        return {
            schema_version: 1,
            timestamp: startedAt,
            is_zerostack: isZeroStack,
            ping_capabilities: hex16(pingCaps),
            coordinator,
            capabilities: caps,
            af_telemetry: this.summarizeAfTelemetry(),
            diag_stats: diagStats,
            diag_stats_delta: diagStatsDelta,
            dup_stats: dupStats,
            topology,
            recent_events: this.events.slice(),
            errors,
        };
    }
}
