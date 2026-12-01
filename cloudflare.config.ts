import type { CloudflareConfig } from "cf/config"

export default {
  worker: {
    name: "mappd",
    entrypoint: "./worker/index.ts",
    compatibilityDate: "2026-11-23",
    observability: { enabled: true },
    workersDev: false,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"]
    }
  }
} satisfies CloudflareConfig
