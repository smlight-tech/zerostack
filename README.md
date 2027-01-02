<p align="center">
  <a href="https://zerostack.smlight.tech">
    <img src="docs-site/public/assets/zerostack-hero-banner.svg" alt="SMLIGHT ZeroStack — Deterministic Zigbee 3.0 Firmware & RF Diagnostics" width="800">
  </a>
</p>

# SMLIGHT ZeroStack

Deterministic Zigbee 3.0 / PRO R23 Coordinator, Standalone Router, and OpenThread RCP firmware built for **SMLIGHT** TI and Silicon Labs hardware. It is a drop-in replacement for stock TI Z-Stack and Silicon Labs EmberZNet in Zigbee2MQTT and Home Assistant ZHA with backup-restore migration and zero re-pairing.

**Full documentation, benchmarks, supported hardware, and diagnostics live at [zerostack.smlight.tech](https://zerostack.smlight.tech).**

## Quick Links

| Resource | Link |
| :--- | :--- |
| **Documentation** | [zerostack.smlight.tech](https://zerostack.smlight.tech) ([Flashing](https://zerostack.smlight.tech/getting-started/flashing/) · [Host setup](https://zerostack.smlight.tech/getting-started/host-setup/) · [Supported devices](https://zerostack.smlight.tech/hardware/supported-devices/) · [Release notes](https://zerostack.smlight.tech/getting-started/release-notes/)) |
| **Web Flasher** | [smlight.tech/software/zerostack](https://smlight.tech/software/zerostack) (or update directly via SLZB-OS) |
| **Benchmarks & Whitepaper** | [zerostack.smlight.tech/benchmarks/overview/](https://zerostack.smlight.tech/benchmarks/overview/) ([`WHITEPAPER.md`](WHITEPAPER.md)) |
| **Interactive Log Analyzer** | [zerostack.smlight.tech/analyzer/](https://zerostack.smlight.tech/analyzer/) (100% client-side Z2M/ZHA/OTBR log scrubbing & triage) |
| **Zigbee Sniffer (SLZB-OS)** | [zerostack.smlight.tech/diagnostics/zigbee-sniffer/](https://zerostack.smlight.tech/diagnostics/zigbee-sniffer/) (on-device EFR32 802.15.4 / Wireshark ZEP v2 sniffer app) |
| **Z2M Diagnostics Extension** | [zerostack.smlight.tech/diagnostics/z2m-diagnostics-extension/](https://zerostack.smlight.tech/diagnostics/z2m-diagnostics-extension/) ([`tools/z2m-diagnostics/`](tools/z2m-diagnostics/) — on-demand RF & topology snapshots via MQTT) |
| **Report an Issue** | [GitHub Bug Report](https://github.com/smlight-tech/zerostack/issues/new?template=bug_report.yml) · [Reporting guide](https://zerostack.smlight.tech/diagnostics/reporting-issues/) |
| **AI & MCP Tooling** | [MCP & `llms.txt` guide](https://zerostack.smlight.tech/diagnostics/mcp-and-llms/) ([`llms.txt`](llms.txt) · [`llms-full.txt`](llms-full.txt)) |

## Reporting Issues

1. **Capture a debug log:** Enable debug logging in Zigbee2MQTT or Home Assistant ZHA, reproduce the issue once, and save the log.
2. **Analyze & scrub locally:** Drop the log into the **[Interactive Log Analyzer](https://zerostack.smlight.tech/analyzer/?mode=bug-report)** (or run `node .github/scripts/z2m-log-analyzer.mjs <log> --bug-report --require-context`) to redact network/link keys and IEEE addresses.
3. **Open a pre-filled issue:** Submit via the **[GitHub Bug Report form](https://github.com/smlight-tech/zerostack/issues/new?template=bug_report.yml)**. Never paste raw `coordinator_backup.json`, `configuration.yaml`, or unscrubbed logs.

## Licensing

Copyright (c) 2026 SMLIGHT ([https://smlight.tech](https://smlight.tech)).

- **Documentation, guides & analyzer assets ([`LICENSE`](LICENSE) / [`NOTICE`](NOTICE)):** Apache License 2.0 (`Apache-2.0`).
- **Compiled ZeroStack firmware binaries ([`FIRMWARE_LICENSE.md`](FIRMWARE_LICENSE.md)):** Proprietary SMLIGHT software licensed exclusively for genuine supported SMLIGHT hardware.
