# ZeroStack Zigbee2MQTT External Diagnostics Extension

On-demand **Zigbee2MQTT 2.14.3+ (`zigbee-herdsman` 11.2.0+)** external extension for **stock `zstack` (`zigbee-herdsman` / LegacyMt)** users running ZeroStack coordinator firmware. It collects ZeroStack diagnostic counters, topology snapshots, and per-frame TX/RX RF telemetry for field-report triage.

> **Using `zs-herdsman` (COBS-Mux)?** You do not need this extension — `zs-herdsman` negotiates COBS-Mux and extracts ZeroStack telemetry natively. If `CAPS_COBS_MUX` (`0x01`) is already active at startup, this extension logs a message and disables itself cleanly.

## Firmware Tier Compatibility

The extension automatically adapts to the coordinator's advertised `SYS_ZS_CAPS` feature bits:

| Capability / Field | ZeroStack `v1.0.6` (`v1.0.x`) | ZeroStack `v1.1.0-dev0.3+` / `v1.1.0+` |
| --- | --- | --- |
| `SYS_ZS_CAPS` features bitmask | `0x0000001f` (no bit 14 / `0x4000`) | `0x0000403f` (R22) / `0x0000787f`+ (R23) |
| 0-byte `SYS_ZS_CAPS []` probe | `capabilities.status: 2` (`INVALID_PARAM`)* | `capabilities.status: 0` (`SUCCESS`) |
| Negotiated `caps` bitmask | `0x02` (`CAPS_EXT_CONFIRM` only) | `0x06` (`CAPS_EXT_CONFIRM \| CAPS_EXT_INCOMING`) |
| `af_telemetry.tx` (10 B `0x44 0x80`) | Full TX confirm metrics | Full TX confirm metrics |
| `af_telemetry.rx` (`0x44 0x81` / `0x82`) | `frames`, `direct`, `relayed`, `lqi_min`, `lqi_avg`, `radius_min` (`rssi_min`, `rssi_avg`, `hops_max`, `source_routed` are `null`) | Full RX metrics including `rssi_min`, `rssi_avg`, `hops_max`, `source_routed` |
| `diag_stats` / `diag_stats_delta` (`0x21 0x79`) | `null` (not sent) | 72-byte `version = 1` payload + `drops` + wrap-safe deltas |
| `dup_stats` (`0x21 0x74`) | `null` (not sent) | Peek-only (`[0x01]`) duplicate table |
| `topology` (`0x21 0x72`) | 18-byte entries (`entry_bytes: 18`) | 22-byte extended entries (`entry_bytes: 22`) |

\* **`capabilities.status: 2` is expected on `v1.0.6`:** `v1.0.6` does not implement a read-only 0-byte `SYS_ZS_CAPS` query mode, so it returns `Z_INVALID_PARAMETER` (`2`) together with the valid 11-byte capability payload (`have`, `rx_budget`, `nodes_cap`, `features`) without modifying session state.

## Features

- **Per-frame AF telemetry in LegacyMt (capability-gated):**
  - **ZeroStack `v1.0.6` (`v1.0.x`, without `CAPS_FEATURE_PASSIVE_TELEMETRY`, bit 14 / `0x00004000`):** Negotiates `CAPS_EXT_CONFIRM` (`0x02`) only (`[0x01, 0x02, 0x01]`), keeping incoming frames on standard `0x44 0x81` (`17 + len + 3` B) because `v1.0.x` switched `CAPS_EXT_INCOMING` to `0x44 0x84` (`AF_INCOMING_MSG_ZS`), which stock `zigbee-herdsman` does not recognize. Fields requiring the 3-byte RX trailer (`rssi_min`, `rssi_avg`, `hops_max`, `source_routed`) report `null` (unknown) rather than `0`.
  - **ZeroStack `v1.1.0-dev0.3+` / `v1.1.0+` (with `CAPS_FEATURE_PASSIVE_TELEMETRY`, `0x00004000`):** Negotiates `CAPS_EXT_CONFIRM | CAPS_EXT_INCOMING` (`0x06`, `[0x01, 0x06, 0x01]`) at startup and automatically after `SYS_RESET_IND`. Earlier unreleased internal `v1.1.0-dev0` / `dev0.1` tags are unsupported. `AF_DATA_CONFIRM` (`0x44 0x80`) carries the 10-byte extended trailer (`dst`, `req_seq`, `mac_retries`, `ack_rssi`, `ack_lqi`, `aps_retries`), and `AF_INCOMING_MSG` (`0x44 0x81`) / `AF_INCOMING_MSG_EXT` (`0x44 0x82`) append a 3-byte telemetry trailer (`[rssi: i8, hops: u8, flags: u8]`) after `[mac_src_addr, radius]`. Stock `zigbee-herdsman` ignores trailing bytes on `0x44 0x80`, `0x44 0x81`, and `0x44 0x82`, while the extension taps raw UNPI frames continuously to aggregate TX/RX stats.
  - **Runtime safety guard:** As defense-in-depth for pre-trailer dev builds, if an unexpected `AF_INCOMING_MSG_ZS` (`0x44 0x84`) frame is ever observed on the tap, the extension immediately drops `SYS_ZS_CAPS` back to `0x02` (`CAPS_EXT_CONFIRM` only) and logs a warning.
  - **Per-frame debug logs:** When extended AF telemetry frames arrive, the extension lazily formats and emits compact `zs:af_confirm` and `zs:af_rx` lines to Z2M's `debug` log under `ext:zerostack-diagnostics` (zero per-frame `info`/`warning` output, and zero string allocation when Z2M debug logging is disabled):
    - `zs:af_confirm dst=0x1234 ep=1 cluster=0x0006 tid=7 status=SUCCESS mac_retries=2 aps_retries=1 ack_rssi=-58 ack_lqi=195` (`cluster=null` if uncorrelated; `ack_rssi=null ack_lqi=null` when unknown; human-readable `status` name such as `SUCCESS` or `MAC_NO_ACK`).
    - `zs:af_rx src=0x1234 ep=2 cluster=0x0006 mac_src=0x1234 lqi=180 rssi=-55 hops=1 radius=30 sr=0` (`sr=1` when source-routed).
    - **Tier & frontend notes:** On ZeroStack `v1.0.6` (`v1.0.x`), only `zs:af_confirm` lines are emitted — `zs:af_rx` is never emitted because `CAPS_EXT_INCOMING` requires `v1.1.0+`. Debug lines appear in Z2M's log output when `log_level: debug`, and only reach the MQTT / Web UI log viewer if `advanced.log_debug_to_mqtt_frontend: true` is enabled in Z2M.
  - On `stop()`, restores `SYS_ZS_CAPS [0x01, 0x00, 0x01]` (best-effort, 500 ms timeout) so trailing bytes stop immediately when unloaded.
- **Native `zigbee-herdsman` SREQ transport:**
  - Registers `SYS_MODEL_NAME` (`0x21 0x2F`), `SYS_ZS_TOPOLOGY_DUMP` (`0x21 0x72`), `SYS_ZS_CAPS` (`0x21 0x73`), `SYS_ZS_DUP_STATS` (`0x21 0x74`), and `SYS_ZS_DIAG_STATS` (`0x21 0x79`) in `zigbee-herdsman`'s `Definition` and sends them via `znp.requestWithReply()` — zero `zh:zstack:znp` unknown-CommandID log spam.
- **Non-destructive on-demand snapshots:** Never writes NVRAM, clears counters, or modifies routes.
  - `SYS_PING` (`0x21 0x01`) verifies `MT_CAP_ZS = 0x2000` before sending any ZeroStack vendor SREQ.
  - `SYS_ZS_CAPS` (`0x21 0x73`) uses a 0-byte payload `[]` during probes/snapshots.
  - `SYS_ZS_DIAG_STATS` (`0x21 0x79`) uses `[0x00]` (non-destructive read) by default; pass `{"reset_hwm": true}` to send `[0x01]` and reset peak high-water marks only (monotonic counters and drop counters are never zeroed). Requires the strict 72-byte `version = 1` response layout (64-byte replies are rejected as malformed).
  - Each snapshot computes `diag_stats_delta` against the previous snapshot (16-bit wrap-safe counter diffs, cleared on `SYS_RESET_IND` and `stop()`), giving clean pre/post-burst deltas in two triggers.
  - `SYS_ZS_DUP_STATS` (`0x21 0x74`) uses `[0x01]` (peek-only).
  - `SYS_ZS_TOPOLOGY_DUMP` (`0x21 0x72`) is paged with 25 ms spacing (up to 64 pages / 704 devices), validates exact entry stride (`18 B` or `22 B`), detects mid-dump `generation_changed`, and sends zero over-the-air frames.
- **Safe on busy meshes:** Serialized through `znp.queue` with a deadline guard, 5 s rate limit, single-flight guard, clean `stop()` cancellation, and a 64-entry ring buffer.

## Drop-In Install (Zigbee2MQTT 2.14.3+)

1. Copy `external_extensions/zerostack_diagnostics.js` into your Zigbee2MQTT data directory:

   ```bash
   cp external_extensions/zerostack_diagnostics.js /path/to/zigbee2mqtt/data/external_extensions/
   ```

2. Restart Zigbee2MQTT (or load it via the Z2M Frontend → **Settings → External extensions**).
3. Confirm startup in Zigbee2MQTT logs:

   ```text
   Started (ext_confirm=true, ext_incoming=true). Trigger snapshot via MQTT topic "bridge/request/zerostack/diagnostics".
   ```

## Development & Building

The extension is authored in modular TypeScript under `src/` and bundled by `npm run build` into the CommonJS artifact `dist/zerostack_diagnostics.js` (resolving `zigbee-herdsman` from Zigbee2MQTT's own `node_modules` at runtime). When updating the tracked drop-in bundle, copy `dist/zerostack_diagnostics.js` to `external_extensions/zerostack_diagnostics.js`:

```bash
npm install
npm run check
npm run typecheck
npm run build
npm test
```

## Triggering a Snapshot via MQTT

Publish an empty payload (summary only), `{"include_topology_entries": true}`, or `{"reset_hwm": true}` (optionally with `"transaction": "..."`) to `<base_topic>/bridge/request/zerostack/diagnostics`:

```bash
# Baseline snapshot (resets peak HWMs for a burst capture, leaves monotonic counters intact)
mosquitto_pub -t 'zigbee2mqtt/bridge/request/zerostack/diagnostics' -m '{"reset_hwm": true}'

# Post-burst snapshot (diag_stats_delta reports exact wrap-safe diffs since the baseline)
mosquitto_pub -t 'zigbee2mqtt/bridge/request/zerostack/diagnostics' -m '{}'
```

Subscribe to the response topic:

```bash
mosquitto_sub -t 'zigbee2mqtt/bridge/response/zerostack/diagnostics' -C 1 | jq .
```

## Example Output

Responses use Zigbee2MQTT's standard `{data, status, error?, transaction?}` bridge envelope: partial collection failures (e.g., an individual probe timing out) still return `status: "ok"` with details in `data.errors[]`, while total request failures (invalid payload, busy, rate-limited) return `status: "error"` with `data: {}` (or `{retry_after_ms}` when rate-limited).

```json
{
  "data": {
    "schema_version": 1,
    "timestamp": "2026-12-30T10:00:00.000Z",
    "is_zerostack": true,
    "ping_capabilities": "0x2459",
    "coordinator": {
      "ieee": "0x00124b0012345678",
      "pan_id": "0x1a62",
      "ext_pan_id": "0xdddddddddddddddd",
      "channel": 25,
      "version": {
        "type": "zStack3x0",
        "meta": {"transportrev": 2, "product": 1, "majorrel": 1, "minorrel": 1, "maintrel": 0, "revision": 20261230}
      },
      "model_name": "SMLIGHT SLZB-06P7"
    },
    "capabilities": {
      "status": 0,
      "rx_budget": 766,
      "nodes_cap": 300,
      "features_hex": "0x0000407f",
      "supports_topology": true,
      "supports_dup_stats": true,
      "supports_passive_telemetry": true
    },
    "af_telemetry": {
      "ext_confirm_active": true,
      "ext_incoming_active": true,
      "tx": {
        "confirms": 48,
        "mac_retries": 3,
        "aps_retries": 1,
        "no_ack": 1,
        "ack_rssi_min": -74,
        "ack_rssi_avg": -58,
        "ack_lqi_avg": 196,
        "status_counts": {"SUCCESS": 47, "MAC_NO_ACK": 1}
      },
      "rx": {
        "frames": 112,
        "direct": 44,
        "relayed": 68,
        "lqi_min": 92,
        "lqi_avg": 178,
        "radius_min": 27,
        "rssi_min": -78,
        "rssi_avg": -61,
        "hops_max": 3,
        "source_routed": 54
      }
    },
    "diag_stats": {"version": 1, "uptime_s": 4321, "mac": {"tx_retries": 12, "cca_failures": 1, "no_ack": 2, "rx_crc_fail": 0, "noise_floor_dbm": -94, "diag_flags": 7}, "drops": {"rx_ring_drops": 0, "rx_pool_drops": 0, "outbox_drops": 0, "mt_drops": 0}},
    "diag_stats_delta": null,
    "dup_stats": {"count": 0, "overflow": 0, "entries": []},
    "topology": {
      "entry_bytes": 22,
      "generation": 19,
      "generation_changed": false,
      "pages": 8,
      "truncated": false,
      "summary": {"total_devices": 84, "direct": 31, "multi_hop": 53, "never_heard": 0}
    },
    "recent_events": [],
    "errors": []
  },
  "status": "ok"
}
```
