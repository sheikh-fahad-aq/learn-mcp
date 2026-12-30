import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [cloudflare()],
	// Sign-in only works at the address in cloudflare.config.ts, so stop if the
	// port is taken instead of moving to another one.
	server: { port: 5173, strictPort: true },
});
