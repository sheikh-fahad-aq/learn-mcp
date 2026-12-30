import { McpServer, type ServerNotifier } from "@modelcontextprotocol/server";
import { registerSummarizeNotes } from "./prompts.ts";
import { registerNoteResources } from "./resources.ts";
import { registerCreateNote, registerDeleteNote, registerGetNote, registerListNotes } from "./tools.ts";

/**
 * Builds a new MCP server. The handler calls this for every request, so one
 * request can never see another's data. notify belongs to the handler, because
 * it reaches streams that other requests opened.
 */
export function createServer(notify: ServerNotifier): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-03", version: "0.1.0" });
	// Tools: the model decides when to call them.
	registerListNotes(server);
	registerGetNote(server);
	registerCreateNote(server, notify);
	registerDeleteNote(server, notify);
	// Resources: the app, or the person using it, decides what to attach.
	registerNoteResources(server);
	// Prompts: a person picks one from a menu.
	registerSummarizeNotes(server);
	return server;
}
