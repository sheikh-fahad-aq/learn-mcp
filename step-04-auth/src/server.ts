import { McpServer, type ServerNotifier } from "@modelcontextprotocol/server";
import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import type { Caller } from "./company.ts";
import { registerSummarizeNotes } from "./prompts.ts";
import { registerNoteResources } from "./resources.ts";
import { registerCreateNote, registerDeleteNote, registerGetNote, registerListCompanyMembers, registerListNotes } from "./tools.ts";

/**
 * Builds a new MCP server for one caller. This happens for every request, so one
 * request can never see another's data. Every tool gets the caller from here,
 * and none of them takes a user or a company as input.
 */
export function createServer(caller: Caller, notify: ServerNotifier): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-04", version: "0.1.0" });
	// Tools: the model decides when to call them.
	registerListNotes(server, caller);
	registerGetNote(server, caller);
	registerCreateNote(server, caller, notify);
	registerDeleteNote(server, caller, notify);
	registerListCompanyMembers(server, caller);
	// Resources: the app, or the person using it, decides what to attach.
	registerNoteResources(server, caller);
	// Prompts: a person picks one from a menu.
	registerSummarizeNotes(server);
	return server;
}

// A handler holds the open subscriptions/listen streams, and its notify reaches
// all of them. So each person in each company has their own handler. With one for
// everybody, a new note would also tell other companies that something happened.
const handlers = new Map<string, StatelessMcpHandler>();
const MAX_HANDLERS = 500;

export function mcpHandlerFor({ orgId, userId }: Caller): StatelessMcpHandler {
	const key = `org:${orgId}:user:${userId}`;
	let handler = handlers.get(key);
	if (!handler) {
		const created: StatelessMcpHandler = createMcpHandler(
			// The caller comes with each request and isn't kept, because a role can change.
			({ authInfo }) => createServer(authInfo?.extra?.caller as Caller, created.notify),
			// Claude and ChatGPT call from their own servers, so no web page needs access.
			{ route: "/mcp", corsOptions: false },
		);
		handler = created;
		// Drop the oldest one to save memory. Its listeners only miss a hint to list again.
		if (handlers.size >= MAX_HANDLERS) handlers.delete(handlers.keys().next().value!);
		handlers.set(key, handler);
	}
	return handler;
}
