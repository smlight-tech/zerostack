// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 SMLIGHT

import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import test from "node:test";
import {fileURLToPath} from "node:url";
import vm from "node:vm";
import {type AdapterTypes, setLogger} from "zigbee-herdsman";
import {AdapterTransport} from "zigbee-herdsman/dist/adapter/transport.js";
import {ZnpCommandStatus} from "zigbee-herdsman/dist/adapter/z-stack/constants/common.js";
import {Subsystem, Type} from "zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js";
import {Frame as UnpiFrame} from "zigbee-herdsman/dist/adapter/z-stack/unpi/frame.js";
import {Znp} from "zigbee-herdsman/dist/adapter/z-stack/znp/znp.js";
import {
    AF_DATA_CONFIRM,
    AF_INCOMING_MSG,
    AF_INCOMING_MSG_EXT,
    AF_INCOMING_MSG_ZS,
    INTER_CMD_DELAY_MS,
    LOG_NS,
    MAX_CORRELATION_MAP,
    MAX_RING_EVENTS,
    MAX_TOPO_PAGES,
    MIN_SNAPSHOT_INTERVAL_MS,
    REQUEST_TOPIC,
    RESPONSE_TOPIC,
    SYS_MODEL_NAME,
    SYS_ZS_CAPS,
    SYS_ZS_DIAG_STATS,
    SYS_ZS_DUP_STATS,
    SYS_ZS_TOPOLOGY_DUMP,
} from "./src/constants.ts";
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
} from "./src/decoders.ts";
import {ZeroStackDiagnosticsExtension} from "./src/extension.ts";
import type {
    BridgeResponseEnvelope,
    DiagnosticsSnapshot,
    MqttMessageData,
    Z2mEventBus,
    Z2mLogger,
    Z2mLogMessage,
    Z2mMqtt,
    Z2mSettings,
    Z2mZigbee,
    ZnpRuntime,
} from "./src/types.ts";
import {parseUnpiFrames} from "./src/unpi.ts";

// Real coordinator CAPS_FEATURES_STATIC values from ZeroStack `mt_core/mod.rs` / `v1.0.6` `znp/mod.rs`.
const CAPS_FEATURES_V106 = 0x0000001f; // v1.0.6: COBS_MUX | EXT_CONFIRM | EXT_INCOMING | TOPOLOGY | FAST_BACKUP
const CAPS_FEATURES_R22_COORD = 0x0000403f; // R22 coordinator with bit 14 (0x4000)
const CAPS_FEATURES_R23_COORD = 0x0000787f; // R23 coordinator with bit 14 (0x4000)

// Suppress verbose zigbee-herdsman internal debug logs during tests while tracking unexpected errors.
const zhErrors: string[] = [];
setLogger({
    debug: () => {},
    info: () => {},
    warning: () => {},
    error: (msg: string) => {
        zhErrors.push(msg);
    },
});

type ResponderFn = (frame: UnpiFrame) => Buffer | readonly number[] | null;

class FakeTransport extends AdapterTransport {
    private _open = true;
    public readonly sentFrames: UnpiFrame[] = [];
    private responder: ResponderFn;

    constructor(responder: ResponderFn) {
        super({path: "mock://znp"});
        this.responder = responder;
    }

    public override get isOpen(): boolean {
        return this._open;
    }

    public override get isSerial(): boolean {
        return false;
    }

    public override write(buf: Buffer): boolean {
        const {frames} = parseUnpiFrames(buf);
        for (const frame of frames) {
            this.sentFrames.push(frame);
            const reply = this.responder(frame);
            if (reply !== null) {
                const srsp = new UnpiFrame(Type.SRSP, frame.subsystem, frame.commandID, Buffer.from(reply)).toBuffer();
                queueMicrotask(() => this.emit("data", srsp));
            }
        }
        return true;
    }

    public emitUnpi(type: Type, subsystem: Subsystem, commandID: number, payload: Buffer | readonly number[]): void {
        const raw = new UnpiFrame(type, subsystem, commandID, Buffer.from(payload)).toBuffer();
        this.emit("data", raw);
    }

    public override open(): Promise<void> {
        this._open = true;
        return Promise.resolve();
    }

    public override close(): Promise<void> {
        this._open = false;
        return Promise.resolve();
    }
}

function makeCapsSrsp(status: number, have: number, features: number): Buffer {
    const b = Buffer.alloc(11);
    b[0] = status;
    b[1] = 1;
    b[2] = have;
    b.writeUInt16LE(766, 3);
    b.writeUInt16LE(300, 5);
    b.writeUInt32LE(features, 7);
    return b;
}

function makePingSrsp(capabilities: number): Buffer {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(capabilities, 0);
    return b;
}

function makeDiag72(
    overrides: {uptime?: number; flags?: number; crc?: number; noise?: number; drops?: [number, number, number, number]} = {},
): Buffer {
    const b = Buffer.alloc(72);
    b[0] = ZnpCommandStatus.SUCCESS;
    b[1] = 1;
    b.writeUInt16LE(overrides.uptime ?? 100, 2);
    b.writeUInt16LE(overrides.crc ?? 0, 14);
    b.writeInt8(overrides.noise ?? -90, 16);
    b[17] = overrides.flags ?? 0x07;
    const [ring, pool, outbox, mt] = overrides.drops ?? [0, 0, 0, 0];
    b.writeUInt16LE(ring, 64);
    b.writeUInt16LE(pool, 66);
    b.writeUInt16LE(outbox, 68);
    b.writeUInt16LE(mt, 70);
    return b;
}

function makeTopoEntry22(nwk: number, tierFlags: number, nextHop: number): Buffer {
    const b = Buffer.alloc(22);
    b.writeUInt16LE(nwk, 0);
    b.writeBigUInt64LE(0x00124b0000000000n | BigInt(nwk), 2);
    b.writeUInt16LE(nwk, 10);
    b.writeInt8(-55, 12);
    b[13] = 210;
    b[14] = 1;
    b[15] = 1;
    b.writeUInt16LE(12, 16);
    b[18] = 0x21;
    b[19] = tierFlags;
    b.writeUInt16LE(nextHop, 20);
    return b;
}

function makeAfIncomingStd(opts: {
    cluster?: number;
    src: number;
    srcEp?: number;
    macSrc: number;
    lqi: number;
    radius: number;
    rssi: number;
    hops: number;
    flags: number;
}): Buffer {
    const b = Buffer.alloc(17 + 2 + 6);
    b.writeUInt16LE(opts.cluster ?? 0x0006, 2);
    b.writeUInt16LE(opts.src, 4);
    b[6] = opts.srcEp ?? 1;
    b[9] = opts.lqi;
    b.writeUInt32LE(1000, 11);
    b[16] = 2;
    b.writeUInt16LE(opts.macSrc, 19);
    b[21] = opts.radius;
    b.writeInt8(opts.rssi, 22);
    b[23] = opts.hops;
    b[24] = opts.flags;
    return b;
}

function makeAfIncomingExt(opts: {
    cluster?: number;
    srcMode: 2 | 3;
    srcShort?: number;
    srcIeee?: bigint;
    srcEp?: number;
    macSrc: number;
    lqi: number;
    radius: number;
    rssi: number;
    hops: number;
    flags: number;
}): Buffer {
    const b = Buffer.alloc(27 + 2 + 6);
    b.writeUInt16LE(opts.cluster ?? 0x0008, 2);
    b[4] = opts.srcMode;
    if (opts.srcMode === 3) {
        b.writeBigUInt64LE(opts.srcIeee ?? 0x00124b0012345678n, 5);
    } else {
        b.writeUInt16LE(opts.srcShort ?? 0x1111, 5);
    }
    b[13] = opts.srcEp ?? 1;
    b[18] = opts.lqi;
    b.writeUInt32LE(4321, 20);
    b.writeUInt16LE(2, 25);
    b.writeUInt16LE(opts.macSrc, 29);
    b[31] = opts.radius;
    b.writeInt8(opts.rssi, 32);
    b[33] = opts.hops;
    b[34] = opts.flags;
    return b;
}

function makeRealZnp({pingCaps = 0x2459, responder = () => null}: {pingCaps?: number; responder?: ResponderFn} = {}): {
    znp: ZnpRuntime;
    transport: FakeTransport;
} {
    const transport = new FakeTransport((frame) => {
        if (frame.type === Type.SREQ && frame.subsystem === Subsystem.SYS && frame.commandID === 0x01) {
            return makePingSrsp(pingCaps);
        }
        return responder(frame);
    });
    // Return the real Znp instance directly so extension-originated requestWithReply() calls traverse the wrapped znp.request path.
    const znp = new Znp(transport) as unknown as ZnpRuntime;
    return {znp, transport};
}

const DEFAULT_VERSION: AdapterTypes.CoordinatorVersion = {
    type: "zStack3x0",
    meta: {transportrev: 2, product: 1, majorrel: 1, minorrel: 1, maintrel: 0, revision: 20261230},
};

const DEFAULT_NET_PARAMS: AdapterTypes.NetworkParameters = {
    panID: 0x1a62,
    extendedPanID: "0xdddddddddddddddd",
    channel: 25,
    nwkUpdateID: 0,
};

interface HarnessResult {
    ext: ZeroStackDiagnosticsExtension;
    published: Array<{topic: string; raw: string; payload: BridgeResponseEnvelope<DiagnosticsSnapshot>}>;
    listeners: Array<(data: MqttMessageData) => unknown>;
    logs: Array<{level: string; message: string; namespace?: string}>;
    rawDebugMessages: Z2mLogMessage[];
}

function makeHarness(
    znp: ZnpRuntime | {requestWithReply?: unknown} | null,
    {hasZhController = true, baseTopic = "zigbee2mqtt"}: {hasZhController?: boolean; baseTopic?: string} = {},
): HarnessResult {
    const published: Array<{topic: string; raw: string; payload: BridgeResponseEnvelope<DiagnosticsSnapshot>}> = [];
    const listeners: Array<(data: MqttMessageData) => unknown> = [];
    const logs: Array<{level: string; message: string; namespace?: string}> = [];
    const rawDebugMessages: Z2mLogMessage[] = [];
    const resolveMsg = (message: Z2mLogMessage): string => (typeof message === "function" ? message() : message);

    const zigbee: Z2mZigbee = {
        zhController: hasZhController ? {adapter: znp ? {znp} : {}} : undefined,
        firstCoordinatorEndpoint: () => ({getDevice: () => ({ieeeAddr: "0x00124b0012345678"})}),
        getCoordinatorVersion: () => Promise.resolve(DEFAULT_VERSION),
        getNetworkParameters: () => Promise.resolve(DEFAULT_NET_PARAMS),
    };
    const mqtt: Z2mMqtt = {
        publish: (topic, message) => {
            published.push({topic, raw: message, payload: JSON.parse(message) as BridgeResponseEnvelope<DiagnosticsSnapshot>});
            return Promise.resolve();
        },
    };
    const eventBus: Z2mEventBus = {
        onMQTTMessage: (_owner, fn) => listeners.push(fn),
        removeListeners: () => {
            listeners.length = 0;
        },
    };
    const settings: Z2mSettings = {
        get: () => ({mqtt: {base_topic: baseTopic}}),
    };
    const logger: Z2mLogger = {
        debug: (message, namespace) => {
            rawDebugMessages.push(message);
            logs.push({level: "debug", message: resolveMsg(message), namespace});
        },
        info: (message, namespace) => logs.push({level: "info", message: resolveMsg(message), namespace}),
        warning: (message, namespace) => logs.push({level: "warning", message: resolveMsg(message), namespace}),
        error: (message, namespace) => logs.push({level: "error", message: resolveMsg(message), namespace}),
    };

    const ext = new ZeroStackDiagnosticsExtension(zigbee, mqtt, null, null, eventBus, null, null, null, settings, logger);
    return {ext, published, listeners, logs, rawDebugMessages};
}

async function flushMicrotasks(rounds = 32): Promise<void> {
    for (let i = 0; i < rounds; i++) {
        await Promise.resolve();
    }
}

async function runWithMockTimers<T>(t: test.TestContext, promise: Promise<T>, stepMs = 25, maxSteps = 200): Promise<T> {
    let settled = false;
    let result: T | undefined;
    let error: unknown;
    promise.then(
        (v) => {
            settled = true;
            result = v;
        },
        (e: unknown) => {
            settled = true;
            error = e;
        },
    );
    for (let i = 0; i < maxSteps && !settled; i++) {
        await flushMicrotasks();
        if (settled) break;
        t.mock.timers.tick(stepMs);
    }
    await flushMicrotasks();
    if (!settled) throw new Error("Promise did not settle under mock timers");
    if (error !== undefined) throw error;
    return result as T;
}

test("no-ops cleanly when zhController or znp.transport is missing (Z2M < 2.14.3), adapter is not Z-Stack, or MT_CAP_ZS is absent", async () => {
    const hOld = makeHarness(null, {hasZhController: false});
    await hOld.ext.start();
    assert.equal(hOld.ext.active, false);
    assert.ok(hOld.logs.some((l) => l.level === "warning" && l.message.includes("2.14.3+") && l.namespace === LOG_NS));
    assert.ok(!hOld.logs.some((l) => l.message.includes("not Z-Stack")));

    // Z2M 2.7..2.14.2: zhController.adapter.znp exists, but znp.transport is absent -> must log 2.14.3+ warning.
    const legacyZnp = {requestWithReply: () => Promise.resolve(undefined)};
    const hNoTransport = makeHarness(legacyZnp, {hasZhController: true});
    await hNoTransport.ext.start();
    assert.equal(hNoTransport.ext.active, false);
    assert.ok(hNoTransport.logs.some((l) => l.level === "warning" && l.message.includes("2.14.3+") && l.message.includes("znp.transport")));
    assert.ok(!hNoTransport.logs.some((l) => l.message.includes("not Z-Stack")));

    const hNonZStack = makeHarness(null, {hasZhController: true});
    await hNonZStack.ext.start();
    assert.equal(hNonZStack.ext.active, false);
    assert.ok(hNonZStack.logs.some((l) => l.level === "info" && l.message.includes("not Z-Stack")));

    const {znp, transport} = makeRealZnp({pingCaps: 0x0459});
    const hNoZs = makeHarness(znp);
    await hNoZs.ext.start();
    assert.equal(hNoZs.ext.active, false);
    assert.equal(transport.sentFrames.length, 1); // Only SYS_PING
    assert.equal(transport.listenerCount("data"), 1); // Persistent tap torn down on early return
    await hNoZs.ext.stop();
});

test("no-ops cleanly when CAPS_COBS_MUX is already active (zs-herdsman)", async () => {
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_CAPS) {
                assert.equal(frame.data.length, 0);
                return makeCapsSrsp(0x00, 0x01, CAPS_FEATURES_R23_COORD);
            }
            return null;
        },
    });
    const {ext} = makeHarness(znp);
    await ext.start();
    assert.equal(ext.active, false);
    assert.equal(ext.extConfirmActive, false);
    assert.equal(transport.sentFrames.filter((f) => f.commandID === SYS_ZS_CAPS).length, 1);
    assert.equal(transport.listenerCount("data"), 1);
    await ext.stop();
});

test("v1.0.6 compatibility: capabilities.status=2 on 0-byte query, 0x02 only, source_routed=null, and 18B topology", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const sysCmds: number[] = [];
    let currentHave = 0x00;

    // 18-byte v1.0.6 topology entry fixtures (no route_tier/costs/flags/next_hop).
    const entry18Direct = Buffer.alloc(18);
    entry18Direct.writeUInt16LE(0x1234, 0);
    entry18Direct.writeBigUInt64LE(0x00124b0000001234n, 2);
    entry18Direct.writeUInt16LE(0x1234, 10);
    entry18Direct.writeInt8(-58, 12);
    entry18Direct[13] = 195;
    entry18Direct[14] = 1;
    entry18Direct[15] = 1; // Direct
    entry18Direct.writeUInt16LE(14, 16);

    const entry18Relayed = Buffer.alloc(18);
    entry18Relayed.writeUInt16LE(0x2345, 0);
    entry18Relayed.writeBigUInt64LE(0x00124b0000002345n, 2);
    entry18Relayed.writeUInt16LE(0x1234, 10);
    entry18Relayed.writeInt8(-71, 12);
    entry18Relayed[13] = 132;
    entry18Relayed[14] = 2;
    entry18Relayed[15] = 0; // SourceRoute
    entry18Relayed.writeUInt16LE(42, 16);

    const topoPage18 = Buffer.concat([Buffer.from([0x00, 0x04, 0x00, 0xff, 0xff, 0x02]), entry18Direct, entry18Relayed]);

    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            sysCmds.push(frame.commandID);
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SMLIGHT SLZB-06P7\0");
            if (frame.commandID === SYS_ZS_CAPS) {
                // v1.0.6 has no 0-byte query mode: returns Z_INVALID_PARAMETER (0x02) with current state intact.
                if (frame.data.length === 0) return makeCapsSrsp(ZnpCommandStatus.INVALID_PARAM, currentHave, CAPS_FEATURES_V106);
                currentHave = frame.data[1] & CAPS_FEATURES_V106;
                return makeCapsSrsp(ZnpCommandStatus.SUCCESS, currentHave, CAPS_FEATURES_V106);
            }
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return topoPage18;
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();
    assert.equal(ext.active, true);
    assert.equal(ext.extConfirmActive, true);
    assert.equal(ext.extIncomingActive, false);
    assert.equal(currentHave, 0x02);

    // 10-byte AF_DATA_CONFIRM (0x44 0x80) frames matching v1.0.6 layout.
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0x00, 1, 1, 0x34, 0x12, 0x10, 0, 0xc6, 195, 0]); // -58 dBm, LQI 195
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0xe9, 1, 2, 0x45, 0x23, 0x11, 3, 0x7f, 0xff, 0]); // MAC_NO_ACK

    // Standard 20+len B AF_INCOMING_MSG (0x44 0x81) frames matching v1.0.6 layout (NO 3-byte ext trailer).
    const incDirect = Buffer.alloc(17 + 3 + 3);
    incDirect.writeUInt16LE(0x0006, 2);
    incDirect.writeUInt16LE(0x1234, 4);
    incDirect[9] = 195;
    incDirect.writeUInt32LE(1000, 11);
    incDirect[16] = 3;
    incDirect.writeUInt16LE(0x1234, 20);
    incDirect[22] = 30;
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_INCOMING_MSG, incDirect);

    const incRelayed = Buffer.alloc(17 + 3 + 3);
    incRelayed.writeUInt16LE(0x0006, 2);
    incRelayed.writeUInt16LE(0x2345, 4);
    incRelayed[9] = 135;
    incRelayed.writeUInt32LE(2000, 11);
    incRelayed[16] = 3;
    incRelayed.writeUInt16LE(0x1234, 20);
    incRelayed[22] = 28;
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_INCOMING_MSG, incRelayed);

    sysCmds.length = 0;
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));

    assert.equal(published.length, 1);
    assert.equal(published[0].payload.status, "ok");
    const snap = published[0].payload.data;
    assert.deepEqual(snap.errors, []);
    assert.equal(sysCmds.includes(SYS_ZS_DIAG_STATS), false);
    assert.equal(sysCmds.includes(SYS_ZS_DUP_STATS), false);
    assert.equal(snap.capabilities?.status, 2);
    assert.equal(snap.capabilities?.have, 2);
    assert.equal(snap.capabilities?.features_hex, "0x0000001f");
    assert.equal(snap.diag_stats, null);
    assert.equal(snap.diag_stats_delta, null);
    assert.equal(snap.dup_stats, null);
    assert.deepEqual(snap.af_telemetry.tx, {
        confirms: 2,
        mac_retries: 3,
        aps_retries: 0,
        no_ack: 1,
        ack_rssi_min: -58,
        ack_rssi_avg: -58,
        ack_lqi_avg: 195,
        status_counts: {SUCCESS: 1, MAC_NO_ACK: 1},
    });
    assert.deepEqual(snap.af_telemetry.rx, {
        frames: 2,
        direct: 1,
        relayed: 1,
        lqi_min: 135,
        lqi_avg: 165,
        radius_min: 28,
        rssi_min: null,
        rssi_avg: null,
        hops_max: null,
        source_routed: null,
    });
    assert.equal(snap.topology?.entry_bytes, 18);
    assert.equal(snap.topology?.truncated, false);
    assert.deepEqual(snap.topology?.summary, {
        total_devices: 2,
        direct: 1,
        multi_hop: 1,
        never_heard: 0,
        by_hops_kind: {Direct: 1, SourceRoute: 1},
    });

    await ext.stop();
    assert.equal(currentHave, 0x00);
});

test("v1.1.0+ ext-trailer RX with flags=0x04 reports source_routed=0 (distinct from null when unknown)", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_CAPS) {
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_ZS_DIAG_STATS) return makeDiag72();
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG,
        makeAfIncomingStd({src: 0x1111, macSrc: 0x1111, lqi: 200, radius: 30, rssi: -52, hops: 1, flags: 0x04}),
    );

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.equal(published[0].payload.data.af_telemetry.rx.source_routed, 0);
    await ext.stop();
});

test("negotiates 0x06 on 0x403F / 0x787F, re-applies on resetInd, drops to 0x02 on unexpected 0x44 0x84, and restores 0x00 on stop", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const capsCalls: number[][] = [];
    let currentHave = 0;
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_DIAG_STATS) return makeDiag72();
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_CAPS) {
                capsCalls.push([...frame.data]);
                if (frame.data.length === 0) return makeCapsSrsp(0x00, currentHave, CAPS_FEATURES_R22_COORD);
                currentHave = frame.data[1];
                return makeCapsSrsp(0x00, currentHave, CAPS_FEATURES_R22_COORD);
            }
            return null;
        },
    });
    const {ext, published, listeners, logs} = makeHarness(znp);
    await ext.start();
    assert.equal(ext.active, true);
    assert.equal(ext.extConfirmActive, true);
    assert.equal(ext.extIncomingActive, true);
    assert.deepEqual(capsCalls, [[], [0x01, 0x06, 0x01]]);

    // Real resetInd AREQ (0x41 0x80: 6 B payload) triggers re-negotiation of 0x06.
    currentHave = 0;
    transport.emitUnpi(Type.AREQ, Subsystem.SYS, 0x80, [0x00, 0x02, 0x01, 0x01, 0x01, 0x00]);
    await flushMicrotasks();
    assert.deepEqual(capsCalls[2], [0x01, 0x06, 0x01]);
    assert.equal(currentHave, 0x06);

    // Unexpected 0x44 0x84 triggers immediate fallback to 0x02.
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_INCOMING_MSG_ZS, [0x00, 0x01, 0x02, 0x03]);
    await flushMicrotasks();
    assert.equal(ext.extIncomingActive, false);
    assert.equal(ext.extConfirmActive, true);
    assert.deepEqual(capsCalls[3], [0x01, 0x02, 0x01]);
    assert.ok(logs.some((l) => l.level === "warning" && l.message.includes("0x44 0x84")));

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.ok(published[0].payload.data.recent_events.some((e) => e.type === "resetInd"));

    assert.equal(Boolean(znp.request.zsDiagWrapped), true);
    assert.equal(znp.listenerCount("received"), 1);
    await ext.stop();
    assert.deepEqual(capsCalls[capsCalls.length - 1], [0x01, 0x00, 0x01]);
    assert.equal(currentHave, 0x00);
    assert.equal(listeners.length, 0);
    assert.equal(Boolean(znp.request.zsDiagWrapped), false);
    assert.equal(znp.listenerCount("received"), 0);
    assert.equal(transport.listenerCount("data"), 1);
});

test("persistent UNPI tap handles >1024B burst of 80 confirms with zero loss and split-frame SRSP after embedded 0xFE", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const diagReply = makeDiag72({uptime: 777, noise: -93, flags: 0x07, drops: [1, 2, 3, 4]});
    const areqWithFe = new UnpiFrame(
        Type.AREQ,
        Subsystem.AF,
        AF_DATA_CONFIRM,
        Buffer.from([0x00, 1, 90, 0xfe, 0xfe, 0xfe, 0, 0xce, 200, 0]),
    ).toBuffer();
    let splitOnce = true;
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_ZS_CAPS) {
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            if (frame.commandID === SYS_ZS_DIAG_STATS) {
                if (splitOnce) {
                    splitOnce = false;
                    // Deliver the tail starting at [0xfe, 0xfe] (which looks like a 254 B frame to a per-request parser)
                    // followed immediately by the split 72-byte SYS_ZS_DIAG_STATS SRSP.
                    const srsp = new UnpiFrame(Type.SRSP, Subsystem.SYS, SYS_ZS_DIAG_STATS, diagReply).toBuffer();
                    queueMicrotask(() => {
                        transport.emit("data", Buffer.concat([areqWithFe.subarray(7), srsp.subarray(0, 12)]));
                        transport.emit("data", srsp.subarray(12));
                    });
                    return null;
                }
                return diagReply;
            }
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    // Emit 80 10-byte AF_DATA_CONFIRM frames (80 * 15 B = 1200 B > 1024 B) in a single TCP read.
    const frames: Buffer[] = [];
    for (let i = 0; i < 80; i++) {
        frames.push(
            new UnpiFrame(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, Buffer.from([0x00, 1, i, i & 0xff, 0x10, 0, 0, 0xd0, 200, 0])).toBuffer(),
        );
    }
    const burst = Buffer.concat(frames);
    assert.ok(burst.length > 1024);
    transport.emit("data", burst);

    // Emit the leading 7 bytes of areqWithFe BEFORE issuing SYS_ZS_DIAG_STATS so only a persistent tap can stay synced.
    assert.equal(areqWithFe[7], 0xfe);
    assert.equal(areqWithFe[8], 0xfe);
    transport.emit("data", areqWithFe.subarray(0, 7));

    const rawDiag = await runWithMockTimers(t, ext.sendSysSreq("zsDiagStats", SYS_ZS_DIAG_STATS, {flags: 0x00}));
    assert.equal(decodeDiagStats(rawDiag)?.uptime_s, 777);
    assert.deepEqual(decodeDiagStats(rawDiag)?.drops, {rx_ring_drops: 1, rx_pool_drops: 2, outbox_drops: 3, mt_drops: 4});

    // Follow up with a full snapshot confirming all 81 AF confirms (80 burst + 1 split AREQ) were counted.
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));

    assert.equal(published.length, 1);
    assert.equal(published[0].payload.status, "ok");
    assert.equal(published[0].payload.data.af_telemetry.tx.confirms, 81);
    await ext.stop();
});

test("snapshot collects full coordinator metadata, TX retries/status_counts, RX 0x81+0x82 telemetry, dup_stats entries, and topology", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const diagReqs: number[][] = [];
    const dupReqs: number[][] = [];
    const page0 = Buffer.concat([Buffer.from([0x00, 0x05, 0x00, 0x01, 0x00, 0x01]), makeTopoEntry22(0x1234, 0x13, 0x1234)]);
    const page1 = Buffer.concat([Buffer.from([0x00, 0x06, 0x00, 0xff, 0xff, 0x01]), makeTopoEntry22(0x2345, 0x04, 0x1234)]);

    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.AF && frame.commandID === 0x01) return [ZnpCommandStatus.SUCCESS];
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SMLIGHT SLZB-06P7\0");
            if (frame.commandID === SYS_ZS_CAPS) {
                const have = frame.data.length === 3 ? frame.data[1] : 0x06;
                return makeCapsSrsp(0x00, have, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_ZS_DIAG_STATS) {
                diagReqs.push([...frame.data]);
                return makeDiag72({uptime: 1234, noise: -92, flags: 0x07, drops: [1, 2, 3, 4]});
            }
            if (frame.commandID === SYS_ZS_DUP_STATS) {
                dupReqs.push([...frame.data]);
                return [0x00, 2, 0x03, 0x00, 0x34, 0x12, 2, 1, 0x78, 0x56, 4, 0];
            }
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) {
                return frame.data.readUInt16LE(0) === 0 ? page0 : page1;
            }
            return null;
        },
    });

    zhErrors.length = 0;
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    await znp.request(Subsystem.AF, "dataRequest", {
        dstaddr: 0x1234,
        destendpoint: 1,
        srcendpoint: 1,
        clusterid: 0x0006,
        transid: 7,
        options: 0x30,
        radius: 30,
        len: 1,
        data: Buffer.from([0xaa]),
    });

    // TX confirms exercising mac_retries, aps_retries, status_counts, no_ack gating, and RSSI/LQI averaging.
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0xe9, 0x01, 0x07, 0x34, 0x12, 0x00, 0x03, 0x7f, 0xff, 0x00]); // MAC_NO_ACK, mac_retries=3
    assert.equal(ext.txByTransId.has(7), false);
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0x00, 0x01, 0x08, 0x00, 0x00, 0x01, 0x00, 0x7f, 0xff, 0x00]); // SUCCESS (unknown RSSI)
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0xcd, 0x01, 0x09, 0x99, 0x99, 0x02, 0x00, 0x7f, 0xff, 0x00]); // NWK_NO_ROUTE
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0xb7, 0x01, 0x0a, 0x55, 0x55, 0x03, 0x01, 0x7f, 0xff, 0x02]); // APS_NO_ACK, mac=1, aps=2
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0x00, 0x01, 0x0b, 0x11, 0x11, 0x04, 0x00, 0xce, 200, 0x00]); // SUCCESS (-50, 200)
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0x00, 0x01, 0x0c, 0x22, 0x22, 0x05, 0x00, 0xba, 160, 0x00]); // SUCCESS (-70, 160)

    // RX 0x44 0x81 direct (nwk_secured only) + relayed (source_routed) + RX 0x44 0x82 (IEEE mode 3, relayed, 3 hops, radius 25).
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG,
        makeAfIncomingStd({src: 0x1111, macSrc: 0x1111, lqi: 200, radius: 30, rssi: -50, hops: 1, flags: 0x04}),
    );
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG,
        makeAfIncomingStd({src: 0x2345, macSrc: 0x1234, lqi: 140, radius: 28, rssi: -70, hops: 2, flags: 0x10}),
    );
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG_EXT,
        makeAfIncomingExt({srcMode: 3, srcIeee: 0x00124b0012345678n, macSrc: 0x1234, lqi: 170, radius: 25, rssi: -60, hops: 3, flags: 0x10}),
    );
    // Also exercise 0x44 0x82 short-address mode (direct=true).
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG_EXT,
        makeAfIncomingExt({srcMode: 2, srcShort: 0x3333, macSrc: 0x3333, lqi: 210, radius: 29, rssi: -40, hops: 1, flags: 0x00}),
    );

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(
        t,
        Promise.resolve(
            listeners[0]({
                topic: `zigbee2mqtt/${REQUEST_TOPIC}`,
                message: JSON.stringify({include_topology_entries: false, transaction: "tx-99"}),
            }),
        ),
    );

    assert.equal(published.length, 1);
    assert.equal(published[0].topic, RESPONSE_TOPIC);
    const env = published[0].payload;
    assert.equal(env.status, "ok");
    assert.equal(env.error, undefined);
    assert.equal(env.transaction, "tx-99");

    const snap = env.data;
    assert.equal(snap.is_zerostack, true);
    assert.equal(snap.ping_capabilities, "0x2459");
    assert.deepEqual(snap.coordinator, {
        ieee: "0x00124b0012345678",
        pan_id: "0x1a62",
        ext_pan_id: "0xdddddddddddddddd",
        channel: 25,
        version: DEFAULT_VERSION,
        model_name: "SMLIGHT SLZB-06P7",
    });
    assert.deepEqual(diagReqs, [[0x00]]);
    assert.deepEqual(dupReqs, [[0x01]]);
    assert.deepEqual(snap.dup_stats, {
        count: 2,
        overflow: 3,
        entries: [
            {nwk: "0x1234", aps_dups: 2, nwk_dups: 1},
            {nwk: "0x5678", aps_dups: 4, nwk_dups: 0},
        ],
    });
    assert.deepEqual(snap.af_telemetry.tx, {
        confirms: 6,
        mac_retries: 4,
        aps_retries: 2,
        no_ack: 2,
        ack_rssi_min: -70,
        ack_rssi_avg: -60,
        ack_lqi_avg: 180,
        status_counts: {
            MAC_NO_ACK: 1,
            SUCCESS: 3,
            NWK_NO_ROUTE: 1,
            APS_NO_ACK: 1,
        },
    });
    assert.deepEqual(snap.af_telemetry.rx, {
        frames: 4,
        direct: 2,
        relayed: 1, // IEEE-mode 0x82 has direct=null so neither direct nor relayed
        lqi_min: 140,
        lqi_avg: 180,
        radius_min: 25,
        rssi_min: -70,
        rssi_avg: -55,
        hops_max: 3,
        source_routed: 2,
    });
    assert.equal(snap.topology?.generation_changed, true);
    assert.equal(snap.topology?.truncated, false);
    assert.equal(snap.topology?.entries, undefined);

    const macNoAckEvent = snap.recent_events.find((e) => e.type === "extDataConfirm" && e.trans_id === 7);
    assert.ok(macNoAckEvent);
    assert.equal(macNoAckEvent.cluster, "0x0006");
    assert.equal(zhErrors.length, 0);

    // Second snapshot with include_topology_entries: true includes full entries array.
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(
        t,
        Promise.resolve(
            listeners[0]({
                topic: `zigbee2mqtt/${REQUEST_TOPIC}`,
                message: JSON.stringify({include_topology_entries: true}),
            }),
        ),
    );
    assert.equal(published[1].payload.data.topology?.entries?.length, 2);
    await ext.stop();
});

test("stop() called mid-start() tears down persistent tap, leaves zero listeners, and unwraps znp.request", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: () => null, // Hang on SYS_ZS_CAPS probe
    });
    const {ext} = makeHarness(znp);

    const startPromise = ext.start();
    await flushMicrotasks();
    await ext.stop();
    await startPromise;

    assert.equal(ext.active, false);
    assert.equal(znp.listenerCount("received"), 0);
    assert.equal(transport.listenerCount("data"), 1); // Only Znp's own internal listener
    assert.equal(Boolean(znp.request.zsDiagWrapped), false);
});

test("MQTT envelope rejects invalid payloads, busy, and rate-limited requests with status=error and data={}", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    let releaseModel: (() => void) | null = null;
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_ZS_CAPS) {
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_MODEL_NAME) {
                if (releaseModel === null) {
                    releaseModel = () => transport.emitUnpi(Type.SRSP, Subsystem.SYS, SYS_MODEL_NAME, Buffer.from("SLZB\0"));
                    return null;
                }
                return Buffer.from("SLZB\0");
            }
            if (frame.commandID === SYS_ZS_DIAG_STATS) return makeDiag72();
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    // Unrelated topic ignored (strict base_topic match).
    await listeners[0]({topic: "other_base/bridge/request/zerostack/diagnostics", message: "{}"});
    assert.equal(published.length, 0);

    // Null / array / malformed JSON payloads return status="error" with data={}.
    await listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "null"});
    await listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "[]"});
    await listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{bad"});
    assert.equal(published.length, 3);
    for (const p of published) {
        assert.equal(p.topic, RESPONSE_TOPIC);
        assert.equal(p.payload.status, "error");
        assert.deepEqual(p.payload.data, {});
        assert.ok(typeof p.payload.error === "string" && p.payload.error.length > 0);
    }

    // Concurrent snapshot while inFlight -> error envelope preserving transaction.
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    const first = Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: JSON.stringify({transaction: "t1"})}));
    await flushMicrotasks();
    t.mock.timers.tick(INTER_CMD_DELAY_MS);
    await flushMicrotasks();
    assert.equal(ext.inFlight, true);

    await listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: JSON.stringify({transaction: "t-busy"})});
    assert.equal(published[3].payload.status, "error");
    assert.equal(published[3].payload.transaction, "t-busy");
    assert.deepEqual(published[3].payload.data, {});
    assert.match(published[3].payload.error ?? "", /already in progress/);

    assert.ok(releaseModel !== null);
    (releaseModel as () => void)();
    await runWithMockTimers(t, first);
    assert.equal(published[4].payload.status, "ok");
    assert.equal(published[4].payload.transaction, "t1");

    // Rapid second request -> rate_limited error envelope with retry_after_ms.
    await listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: JSON.stringify({transaction: "t-rate"})});
    const rateEnv = JSON.parse(published[5].raw) as BridgeResponseEnvelope<{retry_after_ms?: number}>;
    assert.equal(rateEnv.status, "error");
    assert.equal(rateEnv.transaction, "t-rate");
    assert.match(rateEnv.error ?? "", /Rate limited/);
    const retryAfter = rateEnv.data.retry_after_ms;
    assert.ok(typeof retryAfter === "number" && retryAfter > 1000 && retryAfter <= MIN_SNAPSHOT_INTERVAL_MS);
    await ext.stop();
});

test("partial snapshot failures return status=ok with data.errors[] and do not log extension timeouts as sreq_error", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const {znp} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_ZS_CAPS) {
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_DIAG_STATS) return null; // Timeout (extension-originated!)
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x01, 0x00, 0x00, 0x00]; // Non-zero failure status
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(
        t,
        Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: JSON.stringify({transaction: "t-partial"})})),
        500,
    );

    assert.equal(published.length, 1);
    assert.equal(published[0].payload.status, "ok");
    assert.equal(published[0].payload.error, undefined);
    assert.equal(published[0].payload.transaction, "t-partial");
    const snap = published[0].payload.data;
    assert.ok(snap.errors.some((e) => e.includes("SYS_ZS_DIAG_STATS")));
    assert.ok(snap.errors.some((e) => e.includes("SYS_ZS_DUP_STATS")));
    assert.equal(
        snap.recent_events.some((e) => e.type === "sreq_error"),
        false,
    );
    await ext.stop();
});

test("topology dump marks truncated=true on stalled cursor, non-zero page status, and MAX_TOPO_PAGES limit", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    let mode: "stall" | "error_page1" | "limit" = "stall";
    let topoCalls = 0;
    const {znp} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_CAPS) return makeCapsSrsp(0x00, 0x00, CAPS_FEATURES_R23_COORD);
            if (frame.commandID === SYS_ZS_DIAG_STATS) return makeDiag72();
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) {
                topoCalls++;
                const cursor = frame.data.readUInt16LE(0);
                if (mode === "stall") {
                    return Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x01]), makeTopoEntry22(0x1111, 0x01, 0x1111)]);
                }
                if (mode === "error_page1") {
                    if (cursor === 0) {
                        return Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x01, 0x00, 0x01]), makeTopoEntry22(0x1111, 0x01, 0x1111)]);
                    }
                    return Buffer.from([0x01, 0x01, 0x00, 0x01, 0x00, 0x00]);
                }
                // Always advance cursor by 1 without ever returning 0xFFFF.
                const next = cursor + 1;
                return Buffer.concat([
                    Buffer.from([0x00, 0x01, 0x00, next & 0xff, (next >> 8) & 0xff, 0x01]),
                    makeTopoEntry22(0x1000 + cursor, 0x01, 0x1000 + cursor),
                ]);
            }
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    // 1. Stalled cursor (next=0 at cursor=0) must stop after 1 page, mark truncated=true, and record an error.
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.equal(topoCalls, 1);
    assert.equal(published[0].payload.status, "ok");
    assert.equal(published[0].payload.data.topology?.truncated, true);
    assert.ok(published[0].payload.data.errors.some((e) => e.includes("non-advancing cursor")));

    // 2. Non-zero status on page 1 -> truncated=true and error recorded.
    mode = "error_page1";
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.equal(published[1].payload.status, "ok");
    assert.equal(published[1].payload.data.topology?.truncated, true);
    assert.ok(published[1].payload.data.errors.some((e) => e.includes("status=")));

    // 3. Advancing cursors past MAX_TOPO_PAGES stops at exactly MAX_TOPO_PAGES and marks truncated=true.
    mode = "limit";
    topoCalls = 0;
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.equal(topoCalls, MAX_TOPO_PAGES);
    assert.equal(published[2].payload.data.topology?.pages, MAX_TOPO_PAGES);
    assert.equal(published[2].payload.data.topology?.truncated, true);
    await ext.stop();
});

test("records standard 3B dataConfirm failures when extConfirmActive is false", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.AF && frame.commandID === 0x01) return [ZnpCommandStatus.SUCCESS];
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_CAPS) return makeCapsSrsp(0x00, 0x00, CAPS_FEATURES_R23_COORD);
            if (frame.commandID === SYS_ZS_DIAG_STATS) return makeDiag72();
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();
    assert.equal(ext.extConfirmActive, false);

    await znp.request(Subsystem.AF, "dataRequest", {
        dstaddr: 0x2222,
        destendpoint: 1,
        srcendpoint: 1,
        clusterid: 0x0008,
        transid: 12,
        options: 0x30,
        radius: 30,
        len: 1,
        data: Buffer.from([0x01]),
    });
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0xe9, 0x01, 12]);

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    const stdEvt = published[0].payload.data.recent_events.find((e) => e.type === "dataConfirm" && e.trans_id === 12);
    assert.ok(stdEvt);
    assert.equal(stdEvt.cluster, "0x0008");
    assert.equal(stdEvt.dst, "0x2222");
    await ext.stop();
});

test("records dataRequestExt string dst in sreq_error, extRouteDisc, ring/correlation eviction, and coordinator errors", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const {znp} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.ZDO && frame.commandID === 0x45) return [ZnpCommandStatus.SUCCESS]; // extRouteDisc
            if (frame.subsystem === Subsystem.AF && (frame.commandID === 0x01 || frame.commandID === 0x02)) {
                return [ZnpCommandStatus.BUFFER_FULL];
            }
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_CAPS) return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0, 0);
            return null;
        },
    });
    const published: Array<{topic: string; payload: BridgeResponseEnvelope<DiagnosticsSnapshot>}> = [];
    const listeners: Array<(data: MqttMessageData) => unknown> = [];
    const zigbee: Z2mZigbee = {
        zhController: {adapter: {znp}},
        firstCoordinatorEndpoint: () => {
            throw new Error("ieee boom");
        },
        getCoordinatorVersion: () => Promise.reject(new Error("version boom")),
        getNetworkParameters: () => Promise.reject(new Error("netparam boom")),
    };
    const eventBus: Z2mEventBus = {
        onMQTTMessage: (_o, fn) => listeners.push(fn),
        removeListeners: () => {},
    };
    const settings: Z2mSettings = {get: () => ({mqtt: {base_topic: "zigbee2mqtt"}})};
    const logger: Z2mLogger = {debug: () => {}, info: () => {}, warning: () => {}, error: () => {}};
    const ext = new ZeroStackDiagnosticsExtension(
        zigbee,
        {
            publish: (topic, msg) => {
                published.push({topic, payload: JSON.parse(msg) as BridgeResponseEnvelope<DiagnosticsSnapshot>});
            },
        },
        null,
        null,
        eventBus,
        null,
        null,
        null,
        settings,
        logger,
    );
    await ext.start();

    // Fill 70 events via dataRequest to verify MAX_RING_EVENTS (64) and MAX_CORRELATION_MAP (64) eviction.
    for (let i = 0; i < MAX_CORRELATION_MAP + 6; i++) {
        await assert.rejects(() =>
            znp.request(Subsystem.AF, "dataRequest", {
                dstaddr: 0x1000 + i,
                destendpoint: 1,
                srcendpoint: 1,
                clusterid: 0x0006,
                transid: i,
                options: 0,
                radius: 30,
                len: 0,
                data: Buffer.alloc(0),
            }),
        );
    }
    assert.equal(ext.txByTransId.size, MAX_CORRELATION_MAP);
    assert.equal(ext.txByTransId.has(0), false);
    assert.equal(ext.txByTransId.has(MAX_CORRELATION_MAP + 5), true);

    // dataRequestExt failure must preserve the string IEEE destination in sreq_error.
    await assert.rejects(() =>
        znp.request(Subsystem.AF, "dataRequestExt", {
            dstaddrmode: 3,
            dstaddr: "0x00124b0012345678",
            destendpoint: 1,
            dstpanid: 0x1a62,
            srcendpoint: 1,
            clusterid: 0x0006,
            transid: 200,
            options: 0,
            radius: 30,
            len: 0,
            data: Buffer.alloc(0),
        }),
    );

    await znp.request(Subsystem.ZDO, "extRouteDisc", {dstAddr: 0x4321, options: 0x01, radius: 15});
    await flushMicrotasks();

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: JSON.stringify({transaction: 42})})));

    assert.equal(published.length, 1);
    const env = published[0].payload;
    assert.equal(env.transaction, 42);
    assert.equal(env.status, "ok");
    assert.ok(env.data.errors.some((e) => e.includes("coordinator.ieee: ieee boom")));
    assert.ok(env.data.errors.some((e) => e.includes("coordinator.version: version boom")));
    assert.ok(env.data.errors.some((e) => e.includes("coordinator.network_parameters: netparam boom")));
    assert.equal(env.data.recent_events.length, MAX_RING_EVENTS);
    const extErrEvt = env.data.recent_events.find((e) => e.type === "sreq_error" && e.command === "dataRequestExt");
    assert.ok(extErrEvt);
    assert.equal(extErrEvt.dst, "0x00124b0012345678");
    const routeEvt = env.data.recent_events.find((e) => e.type === "extRouteDisc");
    assert.ok(routeEvt);
    assert.equal(routeEvt.dst, "0x4321");
    await ext.stop();
});

test("stop() mid-caps-enable restores caps, resetInd timeout clears ext caps, and malformed DIAG_STATS records error", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});

    // 1. stop() while negotiateExtCaps() is in flight must still send [0x01, 0x00, 0x01] restore SREQ.
    const capsPayloads: number[][] = [];
    let releaseEnable: (() => void) | null = null;
    const {znp: znpMid, transport: tMid} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_CAPS) {
                capsPayloads.push([...frame.data]);
                if (frame.data.length === 0) return makeCapsSrsp(0x00, 0x00, CAPS_FEATURES_R23_COORD);
                if (frame.data[1] !== 0x00) {
                    releaseEnable = () => tMid.emitUnpi(Type.SRSP, Subsystem.SYS, SYS_ZS_CAPS, makeCapsSrsp(0x00, 0x06, CAPS_FEATURES_R23_COORD));
                    return null;
                }
                return makeCapsSrsp(0x00, 0x00, CAPS_FEATURES_R23_COORD);
            }
            return null;
        },
    });
    const hMid = makeHarness(znpMid);
    const startP = hMid.ext.start();
    await flushMicrotasks();
    assert.ok(releaseEnable !== null);
    const stopP = hMid.ext.stop();
    await flushMicrotasks();
    (releaseEnable as () => void)();
    await runWithMockTimers(t, Promise.all([startP, stopP]), 100);
    assert.deepEqual(capsPayloads[capsPayloads.length - 1], [0x01, 0x00, 0x01]);
    assert.equal(
        hMid.logs.some((l) => l.message.includes("restore on stop failed")),
        false,
    );
    assert.equal(tMid.listenerCount("data"), 1);

    // 2. Malformed 10-byte DIAG_STATS reply records error in data.errors[] with status="ok"; resetInd clears ext caps.
    let muteCapsAfterReset = false;
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_CAPS) {
                if (muteCapsAfterReset) return null;
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_ZS_DIAG_STATS) return Buffer.alloc(10);
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();
    assert.equal(ext.extConfirmActive, true);
    assert.equal(ext.extIncomingActive, true);

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.equal(published[0].payload.status, "ok");
    assert.ok(published[0].payload.data.errors.some((e) => e.includes("SYS_ZS_DIAG_STATS: malformed response (10 B)")));

    muteCapsAfterReset = true;
    transport.emitUnpi(Type.AREQ, Subsystem.SYS, 0x80, [0x00, 0x02, 0x01, 0x01, 0x01, 0x00]);
    assert.equal(ext.extConfirmActive, false);
    assert.equal(ext.extIncomingActive, false);
    t.mock.timers.tick(5000);
    await flushMicrotasks();
    assert.equal(ext.extConfirmActive, false);
    assert.equal(ext.extIncomingActive, false);
    await runWithMockTimers(t, ext.stop(), 100);
});

test("stop() cancels in-flight snapshot on dead link with zero unhandled rejections", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
        let deadLink = false;
        const {znp, transport} = makeRealZnp({
            pingCaps: 0x2459,
            responder: (frame) => {
                if (deadLink) return null;
                if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_CAPS) {
                    return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
                }
                return null;
            },
        });
        const {ext, published, listeners} = makeHarness(znp);
        await ext.start();

        deadLink = true;
        t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
        const deadSnap = Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"}));
        await flushMicrotasks();
        await runWithMockTimers(t, ext.stop(), 100);
        await deadSnap;
        assert.equal(published.length, 0);
        assert.equal(ext.inFlight, false);
        // Advance past Znp's real waitress SREQ timeout (2500 ms) so inner promises reject after stop() returns.
        t.mock.timers.tick(10000);
        await flushMicrotasks();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(unhandled.length, 0);
        assert.equal(transport.listenerCount("data"), 1);
    } finally {
        process.off("unhandledRejection", onUnhandled);
    }
});

test("diag_stats reset_hwm flag, burst delta diffing, and resetInd baseline clear", async (t) => {
    t.mock.timers.enable({apis: ["setTimeout", "Date"]});
    const diagFlagsSent: number[][] = [];
    let callIdx = 0;
    const snapshots = [
        {uptime: 100, ring: 0xffff, pool: 2, outbox: 3, mt: 4, crc: 0xfffe},
        {uptime: 112, ring: 0x0003, pool: 5, outbox: 3, mt: 9, crc: 0x0002},
        {uptime: 5, ring: 0, pool: 0, outbox: 0, mt: 0, crc: 0},
    ];
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem !== Subsystem.SYS) return null;
            if (frame.commandID === SYS_MODEL_NAME) return Buffer.from("SLZB\0");
            if (frame.commandID === SYS_ZS_CAPS) {
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
            }
            if (frame.commandID === SYS_ZS_DUP_STATS) return [0x00, 0x00, 0x00, 0x00];
            if (frame.commandID === SYS_ZS_TOPOLOGY_DUMP) return [0x00, 0x01, 0x00, 0xff, 0xff, 0x00];
            if (frame.commandID === SYS_ZS_DIAG_STATS) {
                diagFlagsSent.push([...frame.data]);
                const s = snapshots[Math.min(callIdx++, snapshots.length - 1)];
                return makeDiag72({uptime: s.uptime, crc: s.crc, noise: -90, flags: 0x07, drops: [s.ring, s.pool, s.outbox, s.mt]});
            }
            return null;
        },
    });
    const {ext, published, listeners} = makeHarness(znp);
    await ext.start();

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: JSON.stringify({reset_hwm: true})})));
    assert.deepEqual(diagFlagsSent[0], [0x01]);
    assert.equal(published[0].payload.data.diag_stats_delta, null);

    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS + 7000);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.deepEqual(diagFlagsSent[1], [0x00]);
    assert.equal(published[1].payload.data.diag_stats_delta?.mac.rx_crc_fail, 4);
    assert.deepEqual(published[1].payload.data.diag_stats_delta?.drops, {
        rx_ring_drops: 4,
        rx_pool_drops: 3,
        outbox_drops: 0,
        mt_drops: 5,
    });

    transport.emitUnpi(Type.AREQ, Subsystem.SYS, 0x80, [0x00, 0x02, 0x01, 0x01, 0x01, 0x00]);
    await flushMicrotasks();
    t.mock.timers.tick(MIN_SNAPSHOT_INTERVAL_MS);
    await runWithMockTimers(t, Promise.resolve(listeners[0]({topic: `zigbee2mqtt/${REQUEST_TOPIC}`, message: "{}"})));
    assert.equal(published[2].payload.data.diag_stats_delta, null);
    await ext.stop();
});

test("decoders strictly validate caps, diag stats, dup stats, topology 18B/22B, AF_INCOMING_MSG(_EXT), and UNPI resync", () => {
    assert.equal(decodeSysZsCaps(makeCapsSrsp(0x00, 0, 0))?.status, 0x00);
    assert.equal(decodeSysZsCaps(makeCapsSrsp(0x02, 0, 0))?.status, 0x02);
    assert.equal(decodeSysZsCaps(makeCapsSrsp(0x01, 0, 0)), null);
    assert.equal(decodeExtDataConfirm(Buffer.from([0x00, 1, 2])), null);

    // Non-zero status rejected on both decodeDiagStats and decodeDupStats.
    const errDiag = makeDiag72();
    errDiag[0] = 0x01;
    assert.equal(decodeDiagStats(errDiag), null);
    assert.equal(decodeDupStats(Buffer.from([0x01, 0x00, 0x00, 0x00])), null);

    // Bad FCS resync recovers embedded valid frame.
    const valid = new UnpiFrame(Type.SRSP, Subsystem.SYS, SYS_ZS_CAPS, Buffer.from([0x00])).toBuffer();
    const resynced = parseUnpiFrames(Buffer.concat([Buffer.from([0xfe, 0x01, 0x61, 0x73]), valid]));
    assert.equal(resynced.frames.length, 1);
    assert.equal(resynced.frames[0].commandID, SYS_ZS_CAPS);

    // AF_INCOMING_MSG_EXT (0x44 0x82): 64-bit IEEE source formatted via ZSpec.Utils.eui64LEBufferToHex.
    const decExtInc = decodeIncomingMsgExt(
        makeAfIncomingExt({srcMode: 3, srcIeee: 0x00124b0012345678n, macSrc: 0x1234, lqi: 175, radius: 29, rssi: -62, hops: 3, flags: 0x10}),
    );
    assert.ok(decExtInc);
    assert.equal(decExtInc.src, "0x00124b0012345678");
    assert.equal(decExtInc.lqi, 175);
    assert.equal(decExtInc.rssi, -62);
    assert.equal(decExtInc.hops, 3);
    assert.equal(decExtInc.source_routed, true);

    // Standard 20+len AF_INCOMING_MSG returns null for ext fields.
    const stdInc = Buffer.alloc(17 + 1 + 3);
    stdInc.writeUInt16LE(0x1111, 4);
    stdInc[16] = 1;
    stdInc.writeUInt16LE(0x1111, 18);
    stdInc[20] = 30;
    const decStd = decodeIncomingMsg(stdInc);
    assert.equal(decStd?.direct, true);
    assert.equal(decStd?.rssi, null);
    assert.equal(decStd?.source_routed, null);

    // Full-field decodeDiagStats offset verification, diag_flags masking, 0x7F noise sentinel, and strict 72 B gate.
    const diag = Buffer.alloc(72);
    diag[0] = 0x00;
    diag[1] = 1;
    diag.writeUInt16LE(4321, 2);
    diag.writeUInt16LE(11, 4);
    diag.writeUInt16LE(12, 6);
    diag.writeUInt16LE(13, 8);
    diag.writeUInt16LE(14, 10);
    diag.writeUInt16LE(15, 12);
    diag.writeUInt16LE(16, 14);
    diag.writeInt8(-88, 16);
    diag[17] = 0x07;
    diag.writeUInt16LE(18, 18);
    diag.writeUInt16LE(19, 20);
    diag.writeUInt16LE(20, 22);
    diag.writeUInt16LE(21, 24);
    diag.writeUInt16LE(22, 26);
    diag.writeUInt16LE(23, 28);
    diag.writeUInt16LE(24, 30);
    diag.writeUInt16LE(25, 32);
    diag.writeUInt16LE(26, 34);
    diag.writeUInt16LE(27, 36);
    diag.writeUInt16LE(28, 38);
    diag.writeUInt16LE(29, 40);
    diag.writeUInt16LE(30, 42);
    diag.writeUInt16LE(31, 44);
    diag[46] = 4;
    diag[47] = 9;
    diag[48] = 32;
    diag[49] = 1;
    diag[50] = 5;
    diag[51] = 10;
    diag[52] = 64;
    diag[53] = 2;
    diag[54] = 6;
    diag[55] = 16;
    diag.writeUInt16LE(42, 56);
    diag.writeUInt16LE(300, 58);
    diag[60] = 7;
    diag[61] = 8;
    diag.writeUInt16LE(33, 62);
    diag.writeUInt16LE(0x0102, 64);
    diag.writeUInt16LE(0x0304, 66);
    diag.writeUInt16LE(0x0506, 68);
    diag.writeUInt16LE(0x0708, 70);
    assert.equal(decodeDiagStats(diag.subarray(0, 64)), null);
    assert.deepEqual(decodeDiagStats(diag), {
        version: 1,
        uptime_s: 4321,
        mac: {tx_retries: 11, cca_failures: 12, no_ack: 13, rx_crc_fail: 16, noise_floor_dbm: -88, diag_flags: 0x07},
        nwk_aps: {
            nwk_unicast_retries: 14,
            aps_ack_retries: 15,
            rx_mic_fail: 18,
            rx_replay_or_nokey: 19,
            nwk_rx_dropped: 20,
            aps_duplicates: 33,
        },
        routing: {
            nwk_status_no_route: 21,
            nwk_status_link_fail: 22,
            nwk_status_src_rtg_fail: 23,
            nwk_status_mto_fail: 24,
            rreq_tx: 25,
            rreq_rx: 26,
            rrep_rx: 27,
            mtorr_tx: 28,
            route_record_rx: 29,
            route_repairs: 30,
            relay_invalidations: 31,
        },
        watermarks: {
            pool: {in_use: 4, hwm: 9, cap: 32, alloc_fail: 1},
            rtg: {in_use: 5, hwm: 10, cap: 64},
            provisional: {in_use: 2, hwm: 6, cap: 16},
            nodes: {in_use: 42, cap: 300},
            pending_routes_hwm: 7,
            await_ack_hwm: 8,
        },
        drops: {
            rx_ring_drops: 0x0102,
            rx_pool_drops: 0x0304,
            outbox_drops: 0x0506,
            mt_drops: 0x0708,
        },
    });
    const maskedDiag = Buffer.from(diag);
    maskedDiag[17] = 0x00;
    const decodedMasked = decodeDiagStats(maskedDiag);
    assert.equal(decodedMasked?.mac.rx_crc_fail, null);
    assert.equal(decodedMasked?.mac.noise_floor_dbm, null);
    assert.deepEqual(decodedMasked?.drops, {
        rx_ring_drops: null,
        rx_pool_drops: null,
        outbox_drops: null,
        mt_drops: null,
    });
    const sentinelDiag = Buffer.from(diag);
    sentinelDiag[16] = 0x7f;
    assert.equal(decodeDiagStats(sentinelDiag)?.mac.rx_crc_fail, 16);
    assert.equal(decodeDiagStats(sentinelDiag)?.mac.noise_floor_dbm, null);
    assert.equal(decodeDiagStats(sentinelDiag)?.drops.rx_ring_drops, 0x0102);

    // DupStats validation + multi-entry decoding with overflow.
    assert.equal(decodeDupStats(Buffer.from([0x00, 0x02, 0x00, 0x00, 0x34, 0x12, 1, 2])), null);
    assert.equal(decodeDupStats(Buffer.from([0x00, 0x00, 0x00, 0x00]))?.count, 0);
    assert.deepEqual(decodeDupStats(Buffer.from([0x00, 0x02, 0x05, 0x00, 0x34, 0x12, 1, 2, 0xab, 0xcd, 3, 4])), {
        count: 2,
        overflow: 5,
        entries: [
            {nwk: "0x1234", aps_dups: 1, nwk_dups: 2},
            {nwk: "0xcdab", aps_dups: 3, nwk_dups: 4},
        ],
    });

    // Topology 18B (v1.0.x) full-field decoding + summary.
    const entry18 = Buffer.alloc(18);
    entry18.writeUInt16LE(0x2222, 0);
    entry18.writeBigUInt64LE(0x00124b0000002222n, 2);
    entry18.writeUInt16LE(0x1111, 10);
    entry18.writeInt8(-70, 12);
    entry18[13] = 140;
    entry18[14] = 2;
    entry18[15] = 0; // SourceRoute
    entry18.writeUInt16LE(0xffff, 16);
    const page18 = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0xff, 0xff, 0x01]), entry18]);
    const dec18 = decodeTopologyPage(page18, false);
    assert.ok(dec18);
    assert.equal(dec18.entryLen, 18);
    assert.deepEqual(dec18.entries[0], {
        nwk: "0x2222",
        ieee: "0x00124b0000002222",
        last_hop: "0x1111",
        rssi: -70,
        lqi: 140,
        hops: 2,
        hops_kind: "SourceRoute",
        age_s: null,
    });
    assert.deepEqual(summarizeTopology(dec18.entries, false), {
        total_devices: 1,
        direct: 0,
        multi_hop: 1,
        never_heard: 1,
        by_hops_kind: {SourceRoute: 1},
    });

    // Topology 22B (v1.1.0+) full-field decoding + invalid stride + count=0.
    const badTopo = Buffer.alloc(6 + 20);
    badTopo[5] = 1;
    assert.equal(decodeTopologyPage(badTopo, true), null);
    assert.equal(decodeTopologyPage(Buffer.from([0x00, 0x01, 0x00, 0xff, 0xff, 0x00, 0xaa]), true), null);
    const e22a = makeTopoEntry22(0x1234, 0x73, 0x5678);
    e22a[18] = 0x53; // in_cost=3, out_cost=5
    const e22b = makeTopoEntry22(0x3456, 0x00, 0xffff);
    e22b[14] = 3;
    e22b[15] = 2; // Radius
    e22b.writeUInt16LE(0xffff, 16);
    const page22 = Buffer.concat([Buffer.from([0x00, 0x09, 0x00, 0xff, 0xff, 0x02]), e22a, e22b]);
    const dec22 = decodeTopologyPage(page22, true);
    assert.ok(dec22);
    assert.equal(dec22.entryLen, 22);
    assert.equal(dec22.entries[0].in_cost, 3);
    assert.equal(dec22.entries[0].out_cost, 5);
    assert.equal(dec22.entries[0].route_tier, "StrongDirectSibling");
    assert.equal(dec22.entries[0].link_fail_armed, true);
    assert.equal(dec22.entries[0].one_way_link_status, true);
    assert.equal(dec22.entries[0].route_record_required, true);
    assert.equal(dec22.entries[0].effective_next_hop, "0x5678");
    assert.equal(dec22.entries[1].effective_next_hop, null);
    assert.deepEqual(summarizeTopology(dec22.entries, true), {
        total_devices: 2,
        direct: 1,
        multi_hop: 1,
        never_heard: 1,
        by_hops_kind: {Direct: 1, Radius: 1},
        by_route_tier: {StrongDirectSibling: 1, None: 1},
        link_fail_armed: 1,
        one_way_link_status: 1,
        route_record_required: 1,
        unroutable: 1,
    });
});

test("computeDiagStatsDelta returns null drop deltas without flag 0x04 and flags uptime wrap/reboot", () => {
    const noDrops = decodeDiagStats(makeDiag72({uptime: 100, flags: 0x03, drops: [1, 2, 3, 4]}));
    const withDrops = decodeDiagStats(makeDiag72({uptime: 120, flags: 0x07, drops: [5, 6, 7, 8]}));
    assert.ok(noDrops !== null && withDrops !== null);

    const nullDrops = {rx_ring_drops: null, rx_pool_drops: null, outbox_drops: null, mt_drops: null};
    assert.deepEqual(computeDiagStatsDelta(noDrops, withDrops).drops, nullDrops);
    assert.deepEqual(computeDiagStatsDelta(withDrops, noDrops).drops, nullDrops);
    assert.deepEqual(computeDiagStatsDelta(noDrops, noDrops).drops, nullDrops);

    const normal = computeDiagStatsDelta(noDrops, withDrops);
    assert.equal(normal.uptime_wrapped_or_rebooted, false);
    assert.equal(normal.uptime_s, 20);

    // 16-bit rollover: 65530 -> 10 yields delta 16.
    const preWrap = decodeDiagStats(makeDiag72({uptime: 65530, flags: 0x07, drops: [1, 2, 3, 4]}));
    const postWrap = decodeDiagStats(makeDiag72({uptime: 10, flags: 0x07, drops: [3, 5, 7, 9]}));
    assert.ok(preWrap !== null && postWrap !== null);
    const wrapped = computeDiagStatsDelta(preWrap, postWrap, 5000);
    assert.equal(wrapped.elapsed_ms, 5000);
    assert.equal(wrapped.uptime_wrapped_or_rebooted, true);
    assert.equal(wrapped.uptime_s, 16);
    assert.deepEqual(wrapped.drops, {rx_ring_drops: 2, rx_pool_drops: 3, outbox_drops: 4, mt_drops: 5});

    // Reboot: 500 -> 5 yields wrap-safe 16-bit delta and sets uptime_wrapped_or_rebooted.
    const preReboot = decodeDiagStats(makeDiag72({uptime: 500, flags: 0x07, drops: [10, 10, 10, 10]}));
    const postReboot = decodeDiagStats(makeDiag72({uptime: 5, flags: 0x07, drops: [0, 0, 0, 0]}));
    assert.ok(preReboot !== null && postReboot !== null);
    const rebooted = computeDiagStatsDelta(preReboot, postReboot);
    assert.equal(rebooted.uptime_wrapped_or_rebooted, true);
    assert.equal(rebooted.uptime_s, (5 - 500) & 0xffff);
});

test("emits lazy debug zs:af_confirm and zs:af_rx lines for extended AF frames only", async () => {
    const {znp, transport} = makeRealZnp({
        pingCaps: 0x2459,
        responder: (frame) => {
            if (frame.subsystem === Subsystem.AF && frame.commandID === 0x01) return [ZnpCommandStatus.SUCCESS];
            if (frame.subsystem === Subsystem.SYS && frame.commandID === SYS_ZS_CAPS) {
                return makeCapsSrsp(0x00, frame.data.length === 3 ? frame.data[1] : 0x06, CAPS_FEATURES_R23_COORD);
            }
            return null;
        },
    });
    const {ext, logs, rawDebugMessages} = makeHarness(znp);
    await ext.start();
    logs.length = 0;
    rawDebugMessages.length = 0;

    // Seed TX correlation for tid=7 so zs:af_confirm logs cluster=0x0006.
    await znp.request(Subsystem.AF, "dataRequest", {
        dstaddr: 0x1234,
        destendpoint: 1,
        srcendpoint: 1,
        clusterid: 0x0006,
        transid: 7,
        options: 0x30,
        radius: 30,
        len: 1,
        data: Buffer.from([0xaa]),
    });

    // Extended 10 B AF_DATA_CONFIRM (0x44 0x80): correlated success with RSSI/LQI, and uncorrelated failure with 0x7F unknown sentinel.
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0x00, 1, 7, 0x34, 0x12, 0x10, 2, 0xc6, 195, 1]); // -58 dBm, LQI 195
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0xe9, 3, 8, 0x45, 0x23, 0x11, 3, 0x7f, 0xff, 0]);

    // Extended 0x44 0x81 (sr=0 and sr=1) and 0x44 0x82 short-mode (sr=1) with 3-byte trailers.
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG,
        makeAfIncomingStd({cluster: 0x0006, src: 0x1234, srcEp: 2, macSrc: 0x1234, lqi: 180, radius: 30, rssi: -55, hops: 1, flags: 0x04}),
    );
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG,
        makeAfIncomingStd({cluster: 0x0008, src: 0x1235, srcEp: 2, macSrc: 0x1234, lqi: 160, radius: 28, rssi: -62, hops: 2, flags: 0x10}),
    );
    transport.emitUnpi(
        Type.AREQ,
        Subsystem.AF,
        AF_INCOMING_MSG_EXT,
        makeAfIncomingExt({
            cluster: 0x0008,
            srcMode: 2,
            srcShort: 0x2345,
            srcEp: 4,
            macSrc: 0x1234,
            lqi: 150,
            radius: 27,
            rssi: -68,
            hops: 2,
            flags: 0x10,
        }),
    );

    // Standard non-extended frames (3 B confirm, 20+len B 0x81, 30+len B 0x82 without 3 B trailer) must NOT log.
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_DATA_CONFIRM, [0x00, 1, 9]);
    const stdInc = Buffer.alloc(17 + 2 + 3);
    stdInc.writeUInt16LE(0x3333, 4);
    stdInc[6] = 1;
    stdInc[9] = 190;
    stdInc[16] = 2;
    stdInc.writeUInt16LE(0x3333, 19);
    stdInc[21] = 30;
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_INCOMING_MSG, stdInc);
    const stdIncExt = Buffer.alloc(27 + 2 + 3);
    stdIncExt[4] = 2;
    stdIncExt.writeUInt16LE(0x4444, 5);
    stdIncExt[13] = 1;
    stdIncExt[18] = 170;
    stdIncExt.writeUInt16LE(2, 25);
    stdIncExt.writeUInt16LE(0x4444, 29);
    stdIncExt[31] = 29;
    transport.emitUnpi(Type.AREQ, Subsystem.AF, AF_INCOMING_MSG_EXT, stdIncExt);

    assert.equal(rawDebugMessages.length, 5);
    assert.ok(rawDebugMessages.every((m) => typeof m === "function"));
    assert.deepEqual(logs, [
        {
            level: "debug",
            namespace: LOG_NS,
            message: "zs:af_confirm dst=0x1234 ep=1 cluster=0x0006 tid=7 status=SUCCESS mac_retries=2 aps_retries=1 ack_rssi=-58 ack_lqi=195",
        },
        {
            level: "debug",
            namespace: LOG_NS,
            message: "zs:af_confirm dst=0x2345 ep=3 cluster=null tid=8 status=MAC_NO_ACK mac_retries=3 aps_retries=0 ack_rssi=null ack_lqi=null",
        },
        {
            level: "debug",
            namespace: LOG_NS,
            message: "zs:af_rx src=0x1234 ep=2 cluster=0x0006 mac_src=0x1234 lqi=180 rssi=-55 hops=1 radius=30 sr=0",
        },
        {
            level: "debug",
            namespace: LOG_NS,
            message: "zs:af_rx src=0x1235 ep=2 cluster=0x0008 mac_src=0x1234 lqi=160 rssi=-62 hops=2 radius=28 sr=1",
        },
        {
            level: "debug",
            namespace: LOG_NS,
            message: "zs:af_rx src=0x2345 ep=4 cluster=0x0008 mac_src=0x1234 lqi=150 rssi=-68 hops=2 radius=27 sr=1",
        },
    ]);
    await ext.stop();
});

test("built bundle loads cleanly and exposes constructor directly", () => {
    const bundleUrl = new URL("./dist/zerostack_diagnostics.js", import.meta.url);
    const bundlePath = fileURLToPath(bundleUrl);
    const source = readFileSync(bundlePath, "utf8");
    const mod = {exports: {} as Record<string, unknown>};
    const wrapper = vm.runInThisContext(`(function (exports, require, module) {\n${source}\n})`, {filename: bundlePath}) as (
        exports: Record<string, unknown>,
        require: NodeRequire,
        module: {exports: Record<string, unknown>},
    ) => void;
    wrapper(mod.exports, createRequire(bundleUrl), mod);
    assert.equal(typeof mod.exports, "function");
});
