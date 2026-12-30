import { exports } from "cloudflare:workers";
import { expect } from "vitest";
import { RESOURCE } from "./sign-in.ts";

// Talks to /mcp the way an MCP client does.

export interface ToolResult {
	content: { type: string; text: string }[];
	// Each tool has its own shape, so the tests check the fields they use.
	structuredContent?: Record<string, any>;
	isError?: boolean;
}

// Clients on the 2026-07-28 spec send their version with every request. Older
// clients don't, and the server must answer both.
export type Client = "2026-07-28" | "older";

/** Posts one request, with a token unless there is none. */
export async function post(
	token: string | undefined,
	method: string,
	params: Record<string, unknown>,
	id: number,
	client: Client,
	fetcher: (request: Request) => Promise<Response> = (request) => exports.default.fetch(request),
): Promise<Response> {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
		// Real requests always have one, and on workers.dev the handler checks it.
		host: new URL(RESOURCE).host,
	};
	if (token) headers.authorization = `Bearer ${token}`;
	if (client === "2026-07-28") {
		headers["mcp-protocol-version"] = client;
		headers["mcp-method"] = method;
		const name = params.name ?? params.uri;
		if (typeof name === "string") headers["mcp-name"] = name;
		params = {
			...params,
			_meta: {
				"io.modelcontextprotocol/protocolVersion": client,
				"io.modelcontextprotocol/clientCapabilities": {},
			},
		};
	}
	return fetcher(new Request(RESOURCE, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }));
}

/** Sends one request and returns the reply, which may be an error. */
export async function askAs(token: string, method: string, params: Record<string, unknown> = {}, id = 1, client: Client = "2026-07-28") {
	const response = await post(token, method, params, id, client);
	const body = await response.text();
	// The server may answer with plain JSON or with one server-sent event.
	const event = body.split("\n").find((line) => line.startsWith("data: "));
	return JSON.parse(event ? event.slice("data: ".length) : body);
}

/** Calls a tool, which must give a result. The result can still be a tool error. */
export async function callToolAs(
	token: string,
	name: string,
	args: Record<string, unknown> = {},
	id = 1,
	client: Client = "2026-07-28",
): Promise<{ id: number; result: ToolResult }> {
	const reply = await askAs(token, "tools/call", { name, arguments: args }, id, client);
	expect(reply.error).toBeUndefined();
	return reply;
}
