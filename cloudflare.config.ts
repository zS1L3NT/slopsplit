import { bindings, defineConfig } from "cf/config"

export default defineConfig({
	worker: {
		name: "slopsplit",
		compatibilityDate: "2026-12-01",
		entrypoint: "worker/index.ts",
		observability: { enabled: true },
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*", "/.well-known/*"],
		},
		env: {
			DB: bindings.d1({
				name: "slopsplit",
				id: "f2ff7271-416c-44ef-8eda-4b36d3dadba4",
			}),
			LOGIN_LIMITER: bindings.rateLimit({
				namespace: "1001",
				simple: { limit: 10, period: 60 },
			}),
			VERSION: bindings.versionMetadata(),
		},
	},
})
