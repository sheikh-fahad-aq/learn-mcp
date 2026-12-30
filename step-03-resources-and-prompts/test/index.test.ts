import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";

interface ToolResult {
	content: { type: string; text: string }[];
	// Each tool has its own shape, so the tests check the fields they use.
	structuredContent?: Record<string, any>;
	isError?: boolean;
}

// Clients on the 2026-07-28 spec send their version with every request. Older
// clients don't, and the server must answer both.
type Client = "2026-07-28" | "older";

/** Posts one request, the way an MCP client does. */
async function post(
	method: string,
	params: Record<string, unknown>,
	id: number,
	client: Client,
	fetcher: (request: Request) => Promise<Response> = (request) => exports.default.fetch(request),
): Promise<Response> {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
	};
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
	return fetcher(
		new Request("https://example.com/mcp", {
			method: "POST",
			headers,
			body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
		}),
	);
}

/** Sends one request and returns the reply, which may be an error. */
async function ask(method: string, params: Record<string, unknown> = {}, id = 1, client: Client = "2026-07-28") {
	const response = await post(method, params, id, client);
	const body = await response.text();
	// The server may answer with plain JSON or with one server-sent event.
	const event = body.split("\n").find((line) => line.startsWith("data: "));
	return JSON.parse(event ? event.slice("data: ".length) : body);
}

/** Sends one request that must succeed, and returns the reply. */
async function send(method: string, params: Record<string, unknown>, id: number, client: Client) {
	const reply = await ask(method, params, id, client);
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

describe("notes as resources", () => {
	it("offers the note://{id} template", async () => {
		const { result } = await ask("resources/templates/list");
		expect(result.resourceTemplates).toHaveLength(1);
		expect(result.resourceTemplates[0]).toMatchObject({ uriTemplate: "note://{id}", mimeType: "text/plain" });
	});

	it.each<Client>(["older", "2026-07-28"])("lists a note, then reads its text (%s client)", async (client) => {
		const id = await addNote("Hotel Lira", "They want 40 plates by Friday.");
		const { result: list } = await ask("resources/list", {}, 1, client);
		const resource = list.resources.find((item: { uri: string }) => item.uri === `note://${id}`);
		expect(resource).toMatchObject({ name: "Hotel Lira", mimeType: "text/plain" });
		expect(JSON.stringify(list)).not.toContain("40 plates");

		const { result } = await ask("resources/read", { uri: resource.uri }, 2, client);
		expect(result.contents).toEqual([
			{ uri: resource.uri, mimeType: "text/plain", text: "They want 40 plates by Friday." },
		]);
	});

	it("lists every note when there is more than one page", async () => {
		const added = await Promise.all(Array.from({ length: 105 }, (_, i) => addNote(`Page test ${i}`)));
		const seen: string[] = [];
		let cursor: string | undefined;
		let pages = 0;
		do {
			const { result } = await ask("resources/list", cursor ? { cursor } : {});
			seen.push(...result.resources.map((item: { uri: string }) => item.uri));
			cursor = result.nextCursor;
			pages++;
		} while (cursor);
		expect(pages).toBeGreaterThan(1);
		expect(new Set(seen).size).toBe(seen.length);
		expect(seen).toEqual(expect.arrayContaining(added.map((id) => `note://${id}`)));
	});

	// A shared cache must never hand one person's notes to another.
	it("marks notes as private for caches", async () => {
		const uri = `note://${await addNote("Private")}`;
		expect((await ask("resources/list")).result).toMatchObject({ cacheScope: "private", ttlMs: 10_000 });
		expect((await ask("resources/read", { uri })).result).toMatchObject({ cacheScope: "private", ttlMs: 60_000 });
	});

	it.each(["note://note_000000000000", "note://Karachi", "note://note_000000000000/more", "other://thing"])(
		"answers not found for %s",
		async (uri) => {
			const { error, result } = await ask("resources/read", { uri });
			expect(result).toBeUndefined();
			expect(error.code).toBe(-32602);
			expect(error.message.toLowerCase()).toContain("not found");
		},
	);

	it("can't read a deleted note", async () => {
		const id = await addNote("Short life");
		await callTool("delete_note", { id });
		expect((await ask("resources/read", { uri: `note://${id}` })).error.code).toBe(-32602);
	});

	it.each([
		["resources/list", {}, "list", -32603],
		["resources/list", { cursor: "old" }, "list", -32602],
		["resources/read", { uri: "note://note_000000000000" }, "get", -32603],
	] as const)("%s %o hides the cause when storage fails", async (method, params, kv, code) => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const storage = vi.spyOn(env.NOTES, kv).mockRejectedValue(new Error("KV secret detail"));
		const reply = await ask(method, params);
		expect(reply.error.code).toBe(code);
		expect(JSON.stringify(reply)).not.toContain("KV secret detail");
		expect(log).toHaveBeenCalled();
		storage.mockRestore();
		log.mockRestore();
	});
});

// The stream and the call that writes to it must share one request context here.
// Through exports.default each call gets its own, and the test runtime then
// refuses the write, although two real HTTP requests work (see NOTES.md).
const direct = (request: Request) =>
	worker.fetch(request as Parameters<typeof worker.fetch>[0], env, createExecutionContext());

async function callDirect(name: string, args: Record<string, unknown>): Promise<ToolResult> {
	const response = await post("tools/call", { name, arguments: args }, 1, "2026-07-28", direct);
	return JSON.parse(await response.text()).result;
}

/** Opens a subscriptions/listen stream and returns a function that waits for its next message. */
async function listen(notifications: Record<string, unknown>) {
	const response = await post("subscriptions/listen", { notifications }, 99, "2026-07-28", direct);
	expect(response.headers.get("content-type")).toContain("text/event-stream");
	const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
	let text = "";
	return {
		async next() {
			for (;;) {
				const end = text.indexOf("\n\n");
				if (end >= 0) {
					const event = text.slice(0, end);
					text = text.slice(end + 2);
					const data = event.split("\n").find((line) => line.startsWith("data: "));
					if (data) return JSON.parse(data.slice("data: ".length));
					continue; // A keep-alive comment.
				}
				const { done, value } = await reader.read();
				if (done) throw new Error("The stream ended");
				text += value;
			}
		},
		close: () => reader.cancel(),
	};
}

describe("list-changed notification", () => {
	it("arrives when a note is created and when it is deleted", async () => {
		const stream = await listen({ resourcesListChanged: true });
		expect(await stream.next()).toMatchObject({
			method: "notifications/subscriptions/acknowledged",
			params: { notifications: { resourcesListChanged: true } },
		});
		const { structuredContent } = await callDirect("create_note", { title: "Announce me", body: "x" });
		expect((await stream.next()).method).toBe("notifications/resources/list_changed");
		await callDirect("delete_note", { id: structuredContent?.id });
		expect((await stream.next()).method).toBe("notifications/resources/list_changed");
		await stream.close();
	});

	it("isn't sent when nothing was deleted", async () => {
		const stream = await listen({ resourcesListChanged: true });
		await stream.next();
		await callDirect("delete_note", { id: "note_000000000000" });
		const next = stream.next().then((message) => message.method, () => "closed");
		const quiet = new Promise((resolve) => setTimeout(() => resolve("quiet"), 200));
		expect(await Promise.race([next, quiet])).toBe("quiet");
		await stream.close();
	});
});

describe("the summarize_notes prompt", () => {
	const getPrompt = (args: Record<string, unknown>) => ask("prompts/get", { name: "summarize_notes", arguments: args });

	it("is listed with one optional argument", async () => {
		const { result } = await ask("prompts/list");
		expect(result.prompts).toHaveLength(1);
		expect(result.prompts[0].name).toBe("summarize_notes");
		expect(result.prompts[0].arguments).toHaveLength(1);
		expect(result.prompts[0].arguments[0].name).toBe("tag");
		expect(result.prompts[0].arguments[0].required).toBeFalsy();
	});

	it.each([{}, { tag: "" }])("asks for all notes with %o", async (args) => {
		const { result } = await getPrompt(args);
		const text = result.messages[0].content.text;
		expect(result.messages[0].role).toBe("user");
		expect(text).toContain("all my saved notes");
		for (const name of ["list_notes", "get_note", "note://"]) expect(text).toContain(name);
	});

	it.each(["customer", " Customer "])("asks for one tag with %o", async (tag) => {
		const { result } = await getPrompt({ tag });
		expect(result.messages[0].content.text).toContain('whose category is "customer"');
	});

	it("says which tags exist when the tag is unknown", async () => {
		const { error } = await getPrompt({ tag: "weather" });
		expect(error.code).toBe(-32602);
		expect(error.message).toContain("customer, supplier, delivery, stock, general");
	});

	it("works when the app sends no arguments at all", async () => {
		const { error, result } = await ask("prompts/get", { name: "summarize_notes" });
		expect(error).toBeUndefined();
		expect(result.messages).toHaveLength(1);
	});
});
