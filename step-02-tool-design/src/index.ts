import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once, when the Worker starts. This is safe because the handler holds
// no request data: it calls createServer again for every request.
const handleMcp = createMcpHandler(createServer, { route: "/mcp" });

export default {
	fetch(request, env, ctx) {
		return handleMcp(request, env, ctx);
	},
} satisfies ExportedHandler;
