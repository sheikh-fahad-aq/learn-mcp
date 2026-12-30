import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "learn-mcp-step-04",
		// The day this step was created, in UTC. Cloudflare rejects a future date.
		compatibilityDate: "2026-12-30",
		entrypoint,
		env: {
			// The learn-mcp-step-04-notes namespace. The IDs here aren't secrets. Local
			// runs and tests use local storage, so they never touch the real data.
			NOTES: bindings.kv({ id: "ddc9e1f7bc1f47f3823c4fa250d03243" }),
			// The learn-mcp-step-04-auth database: users, companies and sign-ins only.
			AUTH_DB: bindings.d1({ id: "4396818d-1edb-4541-9dbf-b71a424bb9fc", name: "learn-mcp-step-04-auth" }),
			// The server's own address. Every token is made for this address and no other.
			BETTER_AUTH_URL: bindings.text(
				mode === "development" ? "http://localhost:5173" : "https://learn-mcp-step-04.sheikh-fahad-aq-ai.workers.dev",
			),
			// Signs cookies and encrypts the token keys. Its value is never in this file:
			// it is in .dev.vars on your computer, and set with cf workers secrets online.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
	},
}));
