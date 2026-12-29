import { McpServer } from "@modelcontextprotocol/server";
import { registerCreateNote, registerDeleteNote, registerGetNote, registerListNotes } from "./tools.ts";

/**
 * Builds a new MCP server. The handler calls this for every request, so one
 * request can never see another's data.
 */
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-02", version: "0.1.0" });
	registerListNotes(server);
	registerGetNote(server);
	registerCreateNote(server);
	registerDeleteNote(server);
	return server;
}
