// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 SMLIGHT

import {Subsystem, Type} from "zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js";
import DefinitionMod from "zigbee-herdsman/dist/adapter/z-stack/znp/definition.js";
import ParameterTypeMod from "zigbee-herdsman/dist/adapter/z-stack/znp/parameterType.js";
import type {MtCmd} from "zigbee-herdsman/dist/adapter/z-stack/znp/tstype.js";

function unwrapDefault<T>(mod: T | {default: T}): T {
    return typeof mod === "object" && mod !== null && "default" in mod ? mod.default : mod;
}

const Definition = unwrapDefault(DefinitionMod);
const ParameterType = unwrapDefault(ParameterTypeMod);

// Verified ZeroStack MT SYS / AF command IDs.
export const SYS_MODEL_NAME = 0x2f;
export const SYS_ZS_TOPOLOGY_DUMP = 0x72;
export const SYS_ZS_CAPS = 0x73;
export const SYS_ZS_DUP_STATS = 0x74;
export const SYS_ZS_DIAG_STATS = 0x79;
export const AF_DATA_CONFIRM = 0x80;
export const AF_INCOMING_MSG = 0x81;
export const AF_INCOMING_MSG_EXT = 0x82;
export const AF_INCOMING_MSG_ZS = 0x84;

export const MT_CAP_ZS = 0x2000;
export const CAPS_COBS_MUX = 1 << 0;
export const CAPS_EXT_CONFIRM = 1 << 1;
export const CAPS_EXT_INCOMING = 1 << 2;
export const CAPS_TOPOLOGY = 1 << 3;
export const CAPS_DUP_STATS = 1 << 5;
export const CAPS_FEATURE_PASSIVE_TELEMETRY = 1 << 14;

export const ROUTE_TIERS: readonly string[] = Object.freeze([
    "None",
    "DirectChild",
    "RtgTable",
    "StrongDirectSibling",
    "SourceRoute",
    "MarginalDirectSibling",
    "ProvisionalCache",
]);

export const HOPS_KINDS: Readonly<Record<number, string>> = Object.freeze({
    0: "SourceRoute",
    1: "Direct",
    2: "Radius",
    255: "Unknown",
});

export const MAX_RING_EVENTS = 64;
export const MAX_CORRELATION_MAP = 64;
export const MAX_TOPO_PAGES = 64;
export const SREQ_TIMEOUT_MS = 2500;
export const QUEUE_TIMEOUT_EXTRA_MS = 1000;
export const INTER_CMD_DELAY_MS = 15;
export const TOPO_PAGE_DELAY_MS = 25;
export const MIN_SNAPSHOT_INTERVAL_MS = 5000;

export const REQUEST_TOPIC = "bridge/request/zerostack/diagnostics";
export const RESPONSE_TOPIC = "bridge/response/zerostack/diagnostics";
export const LOG_NS = "ext:zerostack-diagnostics";

const ZEROSTACK_SYS_COMMANDS: readonly MtCmd[] = [
    {
        name: "zsModelName",
        ID: SYS_MODEL_NAME,
        type: Type.SREQ,
        request: [],
        response: [],
    },
    {
        name: "zsTopologyDump",
        ID: SYS_ZS_TOPOLOGY_DUMP,
        type: Type.SREQ,
        request: [{name: "cursor", parameterType: ParameterType.UINT16}],
        response: [],
    },
    {
        name: "zsCaps",
        ID: SYS_ZS_CAPS,
        type: Type.SREQ,
        request: [{name: "data", parameterType: ParameterType.BUFFER}],
        response: [],
    },
    {
        name: "zsDupStats",
        ID: SYS_ZS_DUP_STATS,
        type: Type.SREQ,
        request: [{name: "flags", parameterType: ParameterType.UINT8}],
        response: [],
    },
    {
        name: "zsDiagStats",
        ID: SYS_ZS_DIAG_STATS,
        type: Type.SREQ,
        request: [{name: "flags", parameterType: ParameterType.UINT8}],
        response: [],
    },
];

export function registerZeroStackSysCommands(): void {
    const sysDefs = Definition[Subsystem.SYS];
    for (const cmd of ZEROSTACK_SYS_COMMANDS) {
        if (!sysDefs.some((existing) => existing.ID === cmd.ID)) {
            sysDefs.push(cmd);
        }
    }
}
