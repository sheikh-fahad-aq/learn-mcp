import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

interface ToolResult {
	content: { type: string; text: string }[];
	structuredContent?: Record<string, string>;
	isError?: boolean;
}

// Clients on the 2026-07-28 spec send their version with every request. Older
// clients don't, and the server must answer both.
type Client = "2026-07-28" | "older";

/** Sends one tools/call request, the way an MCP client does. */
async function callTool(
	name: string,
	args: Record<string, unknown>,
	id = 1,
	client: Client = "2026-07-28",
): Promise<{ id: number; result: ToolResult }> {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
	};
	const params: Record<string, unknown> = { name, arguments: args };
	if (client === "2026-07-28") {
		headers["mcp-protocol-version"] = client;
		headers["mcp-method"] = "tools/call";
		headers["mcp-name"] = name;
		params._meta = {
			"io.modelcontextprotocol/protocolVersion": client,
			"io.modelcontextprotocol/clientCapabilities": {},
		};
	}
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params }),
	});
	const body = await response.text();
	expect(response.status, body).toBe(200);
	// The server may answer with plain JSON or with one server-sent event.
	const event = body.split("\n").find((line) => line.startsWith("data: "));
	const reply = JSON.parse(event ? event.slice("data: ".length) : body);
	expect(reply.error).toBeUndefined();
	return reply;
}

it("serves nothing outside /mcp", async () => {
	const response = await exports.default.fetch("https://example.com/");
	expect(response.status).toBe(404);
});

describe("greet", () => {
	// The older-client case fails if every request shares one McpServer.
	it.each<Client>(["older", "2026-07-28"])("gives each of 20 concurrent calls its own name (%s client)", async (client) => {
		const names = Array.from({ length: 20 }, (_, i) => `Customer-${i}-end`);
		const replies = await Promise.all(names.map((name, i) => callTool("greet", { name }, i, client)));

		replies.forEach((reply, i) => {
			expect(reply.id).toBe(i);
			expect(reply.result.structuredContent?.greeting).toContain(names[i]);
		});
	});
});

describe("get_time", () => {
	it("uses UTC, and says so, when no timezone is given", async () => {
		const { result } = await callTool("get_time", {});
		expect(result.structuredContent?.timezone).toBe("UTC");
		expect(result.content[0]?.text).toContain("(UTC)");
	});

	it("returns the time in the timezone asked for", async () => {
		const { result } = await callTool("get_time", { timezone: "Asia/Karachi" });
		const utc = new Date(result.structuredContent?.utc_time ?? "");
		// Karachi is always UTC+5, with no daylight saving time.
		const hour = String((utc.getUTCHours() + 5) % 24).padStart(2, "0");
		expect(result.structuredContent?.local_time).toMatch(new RegExp(`\\b${hour}:\\d\\d:\\d\\d$`));
	});

	it("explains how to fix an unknown timezone", async () => {
		const { result } = await callTool("get_time", { timezone: "Lahore" });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("Asia/Karachi");
	});
});
