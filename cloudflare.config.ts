import { bindings, defineConfig } from "cf/config"

export default defineConfig(({ isPreview }) => ({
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
			// Pull request previews get a database of their own, so trying one can't change real ledgers
			DB: isPreview
				? bindings.d1({
						name: "slopsplit-preview",
						id: "bb7dffd5-f681-42b0-b876-4cdd35cfb4f5",
					})
				: bindings.d1({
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
}))
