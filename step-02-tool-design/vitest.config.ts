import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	// Runs the tests in the Workers runtime, using cloudflare.config.ts.
	plugins: [cloudflareTest({ config: true })],
});
