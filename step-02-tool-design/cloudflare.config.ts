import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		// The day this step was created, in UTC. Cloudflare rejects a future date.
		compatibilityDate: "2026-12-29",
		entrypoint,
		env: {
			// The learn-mcp-step-02-notes namespace. The ID isn't a secret. Local runs
			// and tests use local storage, so they never touch the real notes.
			NOTES: bindings.kv({ id: "ad14ab97ce3841c69030443f0f84d032" }),
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
});
