import { randomBytes } from "node:crypto";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => ({
	// Runs the tests in the Workers runtime, using cloudflare.config.ts. The secret
	// is new in every run, so the tests also run on a computer without a .dev.vars file.
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: { bindings: { BETTER_AUTH_SECRET: randomBytes(32).toString("base64") } },
		}),
	],
	test: {
		setupFiles: ["./test/setup.ts"],
		provide: { migrations: await readD1Migrations("./migrations") },
	},
}));
