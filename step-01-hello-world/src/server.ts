import { McpServer } from "@modelcontextprotocol/server";
import { registerGetTime, registerGreet } from "./tools.ts";

/**
 * Builds a new MCP server. The handler calls this for every request, so one
 * request can never see another's data.
 */
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });
	registerGreet(server);
	registerGetTime(server);
	return server;
}
