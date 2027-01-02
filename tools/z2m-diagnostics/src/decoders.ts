// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 SMLIGHT

import {ZSpec} from "zigbee-herdsman";
import {ZnpCommandStatus} from "zigbee-herdsman/dist/adapter/z-stack/constants/common.js";
import {CAPS_DUP_STATS, CAPS_FEATURE_PASSIVE_TELEMETRY, CAPS_TOPOLOGY, HOPS_KINDS, ROUTE_TIERS} from "./constants.ts";
import type {
    DiagStats,
    DiagStatsDelta,
    DupStats,
    ExtDataConfirm,
    IncomingMsgInfo,
    SysZsCaps,
    TopologyEntry,
    TopologyPage,
    TopologySummary,
} from "./types.ts";
import {hex16, statusName} from "./unpi.ts";

export function decodeSysZsCaps(buf: Buffer | null | undefined): SysZsCaps | null {
    if (buf?.length !== 11) return null;
    if (buf[0] !== ZnpCommandStatus.SUCCESS && buf[0] !== ZnpCommandStatus.INVALID_PARAM) return null;
    const features = buf.readUInt32LE(7);
    return {
        status: buf[0],
        version: buf[1],
        have: buf[2],
        rx_budget: buf.readUInt16LE(3),
        nodes_cap: buf.readUInt16LE(5),
        features,
        features_hex: `0x${features.toString(16).padStart(8, "0")}`,
        supports_topology: (features & CAPS_TOPOLOGY) !== 0,
        supports_dup_stats: (features & CAPS_DUP_STATS) !== 0,
        supports_passive_telemetry: (features & CAPS_FEATURE_PASSIVE_TELEMETRY) !== 0,
    };
}

// AF_DATA_CONFIRM (0x44 0x80): 10 B when CAPS_EXT_CONFIRM (0x02) is active.
export function decodeExtDataConfirm(buf: Buffer | null | undefined): ExtDataConfirm | null {
    if (buf?.length !== 10) return null;
    const ackRssi = buf.readInt8(7);
    return {
        status: buf[0],
        status_name: statusName(buf[0]),
        endpoint: buf[1],
        trans_id: buf[2],
        dst: hex16(buf.readUInt16LE(3)),
        req_seq: buf[5],
        mac_retries: buf[6],
        ack_rssi: ackRssi === 0x7f ? null : ackRssi,
        ack_lqi: ackRssi === 0x7f ? null : buf[8],
        aps_retries: buf[9],
    };
}

// Standard AF_INCOMING_MSG (0x44 0x81): 17 B header + data[len] + 3 B [mac_src_addr, radius],
// plus optional 3 B CAPS_EXT_INCOMING trailer [rssi: i8, hops: u8, flags: u8].
export function decodeIncomingMsg(buf: Buffer | null | undefined): IncomingMsgInfo | null {
    if (!buf || buf.length < 17) return null;
    const len = buf[16];
    if (buf.length < 17 + len) return null;
    const hasTrailer = buf.length >= 20 + len;
    const hasExt = buf.length >= 23 + len;
    const src = buf.readUInt16LE(4);
    const macSrc = hasTrailer ? buf.readUInt16LE(17 + len) : null;
    const flags = hasExt ? buf[22 + len] : null;
    return {
        cluster: hex16(buf.readUInt16LE(2)),
        src: hex16(src),
        src_endpoint: buf[6],
        lqi: buf[9],
        timestamp: buf.readUInt32LE(11),
        mac_src: macSrc === null ? null : hex16(macSrc),
        direct: macSrc === null ? null : macSrc === src,
        radius: hasTrailer ? buf[19 + len] : null,
        rssi: hasExt ? buf.readInt8(20 + len) : null,
        hops: hasExt ? buf[21 + len] : null,
        flags,
        source_routed: flags === null ? null : (flags & 0x10) !== 0,
    };
}

// Extended AF_INCOMING_MSG_EXT (0x44 0x82): 27 B header + data[len] + 3 B [mac_src_addr, radius],
// plus optional 3 B CAPS_EXT_INCOMING trailer [rssi: i8, hops: u8, flags: u8].
export function decodeIncomingMsgExt(buf: Buffer | null | undefined): IncomingMsgInfo | null {
    if (!buf || buf.length < 27) return null;
    const len = buf.readUInt16LE(25);
    if (buf.length < 27 + len) return null;
    const hasTrailer = buf.length >= 30 + len;
    const hasExt = buf.length >= 33 + len;
    const srcAddrMode = buf[4];
    const srcNwk = srcAddrMode === 2 ? buf.readUInt16LE(5) : null;
    const src = srcAddrMode === 3 ? ZSpec.Utils.eui64LEBufferToHex(buf.subarray(5, 13)) : srcNwk !== null ? hex16(srcNwk) : "0x0000";
    const macSrc = hasTrailer ? buf.readUInt16LE(27 + len) : null;
    const flags = hasExt ? buf[32 + len] : null;
    return {
        cluster: hex16(buf.readUInt16LE(2)),
        src,
        src_endpoint: buf[13],
        lqi: buf[18],
        timestamp: buf.readUInt32LE(20),
        mac_src: macSrc === null ? null : hex16(macSrc),
        direct: macSrc === null || srcNwk === null ? null : macSrc === srcNwk,
        radius: hasTrailer ? buf[29 + len] : null,
        rssi: hasExt ? buf.readInt8(30 + len) : null,
        hops: hasExt ? buf[31 + len] : null,
        flags,
        source_routed: flags === null ? null : (flags & 0x10) !== 0,
    };
}

export function decodeDiagStats(buf: Buffer | null | undefined): DiagStats | null {
    if (buf?.length !== 72) return null;
    if (buf[0] !== ZnpCommandStatus.SUCCESS) return null;
    const u16 = (o: number): number => buf.readUInt16LE(o);
    const flags = buf[17];
    const noise = buf.readInt8(16);
    const dropsValid = (flags & 0x04) !== 0;
    return {
        version: buf[1],
        uptime_s: u16(2),
        mac: {
            tx_retries: u16(4),
            cca_failures: u16(6),
            no_ack: u16(8),
            rx_crc_fail: (flags & 0x01) !== 0 ? u16(14) : null,
            noise_floor_dbm: (flags & 0x02) !== 0 && noise !== 0x7f ? noise : null,
            diag_flags: flags,
        },
        nwk_aps: {
            nwk_unicast_retries: u16(10),
            aps_ack_retries: u16(12),
            rx_mic_fail: u16(18),
            rx_replay_or_nokey: u16(20),
            nwk_rx_dropped: u16(22),
            aps_duplicates: u16(62),
        },
        routing: {
            nwk_status_no_route: u16(24),
            nwk_status_link_fail: u16(26),
            nwk_status_src_rtg_fail: u16(28),
            nwk_status_mto_fail: u16(30),
            rreq_tx: u16(32),
            rreq_rx: u16(34),
            rrep_rx: u16(36),
            mtorr_tx: u16(38),
            route_record_rx: u16(40),
            route_repairs: u16(42),
            relay_invalidations: u16(44),
        },
        watermarks: {
            pool: {in_use: buf[46], hwm: buf[47], cap: buf[48], alloc_fail: buf[49]},
            rtg: {in_use: buf[50], hwm: buf[51], cap: buf[52]},
            provisional: {in_use: buf[53], hwm: buf[54], cap: buf[55]},
            nodes: {in_use: u16(56), cap: u16(58)},
            pending_routes_hwm: buf[60],
            await_ack_hwm: buf[61],
        },
        drops: {
            rx_ring_drops: dropsValid ? u16(64) : null,
            rx_pool_drops: dropsValid ? u16(66) : null,
            outbox_drops: dropsValid ? u16(68) : null,
            mt_drops: dropsValid ? u16(70) : null,
        },
    };
}

const diffU16 = (prev: number, curr: number): number => (curr - prev) & 0xffff;
const diffU16Opt = (prev: number | null, curr: number | null): number | null => (prev === null || curr === null ? null : diffU16(prev, curr));
const diffU8 = (prev: number, curr: number): number => (curr - prev) & 0xff;

export function computeDiagStatsDelta(prev: DiagStats, curr: DiagStats, elapsedMs: number | null = null): DiagStatsDelta {
    return {
        elapsed_ms: elapsedMs,
        uptime_s: diffU16(prev.uptime_s, curr.uptime_s),
        uptime_wrapped_or_rebooted: curr.uptime_s < prev.uptime_s,
        mac: {
            tx_retries: diffU16(prev.mac.tx_retries, curr.mac.tx_retries),
            cca_failures: diffU16(prev.mac.cca_failures, curr.mac.cca_failures),
            no_ack: diffU16(prev.mac.no_ack, curr.mac.no_ack),
            rx_crc_fail: diffU16Opt(prev.mac.rx_crc_fail, curr.mac.rx_crc_fail),
        },
        nwk_aps: {
            nwk_unicast_retries: diffU16(prev.nwk_aps.nwk_unicast_retries, curr.nwk_aps.nwk_unicast_retries),
            aps_ack_retries: diffU16(prev.nwk_aps.aps_ack_retries, curr.nwk_aps.aps_ack_retries),
            rx_mic_fail: diffU16(prev.nwk_aps.rx_mic_fail, curr.nwk_aps.rx_mic_fail),
            rx_replay_or_nokey: diffU16(prev.nwk_aps.rx_replay_or_nokey, curr.nwk_aps.rx_replay_or_nokey),
            nwk_rx_dropped: diffU16(prev.nwk_aps.nwk_rx_dropped, curr.nwk_aps.nwk_rx_dropped),
            aps_duplicates: diffU16(prev.nwk_aps.aps_duplicates, curr.nwk_aps.aps_duplicates),
        },
        routing: {
            nwk_status_no_route: diffU16(prev.routing.nwk_status_no_route, curr.routing.nwk_status_no_route),
            nwk_status_link_fail: diffU16(prev.routing.nwk_status_link_fail, curr.routing.nwk_status_link_fail),
            nwk_status_src_rtg_fail: diffU16(prev.routing.nwk_status_src_rtg_fail, curr.routing.nwk_status_src_rtg_fail),
            nwk_status_mto_fail: diffU16(prev.routing.nwk_status_mto_fail, curr.routing.nwk_status_mto_fail),
            rreq_tx: diffU16(prev.routing.rreq_tx, curr.routing.rreq_tx),
            rreq_rx: diffU16(prev.routing.rreq_rx, curr.routing.rreq_rx),
            rrep_rx: diffU16(prev.routing.rrep_rx, curr.routing.rrep_rx),
            mtorr_tx: diffU16(prev.routing.mtorr_tx, curr.routing.mtorr_tx),
            route_record_rx: diffU16(prev.routing.route_record_rx, curr.routing.route_record_rx),
            route_repairs: diffU16(prev.routing.route_repairs, curr.routing.route_repairs),
            relay_invalidations: diffU16(prev.routing.relay_invalidations, curr.routing.relay_invalidations),
        },
        pool_alloc_fail: diffU8(prev.watermarks.pool.alloc_fail, curr.watermarks.pool.alloc_fail),
        drops: {
            rx_ring_drops: diffU16Opt(prev.drops.rx_ring_drops, curr.drops.rx_ring_drops),
            rx_pool_drops: diffU16Opt(prev.drops.rx_pool_drops, curr.drops.rx_pool_drops),
            outbox_drops: diffU16Opt(prev.drops.outbox_drops, curr.drops.outbox_drops),
            mt_drops: diffU16Opt(prev.drops.mt_drops, curr.drops.mt_drops),
        },
    };
}

export function decodeDupStats(buf: Buffer | null | undefined): DupStats | null {
    if (!buf || buf.length < 4 || buf[0] !== ZnpCommandStatus.SUCCESS || buf.length !== 4 + buf[1] * 4) return null;
    const entries: DupStats["entries"] = [];
    for (let i = 0; i < buf[1]; i++) {
        const off = 4 + i * 4;
        entries.push({nwk: hex16(buf.readUInt16LE(off)), aps_dups: buf[off + 2], nwk_dups: buf[off + 3]});
    }
    return {count: buf[1], overflow: buf.readUInt16LE(2), entries};
}

export function decodeTopologyPage(buf: Buffer | null | undefined, defaultExtended22: boolean): TopologyPage | null {
    if (!buf || buf.length < 6) return null;
    const status = buf[0];
    const generation = buf.readUInt16LE(1);
    const next = buf.readUInt16LE(3);
    const count = buf[5];
    if (status !== ZnpCommandStatus.SUCCESS) return {status, generation, next, count: 0, entryLen: 0, entries: []};
    const bodyBytes = buf.length - 6;
    if (count === 0) {
        return bodyBytes === 0 ? {status, generation, next, count: 0, entryLen: defaultExtended22 ? 22 : 18, entries: []} : null;
    }
    const entryLen = bodyBytes === count * 22 ? 22 : bodyBytes === count * 18 ? 18 : 0;
    if (entryLen === 0) return null;

    const entries: TopologyEntry[] = [];
    for (let i = 0; i < count; i++) {
        const off = 6 + i * entryLen;
        const ageRaw = buf.readUInt16LE(off + 16);
        const entry: TopologyEntry = {
            nwk: hex16(buf.readUInt16LE(off)),
            ieee: ZSpec.Utils.eui64LEBufferToHex(buf.subarray(off + 2, off + 10)),
            last_hop: hex16(buf.readUInt16LE(off + 10)),
            rssi: buf.readInt8(off + 12),
            lqi: buf[off + 13],
            hops: buf[off + 14],
            hops_kind: HOPS_KINDS[buf[off + 15]] || "Unknown",
            age_s: ageRaw === 0xffff ? null : ageRaw,
        };
        if (entryLen === 22) {
            const costs = buf[off + 18];
            const flags = buf[off + 19];
            const nextHop = buf.readUInt16LE(off + 20);
            entry.in_cost = costs & 0x07;
            entry.out_cost = (costs >> 4) & 0x07;
            entry.route_tier = ROUTE_TIERS[flags & 0x0f] || "None";
            entry.link_fail_armed = (flags & 0x10) !== 0;
            entry.one_way_link_status = (flags & 0x20) !== 0;
            entry.route_record_required = (flags & 0x40) !== 0;
            entry.effective_next_hop = nextHop === 0xffff ? null : hex16(nextHop);
        }
        entries.push(entry);
    }
    return {status, generation, next, count, entryLen, entries};
}

export function summarizeTopology(entries: readonly TopologyEntry[], extended22: boolean): TopologySummary {
    const byRouteTier: Record<string, number> = {};
    let linkFailArmed = 0;
    let oneWayLinkStatus = 0;
    let routeRecordRequired = 0;
    let unroutable = 0;

    const summary: TopologySummary = {
        total_devices: entries.length,
        direct: 0,
        multi_hop: 0,
        never_heard: 0,
        by_hops_kind: {},
    };
    for (const e of entries) {
        summary.by_hops_kind[e.hops_kind] = (summary.by_hops_kind[e.hops_kind] || 0) + 1;
        if (e.age_s === null) summary.never_heard++;
        if (e.hops === 1) summary.direct++;
        else if (e.hops > 1) summary.multi_hop++;
        if (extended22) {
            const tier = e.route_tier || "None";
            byRouteTier[tier] = (byRouteTier[tier] || 0) + 1;
            if (e.link_fail_armed) linkFailArmed++;
            if (e.one_way_link_status) oneWayLinkStatus++;
            if (e.route_record_required) routeRecordRequired++;
            if (e.effective_next_hop === null) unroutable++;
        }
    }
    if (extended22) {
        summary.by_route_tier = byRouteTier;
        summary.link_fail_armed = linkFailArmed;
        summary.one_way_link_status = oneWayLinkStatus;
        summary.route_record_required = routeRecordRequired;
        summary.unroutable = unroutable;
    }
    return summary;
}
