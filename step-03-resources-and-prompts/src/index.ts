import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Created once, when the Worker starts. This is safe because the handler holds
// no request data: it calls createServer again for every request. What it does
// hold is the open subscriptions/listen streams, which is why the tools get
// this handler's notify and not one of their own.
const handleMcp: StatelessMcpHandler = createMcpHandler(() => createServer(handleMcp.notify), { route: "/mcp" });

export default {
	fetch(request, env, ctx) {
		return handleMcp(request, env, ctx);
	},
} satisfies ExportedHandler;
