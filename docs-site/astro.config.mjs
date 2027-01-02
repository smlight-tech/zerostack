import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLinksValidator from 'starlight-links-validator';

export default defineConfig({
  site: 'https://zerostack.smlight.tech',
  cacheDir: './.cache/astro',
  integrations: [
    starlight({
      title: 'ZeroStack',
      description:
        'Engineering documentation for SMLIGHT ZeroStack: deterministic O(1) Zigbee 3.0 / PRO R23 coordinator and router firmware, hardware-verified benchmarks, and RF diagnostics.',
      logo: {
        dark: './src/assets/smlight-logo-darkbg.png',
        light: './src/assets/smlight-logo-lightbg.png',
        alt: 'SMLIGHT',
      },
      favicon: '/favicon.svg',
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/smlight-tech/zerostack',
        },
      ],
      pagefind: true,
      customCss: ['./src/styles/zerostack.css'],
      components: {
        ThemeProvider: './src/components/ThemeProvider.astro',
      },
      sidebar: [
        { label: 'Getting Started', items: [{ autogenerate: { directory: 'getting-started' } }] },
        {
          label: 'Benchmarks & Whitepaper',
          items: [
            'benchmarks/overview',
            {
              label: 'Engineering Whitepaper',
              items: [{ autogenerate: { directory: 'benchmarks/whitepaper' } }],
            },
          ],
        },
        {
          label: 'Diagnostics & AI Tooling',
          items: [
            'diagnostics/log-analyzer',
            'diagnostics/mcp-and-llms',
            'diagnostics/reporting-issues',
            'diagnostics/zigbee-sniffer',
            'diagnostics/z2m-diagnostics-extension',
            {
              label: 'Diagnostic guides',
              collapsed: true,
              items: [
                'diagnostics/z2m-srsp-af-datarequest-6000ms-timeout',
                'diagnostics/znp-0x10-mem-error-0x11-buffer-full-0xc7-nwk-table-full',
                'diagnostics/mac-no-ack-0xe9-sleepy-aqara-tuya-child-drops',
                'diagnostics/mac-channel-access-failure-0xe1-cca-csma-stuck',
                'diagnostics/z2m-zha-adapter-connect-sys-ping-timeout-warm-reset',
                'diagnostics/ti-f2-cc1352p7-cc2652-rf-core-swi-and-pending-table-errata',
              ],
            },
          ],
        },
        { label: 'Supported Hardware', items: [{ autogenerate: { directory: 'hardware' } }] },
      ],
      plugins: [
        starlightLinksValidator({
          errorOnRelativeLinks: true,
          exclude: ['/analyzer/', '/analyzer/?*'],
        }),
      ],
    }),
  ],
});
