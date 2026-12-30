import type { CloudflareConfig } from 'cf/config';

/** The site is a static page: the Vite build output is served as-is from Cloudflare. */
export default {
  worker: {
    name: 'flavorfight',
    compatibilityDate: '2026-12-17',
    // Add `domains: ['jellyvsjam.com', 'www.jellyvsjam.com']` here once the domain is on the Cloudflare account.
    workersDev: true,
    observability: {
      enabled: true,
    },
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
} satisfies CloudflareConfig;
