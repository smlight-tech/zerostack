// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 SMLIGHT

import type {AdapterTypes} from "zigbee-herdsman";
import type {AdapterTransport} from "zigbee-herdsman/dist/adapter/transport.js";
import type {Znp} from "zigbee-herdsman/dist/adapter/z-stack/znp/znp.js";

export type ZnpRequestFn = Znp["request"] & {
    zsDiagWrapped?: boolean;
};

export interface ZnpRuntime extends Pick<Znp, "on" | "off" | "listenerCount" | "requestWithReply"> {
    transport: AdapterTransport;
    request: ZnpRequestFn;
}

export interface Z2mZigbee {
    zhController?: {
        adapter?: {
            znp?: ZnpRuntime | {requestWithReply?: unknown};
        };
    };
    firstCoordinatorEndpoint(): {getDevice(): {ieeeAddr?: string} | null} | null;
    getCoordinatorVersion(): Promise<AdapterTypes.CoordinatorVersion>;
    getNetworkParameters(): Promise<AdapterTypes.NetworkParameters>;
}

export interface Z2mMqtt {
    publish(topic: string, message: string, options: Record<string, unknown>): Promise<void> | void;
}

export interface MqttMessageData {
    topic?: string;
    message?: string;
}

export interface Z2mEventBus {
    onMQTTMessage(owner: object, callback: (data: MqttMessageData) => unknown): void;
    removeListeners(owner: object): void;
}

export interface Z2mSettings {
    get(): {
        mqtt: {
            base_topic: string;
        };
    };
}

export type Z2mLogMessage = string | (() => string);

export interface Z2mLogger {
    debug(message: Z2mLogMessage, namespace?: string): void;
    info(message: Z2mLogMessage, namespace?: string): void;
    warning(message: Z2mLogMessage, namespace?: string): void;
    error(message: Z2mLogMessage, namespace?: string): void;
}

export interface BridgeResponseEnvelope<T = Record<string, unknown>> {
    data: T;
    status: "ok" | "error";
    error?: string;
    transaction?: unknown;
}

export interface SysZsCaps {
    status: number;
    version: number;
    have: number;
    rx_budget: number;
    nodes_cap: number;
    features: number;
    features_hex: string;
    supports_topology: boolean;
    supports_dup_stats: boolean;
    supports_passive_telemetry: boolean;
}

export interface ExtDataConfirm {
    status: number;
    status_name: string;
    endpoint: number;
    trans_id: number;
    dst: string;
    req_seq: number;
    mac_retries: number;
    ack_rssi: number | null;
    ack_lqi: number | null;
    aps_retries: number;
}

export interface IncomingMsgInfo {
    cluster: string;
    src: string;
    src_endpoint: number;
    lqi: number;
    timestamp: number;
    mac_src: string | null;
    direct: boolean | null;
    radius: number | null;
    rssi: number | null;
    hops: number | null;
    flags: number | null;
    source_routed: boolean | null;
}

export interface DiagStats {
    version: number;
    uptime_s: number;
    mac: {
        tx_retries: number;
        cca_failures: number;
        no_ack: number;
        rx_crc_fail: number | null;
        noise_floor_dbm: number | null;
        diag_flags: number;
    };
    nwk_aps: {
        nwk_unicast_retries: number;
        aps_ack_retries: number;
        rx_mic_fail: number;
        rx_replay_or_nokey: number;
        nwk_rx_dropped: number;
        aps_duplicates: number;
    };
    routing: {
        nwk_status_no_route: number;
        nwk_status_link_fail: number;
        nwk_status_src_rtg_fail: number;
        nwk_status_mto_fail: number;
        rreq_tx: number;
        rreq_rx: number;
        rrep_rx: number;
        mtorr_tx: number;
        route_record_rx: number;
        route_repairs: number;
        relay_invalidations: number;
    };
    watermarks: {
        pool: {in_use: number; hwm: number; cap: number; alloc_fail: number};
        rtg: {in_use: number; hwm: number; cap: number};
        provisional: {in_use: number; hwm: number; cap: number};
        nodes: {in_use: number; cap: number};
        pending_routes_hwm: number;
        await_ack_hwm: number;
    };
    drops: {
        rx_ring_drops: number | null;
        rx_pool_drops: number | null;
        outbox_drops: number | null;
        mt_drops: number | null;
    };
}

export interface DiagStatsDelta {
    elapsed_ms: number | null;
    uptime_s: number;
    uptime_wrapped_or_rebooted: boolean;
    mac: {
        tx_retries: number;
        cca_failures: number;
        no_ack: number;
        rx_crc_fail: number | null;
    };
    nwk_aps: {
        nwk_unicast_retries: number;
        aps_ack_retries: number;
        rx_mic_fail: number;
        rx_replay_or_nokey: number;
        nwk_rx_dropped: number;
        aps_duplicates: number;
    };
    routing: {
        nwk_status_no_route: number;
        nwk_status_link_fail: number;
        nwk_status_src_rtg_fail: number;
        nwk_status_mto_fail: number;
        rreq_tx: number;
        rreq_rx: number;
        rrep_rx: number;
        mtorr_tx: number;
        route_record_rx: number;
        route_repairs: number;
        relay_invalidations: number;
    };
    pool_alloc_fail: number;
    drops: {
        rx_ring_drops: number | null;
        rx_pool_drops: number | null;
        outbox_drops: number | null;
        mt_drops: number | null;
    };
}

export interface DupStats {
    count: number;
    overflow: number;
    entries: Array<{nwk: string; aps_dups: number; nwk_dups: number}>;
}

export interface TopologyEntry {
    nwk: string;
    ieee: string;
    last_hop: string;
    rssi: number;
    lqi: number;
    hops: number;
    hops_kind: string;
    age_s: number | null;
    in_cost?: number;
    out_cost?: number;
    route_tier?: string;
    link_fail_armed?: boolean;
    one_way_link_status?: boolean;
    route_record_required?: boolean;
    effective_next_hop?: string | null;
}

export interface TopologyPage {
    status: number;
    generation: number;
    next: number;
    count: number;
    entryLen: number;
    entries: TopologyEntry[];
}

export interface TopologySummary {
    total_devices: number;
    direct: number;
    multi_hop: number;
    never_heard: number;
    by_hops_kind: Record<string, number>;
    by_route_tier?: Record<string, number>;
    link_fail_armed?: number;
    one_way_link_status?: number;
    route_record_required?: number;
    unroutable?: number;
}

export interface TopologySnapshot {
    entry_bytes: number;
    generation: number | null;
    generation_changed: boolean;
    pages: number;
    truncated: boolean;
    summary: TopologySummary;
    entries: TopologyEntry[] | undefined;
}

export interface AfTelemetryAccumulator {
    tx: {
        confirms: number;
        mac_retries: number;
        aps_retries: number;
        no_ack: number;
        ack_rssi_samples: number;
        ack_rssi_sum: number;
        ack_rssi_min: number | null;
        ack_lqi_sum: number;
        status_counts: Record<string, number>;
    };
    rx: {
        frames: number;
        direct: number;
        relayed: number;
        lqi_sum: number;
        lqi_min: number | null;
        radius_min: number | null;
        rssi_samples: number;
        rssi_sum: number;
        rssi_min: number | null;
        hops_max: number | null;
        source_routed: number | null;
    };
}

export interface AfTelemetrySummary {
    ext_confirm_active: boolean;
    ext_incoming_active: boolean;
    tx: {
        confirms: number;
        mac_retries: number;
        aps_retries: number;
        no_ack: number;
        ack_rssi_min: number | null;
        ack_rssi_avg: number | null;
        ack_lqi_avg: number | null;
        status_counts: Record<string, number>;
    };
    rx: {
        frames: number;
        direct: number;
        relayed: number;
        lqi_min: number | null;
        lqi_avg: number | null;
        radius_min: number | null;
        rssi_min: number | null;
        rssi_avg: number | null;
        hops_max: number | null;
        source_routed: number | null;
    };
}

export interface CoordinatorSnapshot {
    ieee: string | null;
    pan_id: string | null;
    ext_pan_id: string | null;
    channel: number | null;
    version: AdapterTypes.CoordinatorVersion | null;
    model_name: string | null;
}

export interface DiagnosticsEvent {
    ts: string;
    type: string;
    [key: string]: unknown;
}

export interface DiagnosticsSnapshot {
    schema_version: 1;
    timestamp: string;
    is_zerostack: boolean;
    ping_capabilities: string;
    coordinator: CoordinatorSnapshot;
    capabilities: SysZsCaps | null;
    af_telemetry: AfTelemetrySummary;
    diag_stats: DiagStats | null;
    diag_stats_delta: DiagStatsDelta | null;
    dup_stats: DupStats | null;
    topology: TopologySnapshot | null;
    recent_events: DiagnosticsEvent[];
    errors: string[];
}
