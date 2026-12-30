import type { CloudflareConfig } from 'cf/config';

/** The site is a static page: the Vite build output is served as-is from Cloudflare. */
export default {
  worker: {
    name: 'flavorfight',
    compatibilityDate: '2026-12-17',
    domains: ['jellyvsjam.com', 'www.jellyvsjam.com'],
    observability: {
      enabled: true,
    },
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
} satisfies CloudflareConfig;
