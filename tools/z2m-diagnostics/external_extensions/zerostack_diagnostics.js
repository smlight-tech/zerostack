// SPDX-License-Identifier: Apache-2.0 | Copyright (c) 2026 SMLIGHT | Zigbee2MQTT 2.14.3+ ZeroStack diagnostics extension
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/extension.ts
var import_promises = __toESM(require("node:timers/promises"), 1);
var import_common3 = require("zigbee-herdsman/dist/adapter/z-stack/constants/common.js");
var import_constants4 = require("zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js");

// src/constants.ts
var import_constants = require("zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js");
var import_definition = __toESM(require("zigbee-herdsman/dist/adapter/z-stack/znp/definition.js"), 1);
var import_parameterType = __toESM(require("zigbee-herdsman/dist/adapter/z-stack/znp/parameterType.js"), 1);
function unwrapDefault(mod) {
  return typeof mod === "object" && mod !== null && "default" in mod ? mod.default : mod;
}
var Definition = unwrapDefault(import_definition.default);
var ParameterType = unwrapDefault(import_parameterType.default);
var SYS_MODEL_NAME = 47;
var SYS_ZS_TOPOLOGY_DUMP = 114;
var SYS_ZS_CAPS = 115;
var SYS_ZS_DUP_STATS = 116;
var SYS_ZS_DIAG_STATS = 121;
var AF_DATA_CONFIRM = 128;
var AF_INCOMING_MSG = 129;
var AF_INCOMING_MSG_EXT = 130;
var AF_INCOMING_MSG_ZS = 132;
var MT_CAP_ZS = 8192;
var CAPS_COBS_MUX = 1 << 0;
var CAPS_EXT_CONFIRM = 1 << 1;
var CAPS_EXT_INCOMING = 1 << 2;
var CAPS_TOPOLOGY = 1 << 3;
var CAPS_DUP_STATS = 1 << 5;
var CAPS_FEATURE_PASSIVE_TELEMETRY = 1 << 14;
var ROUTE_TIERS = Object.freeze([
  "None",
  "DirectChild",
  "RtgTable",
  "StrongDirectSibling",
  "SourceRoute",
  "MarginalDirectSibling",
  "ProvisionalCache"
]);
var HOPS_KINDS = Object.freeze({
  0: "SourceRoute",
  1: "Direct",
  2: "Radius",
  255: "Unknown"
});
var MAX_RING_EVENTS = 64;
var MAX_CORRELATION_MAP = 64;
var MAX_TOPO_PAGES = 64;
var SREQ_TIMEOUT_MS = 2500;
var QUEUE_TIMEOUT_EXTRA_MS = 1e3;
var INTER_CMD_DELAY_MS = 15;
var TOPO_PAGE_DELAY_MS = 25;
var MIN_SNAPSHOT_INTERVAL_MS = 5e3;
var REQUEST_TOPIC = "bridge/request/zerostack/diagnostics";
var RESPONSE_TOPIC = "bridge/response/zerostack/diagnostics";
var LOG_NS = "ext:zerostack-diagnostics";
var ZEROSTACK_SYS_COMMANDS = [
  {
    name: "zsModelName",
    ID: SYS_MODEL_NAME,
    type: import_constants.Type.SREQ,
    request: [],
    response: []
  },
  {
    name: "zsTopologyDump",
    ID: SYS_ZS_TOPOLOGY_DUMP,
    type: import_constants.Type.SREQ,
    request: [{ name: "cursor", parameterType: ParameterType.UINT16 }],
    response: []
  },
  {
    name: "zsCaps",
    ID: SYS_ZS_CAPS,
    type: import_constants.Type.SREQ,
    request: [{ name: "data", parameterType: ParameterType.BUFFER }],
    response: []
  },
  {
    name: "zsDupStats",
    ID: SYS_ZS_DUP_STATS,
    type: import_constants.Type.SREQ,
    request: [{ name: "flags", parameterType: ParameterType.UINT8 }],
    response: []
  },
  {
    name: "zsDiagStats",
    ID: SYS_ZS_DIAG_STATS,
    type: import_constants.Type.SREQ,
    request: [{ name: "flags", parameterType: ParameterType.UINT8 }],
    response: []
  }
];
function registerZeroStackSysCommands() {
  const sysDefs = Definition[import_constants.Subsystem.SYS];
  for (const cmd of ZEROSTACK_SYS_COMMANDS) {
    if (!sysDefs.some((existing) => existing.ID === cmd.ID)) {
      sysDefs.push(cmd);
    }
  }
}

// src/decoders.ts
var import_zigbee_herdsman = require("zigbee-herdsman");
var import_common2 = require("zigbee-herdsman/dist/adapter/z-stack/constants/common.js");

// src/unpi.ts
var import_common = require("zigbee-herdsman/dist/adapter/z-stack/constants/common.js");
var import_constants2 = require("zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js");
var import_frame = require("zigbee-herdsman/dist/adapter/z-stack/unpi/frame.js");
var hex16 = (n) => `0x${(n & 65535).toString(16).padStart(4, "0")}`;
var statusName = (code) => import_common.ZnpCommandStatus[code] || `0x${(code & 255).toString(16).padStart(2, "0")}`;
function parseUnpiFrames(buf) {
  const frames = [];
  let offset = 0;
  while (offset < buf.length) {
    const sof = buf.indexOf(import_constants2.SOF, offset);
    if (sof < 0) return { frames, remaining: Buffer.alloc(0) };
    if (sof + import_constants2.MinMessageLength > buf.length) return { frames, remaining: buf.subarray(sof) };
    const dataLength = buf[sof + import_constants2.PositionDataLength];
    const fcsPosition = import_constants2.DataStart + dataLength;
    const frameLength = fcsPosition + 1;
    if (sof + frameLength > buf.length) return { frames, remaining: buf.subarray(sof) };
    try {
      const parsed = import_frame.Frame.fromBuffer(dataLength, fcsPosition, buf.subarray(sof, sof + frameLength));
      frames.push(new import_frame.Frame(parsed.type, parsed.subsystem, parsed.commandID, Buffer.from(parsed.data), parsed.length, parsed.fcs));
      offset = sof + frameLength;
    } catch {
      offset = sof + 1;
    }
  }
  return { frames, remaining: Buffer.alloc(0) };
}

// src/decoders.ts
function decodeSysZsCaps(buf) {
  if (buf?.length !== 11) return null;
  if (buf[0] !== import_common2.ZnpCommandStatus.SUCCESS && buf[0] !== import_common2.ZnpCommandStatus.INVALID_PARAM) return null;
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
    supports_passive_telemetry: (features & CAPS_FEATURE_PASSIVE_TELEMETRY) !== 0
  };
}
function decodeExtDataConfirm(buf) {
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
    ack_rssi: ackRssi === 127 ? null : ackRssi,
    ack_lqi: ackRssi === 127 ? null : buf[8],
    aps_retries: buf[9]
  };
}
function decodeIncomingMsg(buf) {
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
    source_routed: flags === null ? null : (flags & 16) !== 0
  };
}
function decodeIncomingMsgExt(buf) {
  if (!buf || buf.length < 27) return null;
  const len = buf.readUInt16LE(25);
  if (buf.length < 27 + len) return null;
  const hasTrailer = buf.length >= 30 + len;
  const hasExt = buf.length >= 33 + len;
  const srcAddrMode = buf[4];
  const srcNwk = srcAddrMode === 2 ? buf.readUInt16LE(5) : null;
  const src = srcAddrMode === 3 ? import_zigbee_herdsman.ZSpec.Utils.eui64LEBufferToHex(buf.subarray(5, 13)) : srcNwk !== null ? hex16(srcNwk) : "0x0000";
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
    source_routed: flags === null ? null : (flags & 16) !== 0
  };
}
function decodeDiagStats(buf) {
  if (buf?.length !== 72) return null;
  if (buf[0] !== import_common2.ZnpCommandStatus.SUCCESS) return null;
  const u16 = (o) => buf.readUInt16LE(o);
  const flags = buf[17];
  const noise = buf.readInt8(16);
  const dropsValid = (flags & 4) !== 0;
  return {
    version: buf[1],
    uptime_s: u16(2),
    mac: {
      tx_retries: u16(4),
      cca_failures: u16(6),
      no_ack: u16(8),
      rx_crc_fail: (flags & 1) !== 0 ? u16(14) : null,
      noise_floor_dbm: (flags & 2) !== 0 && noise !== 127 ? noise : null,
      diag_flags: flags
    },
    nwk_aps: {
      nwk_unicast_retries: u16(10),
      aps_ack_retries: u16(12),
      rx_mic_fail: u16(18),
      rx_replay_or_nokey: u16(20),
      nwk_rx_dropped: u16(22),
      aps_duplicates: u16(62)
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
      relay_invalidations: u16(44)
    },
    watermarks: {
      pool: { in_use: buf[46], hwm: buf[47], cap: buf[48], alloc_fail: buf[49] },
      rtg: { in_use: buf[50], hwm: buf[51], cap: buf[52] },
      provisional: { in_use: buf[53], hwm: buf[54], cap: buf[55] },
      nodes: { in_use: u16(56), cap: u16(58) },
      pending_routes_hwm: buf[60],
      await_ack_hwm: buf[61]
    },
    drops: {
      rx_ring_drops: dropsValid ? u16(64) : null,
      rx_pool_drops: dropsValid ? u16(66) : null,
      outbox_drops: dropsValid ? u16(68) : null,
      mt_drops: dropsValid ? u16(70) : null
    }
  };
}
var diffU16 = (prev, curr) => curr - prev & 65535;
var diffU16Opt = (prev, curr) => prev === null || curr === null ? null : diffU16(prev, curr);
var diffU8 = (prev, curr) => curr - prev & 255;
function computeDiagStatsDelta(prev, curr, elapsedMs = null) {
  return {
    elapsed_ms: elapsedMs,
    uptime_s: diffU16(prev.uptime_s, curr.uptime_s),
    uptime_wrapped_or_rebooted: curr.uptime_s < prev.uptime_s,
    mac: {
      tx_retries: diffU16(prev.mac.tx_retries, curr.mac.tx_retries),
      cca_failures: diffU16(prev.mac.cca_failures, curr.mac.cca_failures),
      no_ack: diffU16(prev.mac.no_ack, curr.mac.no_ack),
      rx_crc_fail: diffU16Opt(prev.mac.rx_crc_fail, curr.mac.rx_crc_fail)
    },
    nwk_aps: {
      nwk_unicast_retries: diffU16(prev.nwk_aps.nwk_unicast_retries, curr.nwk_aps.nwk_unicast_retries),
      aps_ack_retries: diffU16(prev.nwk_aps.aps_ack_retries, curr.nwk_aps.aps_ack_retries),
      rx_mic_fail: diffU16(prev.nwk_aps.rx_mic_fail, curr.nwk_aps.rx_mic_fail),
      rx_replay_or_nokey: diffU16(prev.nwk_aps.rx_replay_or_nokey, curr.nwk_aps.rx_replay_or_nokey),
      nwk_rx_dropped: diffU16(prev.nwk_aps.nwk_rx_dropped, curr.nwk_aps.nwk_rx_dropped),
      aps_duplicates: diffU16(prev.nwk_aps.aps_duplicates, curr.nwk_aps.aps_duplicates)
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
      relay_invalidations: diffU16(prev.routing.relay_invalidations, curr.routing.relay_invalidations)
    },
    pool_alloc_fail: diffU8(prev.watermarks.pool.alloc_fail, curr.watermarks.pool.alloc_fail),
    drops: {
      rx_ring_drops: diffU16Opt(prev.drops.rx_ring_drops, curr.drops.rx_ring_drops),
      rx_pool_drops: diffU16Opt(prev.drops.rx_pool_drops, curr.drops.rx_pool_drops),
      outbox_drops: diffU16Opt(prev.drops.outbox_drops, curr.drops.outbox_drops),
      mt_drops: diffU16Opt(prev.drops.mt_drops, curr.drops.mt_drops)
    }
  };
}
function decodeDupStats(buf) {
  if (!buf || buf.length < 4 || buf[0] !== import_common2.ZnpCommandStatus.SUCCESS || buf.length !== 4 + buf[1] * 4) return null;
  const entries = [];
  for (let i = 0; i < buf[1]; i++) {
    const off = 4 + i * 4;
    entries.push({ nwk: hex16(buf.readUInt16LE(off)), aps_dups: buf[off + 2], nwk_dups: buf[off + 3] });
  }
  return { count: buf[1], overflow: buf.readUInt16LE(2), entries };
}
function decodeTopologyPage(buf, defaultExtended22) {
  if (!buf || buf.length < 6) return null;
  const status = buf[0];
  const generation = buf.readUInt16LE(1);
  const next = buf.readUInt16LE(3);
  const count = buf[5];
  if (status !== import_common2.ZnpCommandStatus.SUCCESS) return { status, generation, next, count: 0, entryLen: 0, entries: [] };
  const bodyBytes = buf.length - 6;
  if (count === 0) {
    return bodyBytes === 0 ? { status, generation, next, count: 0, entryLen: defaultExtended22 ? 22 : 18, entries: [] } : null;
  }
  const entryLen = bodyBytes === count * 22 ? 22 : bodyBytes === count * 18 ? 18 : 0;
  if (entryLen === 0) return null;
  const entries = [];
  for (let i = 0; i < count; i++) {
    const off = 6 + i * entryLen;
    const ageRaw = buf.readUInt16LE(off + 16);
    const entry = {
      nwk: hex16(buf.readUInt16LE(off)),
      ieee: import_zigbee_herdsman.ZSpec.Utils.eui64LEBufferToHex(buf.subarray(off + 2, off + 10)),
      last_hop: hex16(buf.readUInt16LE(off + 10)),
      rssi: buf.readInt8(off + 12),
      lqi: buf[off + 13],
      hops: buf[off + 14],
      hops_kind: HOPS_KINDS[buf[off + 15]] || "Unknown",
      age_s: ageRaw === 65535 ? null : ageRaw
    };
    if (entryLen === 22) {
      const costs = buf[off + 18];
      const flags = buf[off + 19];
      const nextHop = buf.readUInt16LE(off + 20);
      entry.in_cost = costs & 7;
      entry.out_cost = costs >> 4 & 7;
      entry.route_tier = ROUTE_TIERS[flags & 15] || "None";
      entry.link_fail_armed = (flags & 16) !== 0;
      entry.one_way_link_status = (flags & 32) !== 0;
      entry.route_record_required = (flags & 64) !== 0;
      entry.effective_next_hop = nextHop === 65535 ? null : hex16(nextHop);
    }
    entries.push(entry);
  }
  return { status, generation, next, count, entryLen, entries };
}
function summarizeTopology(entries, extended22) {
  const byRouteTier = {};
  let linkFailArmed = 0;
  let oneWayLinkStatus = 0;
  let routeRecordRequired = 0;
  let unroutable = 0;
  const summary = {
    total_devices: entries.length,
    direct: 0,
    multi_hop: 0,
    never_heard: 0,
    by_hops_kind: {}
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

// src/extension.ts
var NO_ACK_STATUSES = /* @__PURE__ */ new Set([import_common3.ZnpCommandStatus.MAC_NO_ACK, import_common3.ZnpCommandStatus.APS_NO_ACK, import_common3.ZnpCommandStatus.NWK_NO_ACK]);
function newAfStats() {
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
      status_counts: {}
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
      source_routed: null
    }
  };
}
var ZeroStackDiagnosticsExtension = class {
  active = false;
  inFlight = false;
  extConfirmActive = false;
  extIncomingActive = false;
  znp = null;
  txByTransId = /* @__PURE__ */ new Map();
  zigbee;
  mqtt;
  eventBus;
  settings;
  logger;
  wantCaps = CAPS_EXT_CONFIRM;
  capsRequested = false;
  droppingExtIncoming = false;
  lastSnapshotMs = 0;
  prevDiagStats = null;
  events = [];
  afStats = newAfStats();
  tapRxBuf = Buffer.alloc(0);
  pendingSrsps = [];
  ownRequestDepth = 0;
  boundOnZnpReceived = null;
  boundOnTransportData = null;
  origZnpRequest = null;
  abortController = new AbortController();
  constructor(zigbee, mqtt, _state, _publishEntityState, eventBus, _enableDisable, _restart, _addExt, settings, logger) {
    this.zigbee = zigbee;
    this.mqtt = mqtt;
    this.eventBus = eventBus;
    this.settings = settings;
    this.logger = logger;
  }
  get aborted() {
    return this.abortController.signal.aborted;
  }
  log(level, msg) {
    this.logger[level](msg, LOG_NS);
  }
  logIncoming(m) {
    if (m.flags !== null) {
      this.log(
        "debug",
        () => `zs:af_rx src=${m.src} ep=${m.src_endpoint} cluster=${m.cluster} mac_src=${m.mac_src} lqi=${m.lqi} rssi=${m.rssi} hops=${m.hops} radius=${m.radius} sr=${m.source_routed ? 1 : 0}`
      );
    }
  }
  pushEvent(evt) {
    if (this.events.length >= MAX_RING_EVENTS) this.events.shift();
    this.events.push({ ts: (/* @__PURE__ */ new Date()).toISOString(), ...evt });
  }
  rememberTx(transId, meta) {
    if (typeof transId !== "number") return;
    if (this.txByTransId.size >= MAX_CORRELATION_MAP) {
      const oldest = this.txByTransId.keys().next().value;
      if (oldest !== void 0) this.txByTransId.delete(oldest);
    }
    this.txByTransId.set(transId, meta);
  }
  resolveZnp() {
    const znp = this.zigbee.zhController?.adapter?.znp;
    if (!znp || !("transport" in znp) || !znp.transport || typeof znp.requestWithReply !== "function") {
      return null;
    }
    return znp;
  }
  sendOwnRequestWithReply(znp, subsystem, command, payload, timeoutMs) {
    this.ownRequestDepth++;
    try {
      return znp.requestWithReply(subsystem, command, payload, void 0, timeoutMs);
    } finally {
      this.ownRequestDepth--;
    }
  }
  async raceWithDeadline(promise, timeoutMs, label, allowAborted = false) {
    promise.catch(() => {
    });
    const stopSignal = this.abortController.signal;
    if (!allowAborted && stopSignal.aborted) {
      throw new Error("Extension stopped");
    }
    const timerAc = new AbortController();
    const signal = allowAborted ? timerAc.signal : AbortSignal.any([stopSignal, timerAc.signal]);
    const deadline = import_promises.default.setTimeout(timeoutMs, void 0, { signal }).then(
      () => {
        throw new Error(`${label} queue timeout`);
      },
      () => {
        throw new Error("Extension stopped");
      }
    );
    deadline.catch(() => {
    });
    try {
      return await Promise.race([promise, deadline]);
    } finally {
      timerAc.abort();
    }
  }
  async sleep(ms) {
    if (this.abortController.signal.aborted) throw new Error("Extension stopped");
    try {
      await import_promises.default.setTimeout(ms, void 0, { signal: this.abortController.signal });
    } catch (err) {
      if (this.abortController.signal.aborted) throw new Error("Extension stopped");
      throw err;
    }
  }
  attachTransportTap(znp) {
    if (this.boundOnTransportData) return;
    this.tapRxBuf = Buffer.alloc(0);
    this.boundOnTransportData = (chunk) => this.onTransportTap(chunk);
    znp.transport.on("data", this.boundOnTransportData);
  }
  detachTransportTap() {
    if (this.znp && this.boundOnTransportData) {
      this.znp.transport.off("data", this.boundOnTransportData);
    }
    this.boundOnTransportData = null;
    this.tapRxBuf = Buffer.alloc(0);
    this.pendingSrsps.length = 0;
  }
  async negotiateExtCaps() {
    this.capsRequested = true;
    const raw = await this.sendSysSreq("zsCaps", SYS_ZS_CAPS, { data: Buffer.from([1, this.wantCaps, 1]) });
    const caps = decodeSysZsCaps(raw);
    const ok = Boolean(caps && caps.status === import_common3.ZnpCommandStatus.SUCCESS);
    this.extConfirmActive = ok && caps !== null && (caps.have & CAPS_EXT_CONFIRM) !== 0;
    this.extIncomingActive = ok && caps !== null && (caps.have & CAPS_EXT_INCOMING) !== 0;
    return caps;
  }
  async start() {
    if (!this.zigbee.zhController) {
      this.log(
        "warning",
        "Zigbee2MQTT 2.14.3+ (zigbee-herdsman 11.2.0+) is required (zigbee.zhController unavailable); extension inactive (no-op)."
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
        this.sendOwnRequestWithReply(znp, import_constants4.Subsystem.SYS, "ping", {}, SREQ_TIMEOUT_MS),
        SREQ_TIMEOUT_MS + QUEUE_TIMEOUT_EXTRA_MS,
        "SYS_PING"
      );
      if (this.aborted) return;
      const pingCaps = typeof pingRes.payload.capabilities === "number" ? pingRes.payload.capabilities : 0;
      if ((pingCaps & MT_CAP_ZS) === 0) {
        this.log("info", "Coordinator does not advertise MT_CAP_ZS (0x2000); extension inactive (no-op).");
        this.detachTransportTap();
        this.znp = null;
        return;
      }
      const probe = decodeSysZsCaps(await this.sendSysSreq("zsCaps", SYS_ZS_CAPS, { data: Buffer.alloc(0) }));
      if (this.aborted) return;
      if (probe && (probe.have & CAPS_COBS_MUX) !== 0) {
        this.log("info", "CAPS_COBS_MUX is already active (zs-herdsman); extension inactive (no-op).");
        this.detachTransportTap();
        this.znp = null;
        return;
      }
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
    this.boundOnZnpReceived = (obj) => this.onZnpReceived(obj);
    znp.on("received", this.boundOnZnpReceived);
    if (typeof znp.request === "function" && !znp.request.zsDiagWrapped) {
      const orig = znp.request.bind(znp);
      const wrapped = (subsystem, command, payload, waiterID, timeout, expectedStatuses) => {
        const dst = payload?.dstaddr;
        const cluster = payload?.clusterid;
        const formattedDst = typeof dst === "number" ? hex16(dst) : typeof dst === "string" ? dst : void 0;
        const formattedCluster = typeof cluster === "number" ? hex16(cluster) : typeof cluster === "string" ? cluster : void 0;
        const isOwn = this.ownRequestDepth > 0;
        if (command === "dataRequest" || command === "dataRequestSrcRtg" || command === "dataRequestExt") {
          const tid = payload?.transid;
          this.rememberTx(typeof tid === "number" ? tid : void 0, {
            dst: formattedDst,
            cluster: formattedCluster
          });
        } else if (command === "extRouteDisc") {
          const routeDst = payload?.dstAddr;
          this.pushEvent({
            type: "extRouteDisc",
            dst: typeof routeDst === "number" ? hex16(routeDst) : routeDst,
            options: payload?.options,
            radius: payload?.radius
          });
        }
        const promise = orig(subsystem, command, payload, waiterID, timeout, expectedStatuses);
        if (!isOwn) {
          promise?.catch?.((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            this.pushEvent({
              type: "sreq_error",
              subsystem,
              command,
              dst: formattedDst,
              cluster: formattedCluster,
              error: msg.slice(0, 160)
            });
          });
        }
        return promise;
      };
      wrapped.zsDiagWrapped = true;
      this.origZnpRequest = znp.request;
      znp.request = wrapped;
    }
    this.eventBus.onMQTTMessage(
      this,
      (data) => this.onMQTTMessage(data).catch((err) => {
        this.log("error", `Diagnostics error: ${err instanceof Error ? err.message : String(err)}`);
      })
    );
    this.log(
      "info",
      `Started (ext_confirm=${this.extConfirmActive}, ext_incoming=${this.extIncomingActive}). Trigger snapshot via MQTT topic "${REQUEST_TOPIC}".`
    );
  }
  async stop() {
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
        await this.sendSysSreq("zsCaps", SYS_ZS_CAPS, { data: Buffer.from([1, 0, 1]) }, 500, true);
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
  recordIncoming(m) {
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
  onTransportTap(chunk) {
    if (!this.boundOnTransportData) return;
    this.tapRxBuf = this.tapRxBuf.length > 0 ? Buffer.concat([this.tapRxBuf, chunk]) : Buffer.from(chunk);
    const { frames, remaining } = parseUnpiFrames(this.tapRxBuf);
    this.tapRxBuf = remaining;
    for (const f of frames) {
      if (f.type === import_constants4.Type.SRSP && f.subsystem === import_constants4.Subsystem.SYS) {
        const entry = this.pendingSrsps.find((pending) => pending.cmd1 === f.commandID && pending.captured === null);
        if (entry) entry.captured = f.data;
        continue;
      }
      if (!this.active || this.aborted || f.type !== import_constants4.Type.AREQ || f.subsystem !== import_constants4.Subsystem.AF) continue;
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
          () => `zs:af_confirm dst=${c.dst} ep=${c.endpoint} cluster=${cluster} tid=${c.trans_id} status=${c.status_name} mac_retries=${c.mac_retries} aps_retries=${c.aps_retries} ack_rssi=${c.ack_rssi} ack_lqi=${c.ack_lqi}`
        );
        if (c.status !== import_common3.ZnpCommandStatus.SUCCESS || c.mac_retries > 0 || c.aps_retries > 0) {
          this.pushEvent({ type: "extDataConfirm", cluster: corr?.cluster, ...c });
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
        this.negotiateExtCaps().catch((err) => {
          this.log("warning", `Failed to clear CAPS_EXT_INCOMING after 0x44 0x84: ${err instanceof Error ? err.message : String(err)}`);
        }).finally(() => {
          this.droppingExtIncoming = false;
        });
      }
    }
  }
  onZnpReceived(obj) {
    const name = obj?.command?.name;
    const p = obj?.payload;
    if (!name || !p) return;
    if (name === "dataConfirm") {
      if (this.extConfirmActive) {
        return;
      }
      const tid = p.transid;
      const tx = typeof tid === "number" ? this.txByTransId.get(tid) : void 0;
      if (typeof tid === "number") this.txByTransId.delete(tid);
      if (typeof p.status === "number" && p.status !== import_common3.ZnpCommandStatus.SUCCESS) {
        this.pushEvent({
          type: "dataConfirm",
          status: p.status,
          status_name: statusName(p.status),
          endpoint: p.endpoint,
          trans_id: tid,
          dst: tx?.dst,
          cluster: tx?.cluster
        });
      }
    } else if (name === "resetInd") {
      this.extConfirmActive = false;
      this.extIncomingActive = false;
      this.capsRequested = false;
      this.prevDiagStats = null;
      this.pushEvent({ type: "resetInd", reason: p.reason });
      if (this.active && !this.aborted) {
        this.negotiateExtCaps().catch(
          (err) => this.log("warning", `Failed to re-enable extended AF caps after reset: ${err instanceof Error ? err.message : String(err)}`)
        );
      }
    }
  }
  async sendSysSreq(command, cmd1, payload, timeoutMs = SREQ_TIMEOUT_MS, allowAborted = false) {
    if (this.aborted && !allowAborted) throw new Error("Extension stopped");
    const znp = this.znp;
    if (!znp?.transport?.isOpen) throw new Error("ZNP transport is not open");
    const entry = { cmd1, captured: null };
    this.pendingSrsps.push(entry);
    try {
      const reqPromise = this.sendOwnRequestWithReply(znp, import_constants4.Subsystem.SYS, command, payload, timeoutMs);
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
  async trySreq(command, cmd1, payload, label, errors, decodeFn) {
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
  isMatchingRequestTopic(topic) {
    const baseTopic = this.settings.get().mqtt.base_topic;
    return topic === `${baseTopic}/${REQUEST_TOPIC}` || topic === REQUEST_TOPIC;
  }
  makeEnvelope(data, status, error, transaction) {
    const env = { data, status };
    if (error !== void 0) env.error = error;
    if (transaction !== void 0) env.transaction = transaction;
    return env;
  }
  async onMQTTMessage(data) {
    if (!this.active || this.aborted || typeof data?.topic !== "string") return;
    if (!this.isMatchingRequestTopic(data.topic)) return;
    let opts = {};
    if (typeof data.message === "string" && data.message.trim()) {
      let parsed;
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
      opts = parsed;
    }
    const transaction = opts.transaction;
    const now = Date.now();
    if (this.inFlight) {
      await this.publishResponse(this.makeEnvelope({}, "error", "Snapshot already in progress", transaction));
      return;
    }
    if (now - this.lastSnapshotMs < MIN_SNAPSHOT_INTERVAL_MS) {
      const retryAfterMs = MIN_SNAPSHOT_INTERVAL_MS - (now - this.lastSnapshotMs);
      await this.publishResponse(this.makeEnvelope({ retry_after_ms: retryAfterMs }, "error", "Rate limited", transaction));
      return;
    }
    this.inFlight = true;
    this.lastSnapshotMs = now;
    try {
      const snapshot = await this.collectSnapshot({
        includeTopologyEntries: Boolean(opts.include_topology_entries),
        resetHwm: opts.reset_hwm === true
      });
      if (this.active && !this.aborted) {
        await this.publishResponse(this.makeEnvelope(snapshot, "ok", void 0, transaction));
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
  async publishResponse(payload) {
    if (this.active && !this.aborted) {
      await this.mqtt.publish(RESPONSE_TOPIC, JSON.stringify(payload), {});
    }
  }
  async collectCoordinatorInfo(errors) {
    const info = {
      ieee: null,
      pan_id: null,
      ext_pan_id: null,
      channel: null,
      version: null,
      model_name: null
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
  async collectTopology(extended22, includeEntries, errors) {
    const allEntries = [];
    let cursor = 0;
    let firstGeneration = null;
    let generationChanged = false;
    let entryBytes = extended22 ? 22 : 18;
    let pages = 0;
    for (let page = 0; page < MAX_TOPO_PAGES; page++) {
      const raw = await this.sendSysSreq("zsTopologyDump", SYS_ZS_TOPOLOGY_DUMP, { cursor });
      const decoded = decodeTopologyPage(raw, extended22);
      if (!decoded) {
        errors.push(`SYS_ZS_TOPOLOGY_DUMP(cursor=${cursor}): malformed frame (${raw.length} B)`);
        break;
      }
      if (decoded.status !== import_common3.ZnpCommandStatus.SUCCESS) {
        errors.push(`SYS_ZS_TOPOLOGY_DUMP(cursor=${cursor}): status=${statusName(decoded.status)}`);
        break;
      }
      if (firstGeneration === null) firstGeneration = decoded.generation;
      else if (decoded.generation !== firstGeneration) generationChanged = true;
      if (decoded.count > 0) entryBytes = decoded.entryLen;
      pages++;
      allEntries.push(...decoded.entries);
      if (decoded.next === 65535) {
        cursor = 65535;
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
      truncated: cursor !== 65535,
      summary: summarizeTopology(allEntries, entryBytes === 22),
      entries: includeEntries ? allEntries : void 0
    };
  }
  summarizeAfTelemetry() {
    const { tx, rx } = this.afStats;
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
        status_counts: { ...tx.status_counts }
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
        source_routed: rx.source_routed
      }
    };
  }
  async collectSnapshot({ includeTopologyEntries = false, resetHwm = false } = {}) {
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const errors = [];
    const coordinator = await this.collectCoordinatorInfo(errors);
    let pingCaps = 0;
    let isZeroStack = false;
    try {
      const znp = this.znp;
      if (!znp) throw new Error("ZNP is not available");
      const pingRes = await this.raceWithDeadline(
        this.sendOwnRequestWithReply(znp, import_constants4.Subsystem.SYS, "ping", {}, SREQ_TIMEOUT_MS),
        SREQ_TIMEOUT_MS + QUEUE_TIMEOUT_EXTRA_MS,
        "SYS_PING"
      );
      pingCaps = typeof pingRes.payload.capabilities === "number" ? pingRes.payload.capabilities : 0;
      isZeroStack = (pingCaps & MT_CAP_ZS) !== 0;
      await this.sleep(INTER_CMD_DELAY_MS);
    } catch (err) {
      if (this.aborted) throw err;
      errors.push(`SYS_PING: ${err instanceof Error ? err.message : String(err)}`);
    }
    let caps = null;
    let diagStats = null;
    let diagStatsDelta = null;
    let dupStats = null;
    let topology = null;
    if (isZeroStack) {
      coordinator.model_name = await this.trySreq("zsModelName", SYS_MODEL_NAME, {}, "SYS_MODEL_NAME", null, (b) => {
        if (b.length === 0) return null;
        const nul = b.indexOf(0);
        return (nul >= 0 ? b.subarray(0, nul) : b).toString("utf8").trim() || null;
      });
      caps = await this.trySreq("zsCaps", SYS_ZS_CAPS, { data: Buffer.alloc(0) }, "SYS_ZS_CAPS", errors, decodeSysZsCaps);
      if (caps?.supports_passive_telemetry) {
        diagStats = await this.trySreq(
          "zsDiagStats",
          SYS_ZS_DIAG_STATS,
          { flags: resetHwm ? 1 : 0 },
          "SYS_ZS_DIAG_STATS",
          errors,
          decodeDiagStats
        );
        if (diagStats !== null) {
          if (this.prevDiagStats !== null) {
            diagStatsDelta = computeDiagStatsDelta(this.prevDiagStats.stats, diagStats, startedAtMs - this.prevDiagStats.timestampMs);
          }
          this.prevDiagStats = { stats: diagStats, timestampMs: startedAtMs };
        }
      }
      if (caps?.supports_dup_stats) {
        dupStats = await this.trySreq("zsDupStats", SYS_ZS_DUP_STATS, { flags: 1 }, "SYS_ZS_DUP_STATS", errors, decodeDupStats);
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
      errors
    };
  }
};

// src/index.ts
module.exports = ZeroStackDiagnosticsExtension;
