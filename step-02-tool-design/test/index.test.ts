import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

interface ToolResult {
	content: { type: string; text: string }[];
	// Each tool has its own shape, so the tests check the fields they use.
	structuredContent?: Record<string, any>;
	isError?: boolean;
}

// Clients on the 2026-07-28 spec send their version with every request. Older
// clients don't, and the server must answer both.
type Client = "2026-07-28" | "older";

/** Sends one request, the way an MCP client does, and returns the reply. */
async function send(method: string, params: Record<string, unknown>, id: number, client: Client) {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
	};
	if (client === "2026-07-28") {
		headers["mcp-protocol-version"] = client;
		headers["mcp-method"] = method;
		if (typeof params.name === "string") headers["mcp-name"] = params.name;
		params = {
			...params,
			_meta: {
				"io.modelcontextprotocol/protocolVersion": client,
				"io.modelcontextprotocol/clientCapabilities": {},
			},
		};
	}
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers,
		body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
	});
	const body = await response.text();
	expect(response.status, body).toBe(200);
	// The server may answer with plain JSON or with one server-sent event.
	const event = body.split("\n").find((line) => line.startsWith("data: "));
	const reply = JSON.parse(event ? event.slice("data: ".length) : body);
	expect(reply.error).toBeUndefined();
	return reply;
}

function callTool(
	name: string,
	args: Record<string, unknown>,
	id = 1,
	client: Client = "2026-07-28",
): Promise<{ id: number; result: ToolResult }> {
	return send("tools/call", { name, arguments: args }, id, client);
}

it("serves nothing outside /mcp", async () => {
	const response = await exports.default.fetch("https://example.com/");
	expect(response.status).toBe(404);
});

describe("tools/list", () => {
	// Apps decide when to ask the user from these hints, so a wrong one matters.
	it.each([
		["list_notes", true, false],
		["get_note", true, false],
		["create_note", false, false],
		["delete_note", false, true],
	])("%s: read-only %s, destructive %s", async (name, readOnlyHint, destructiveHint) => {
		const { result } = await send("tools/list", {}, 1, "2026-07-28");
		expect(result.tools).toHaveLength(4);
		const tool = result.tools.find((item: { name: string }) => item.name === name);
		expect(tool.annotations).toMatchObject({ readOnlyHint, destructiveHint, openWorldHint: false });
		expect(tool.title).toBeTruthy();
		expect(tool.outputSchema).toBeDefined();
	});
});

/** Creates a note and returns its ID. */
async function addNote(title: string, body = "Some text"): Promise<string> {
	const { result } = await callTool("create_note", { title, body });
	expect(result.isError, result.content[0]?.text).toBeFalsy();
	return result.structuredContent?.id;
}

describe("create_note and get_note", () => {
	it("saves a note that a later call can read", async () => {
		const { result: created } = await callTool("create_note", {
			title: "Karachi delivery delayed",
			body: "The truck arrives on Thursday.",
			category: "delivery",
		});
		const id = created.structuredContent?.id;
		expect(id).toMatch(/^note_[0-9a-f]{12}$/);
		expect(created.content[0]?.text).toContain(id);

		const { result } = await callTool("get_note", { id });
		expect(result.structuredContent).toEqual(created.structuredContent);
		expect(result.content[0]?.text).toContain("The truck arrives on Thursday.");
	});

	it("uses the general category when none is given", async () => {
		const { result } = await callTool("get_note", { id: await addNote("No category") });
		expect(result.structuredContent?.category).toBe("general");
	});

	// The older-client case fails if every request shares one McpServer.
	it.each<Client>(["older", "2026-07-28"])("gives each of 20 concurrent calls its own note (%s client)", async (client) => {
		const titles = Array.from({ length: 20 }, (_, i) => `Customer-${i}-end`);
		const replies = await Promise.all(
			titles.map((title, i) => callTool("create_note", { title, body: "x" }, i, client)),
		);
		replies.forEach((reply, i) => {
			expect(reply.id).toBe(i);
			expect(reply.result.structuredContent?.title).toBe(titles[i]);
		});
		expect(new Set(replies.map((reply) => reply.result.structuredContent?.id)).size).toBe(20);
	});
});

describe("list_notes", () => {
	it("returns summaries without the note's text", async () => {
		const id = await addNote("In the list", "Only get_note shows this");
		const { result } = await callTool("list_notes", { limit: 50 });
		const note = result.structuredContent?.notes.find((item: { id: string }) => item.id === id);
		expect(note?.title).toBe("In the list");
		expect(JSON.stringify(result)).not.toContain("Only get_note shows this");
	});

	it("goes through every page without repeating a note", async () => {
		const added = await Promise.all(["A", "B", "C", "D", "E"].map((title) => addNote(title)));
		const seen: string[] = [];
		let cursor: string | undefined;
		do {
			const { result } = await callTool("list_notes", { limit: 2, ...(cursor && { cursor }) });
			expect(result.structuredContent?.notes.length).toBeLessThanOrEqual(2);
			seen.push(...result.structuredContent?.notes.map((note: { id: string }) => note.id));
			cursor = result.structuredContent?.next_cursor;
		} while (cursor);
		expect(new Set(seen).size).toBe(seen.length);
		expect(seen).toEqual(expect.arrayContaining(added));
	});
});

describe("delete_note", () => {
	it("deletes only the note asked for", async () => {
		const [gone, kept] = [await addNote("Delete me"), await addNote("Keep me")];
		const { result } = await callTool("delete_note", { id: gone });
		expect(result.structuredContent).toEqual({ id: gone, title: "Delete me" });
		expect((await callTool("get_note", { id: gone })).result.isError).toBe(true);
		expect((await callTool("get_note", { id: kept })).result.isError).toBeFalsy();
	});
});

describe("bad input", () => {
	it.each(["get_note", "delete_note"])("%s says what to do when no note has the ID", async (tool) => {
		const { result } = await callTool(tool, { id: "note_000000000000" });
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("list_notes");
	});

	it("says where to find the ID when it is missing", async () => {
		const { result } = await callTool("get_note", {});
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain("list_notes");
	});

	it("doesn't say there are no notes when the cursor is wrong", async () => {
		await addNote("Still here");
		const { result } = await callTool("list_notes", { cursor: "made-up" });
		expect(result.content[0]?.text).toContain("without a cursor");
	});

	it.each([
		["get_note", { id: "Karachi delivery" }],
		["create_note", { title: "", body: "x" }],
		["create_note", { title: "x".repeat(121), body: "x" }],
		["create_note", { title: "x", body: "x", category: "weather" }],
		["create_note", { title: "x", body: "x", due_date: "2027-01-05" }],
		["list_notes", { limit: 51 }],
	])("%s refuses %o", async (tool, args) => {
		const { result } = await callTool(tool, args);
		expect(result.isError).toBe(true);
	});
});

describe("when storage fails", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it.each([
		["list_notes", {}, "list", "Try once more"],
		["list_notes", { cursor: "old" }, "list", "without a cursor"],
		["get_note", { id: "note_000000000000" }, "get", "Try once more"],
		["create_note", { title: "x", body: "x" }, "put", "Use list_notes to check"],
		["delete_note", { id: "note_000000000000" }, "get", "is safe"],
	] as const)("%s %o gives advice and hides the cause", async (tool, args, method, advice) => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(env.NOTES, method).mockRejectedValue(new Error("KV secret detail"));
		const { result } = await callTool(tool, args);
		expect(result.isError).toBe(true);
		expect(result.content[0]?.text).toContain(advice);
		expect(JSON.stringify(result)).not.toContain("KV secret detail");
		// The developer still needs the real cause.
		expect(log).toHaveBeenCalledOnce();
	});
});
