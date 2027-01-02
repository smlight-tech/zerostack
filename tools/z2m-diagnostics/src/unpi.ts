// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 SMLIGHT

import {ZnpCommandStatus} from "zigbee-herdsman/dist/adapter/z-stack/constants/common.js";
import {DataStart, MinMessageLength, PositionDataLength, SOF} from "zigbee-herdsman/dist/adapter/z-stack/unpi/constants.js";
import {Frame as UnpiFrame} from "zigbee-herdsman/dist/adapter/z-stack/unpi/frame.js";

export const hex16 = (n: number): string => `0x${(n & 0xffff).toString(16).padStart(4, "0")}`;

export const statusName = (code: number): string => ZnpCommandStatus[code] || `0x${(code & 0xff).toString(16).padStart(2, "0")}`;

export function parseUnpiFrames(buf: Buffer): {frames: UnpiFrame[]; remaining: Buffer} {
    const frames: UnpiFrame[] = [];
    let offset = 0;
    while (offset < buf.length) {
        const sof = buf.indexOf(SOF, offset);
        if (sof < 0) return {frames, remaining: Buffer.alloc(0)};
        if (sof + MinMessageLength > buf.length) return {frames, remaining: buf.subarray(sof)};
        const dataLength = buf[sof + PositionDataLength];
        const fcsPosition = DataStart + dataLength;
        const frameLength = fcsPosition + 1;
        if (sof + frameLength > buf.length) return {frames, remaining: buf.subarray(sof)};
        try {
            const parsed = UnpiFrame.fromBuffer(dataLength, fcsPosition, buf.subarray(sof, sof + frameLength));
            frames.push(new UnpiFrame(parsed.type, parsed.subsystem, parsed.commandID, Buffer.from(parsed.data), parsed.length, parsed.fcs));
            offset = sof + frameLength;
        } catch {
            offset = sof + 1;
        }
    }
    return {frames, remaining: Buffer.alloc(0)};
}
