import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		// The day this step was created, in UTC. Cloudflare rejects a future date.
		compatibilityDate: "2026-12-30",
		entrypoint,
		env: {
			// The learn-mcp-step-03-notes namespace. The ID isn't a secret. Local runs
			// and tests use local storage, so they never touch the real notes.
			NOTES: bindings.kv({ id: "058f0718755b43fdb823d5ff85f4c88a" }),
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
});
