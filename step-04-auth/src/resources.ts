import { type McpServer, ProtocolError, ProtocolErrorCode, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import type { Caller } from "./company.ts";
import { getNote, listNotes, NOTE_ID_PATTERN } from "./notes.ts";

const PAGE_SIZE = 100;

// How long a client may reuse a saved copy. The list is short-lived, because
// notes come and go. A note's text never changes, but the note can be deleted.
// Both are private: each person sees only their own notes, and a shared copy
// would show one person's notes to another.
const LIST_CACHE = { ttlMs: 10_000, cacheScope: "private" } as const;
const READ_CACHE = { ttlMs: 60_000, cacheScope: "private" } as const;

/** Logs the real cause and gives the client an error without internal details. */
function unavailable(method: string, error: unknown, message: string, code = ProtocolErrorCode.InternalError) {
	console.error(`${method} failed:`, error);
	return new ProtocolError(code, message);
}

export function registerNoteResources(server: McpServer, caller: Caller): void {
	server.registerResource(
		"note",
		// The list is served by the handler below, so there is no list callback here.
		new ResourceTemplate("note://{id}", { list: undefined }),
		{
			title: "Note",
			description: "The text of one saved note, by its ID, for example note://note_1a2b3c4d5e6f.",
			mimeType: "text/plain",
			cacheHint: READ_CACHE,
		},
		async (uri, { id }) => {
			// An address is typed by hand or saved from an old chat, so check it like any input.
			if (typeof id !== "string" || !NOTE_ID_PATTERN.test(id)) throw new ResourceNotFoundError(uri.href);
			const note = await getNote(caller, id).catch((error) => {
				throw unavailable("resources/read", error, "This note couldn't be read just now. Try again.");
			});
			if (!note) throw new ResourceNotFoundError(uri.href);
			return { contents: [{ uri: uri.href, mimeType: "text/plain", text: note.body }] };
		},
	);

	// The SDK's own list handler drops nextCursor, so notes after the first page
	// would be missing without any sign. This one replaces it and keeps the cursor.
	server.server.setRequestHandler("resources/list", async ({ params }) => {
		const cursor = params?.cursor;
		const { notes, nextCursor } = await listNotes(caller, PAGE_SIZE, cursor).catch((error) => {
			throw cursor === undefined
				? unavailable("resources/list", error, "The notes couldn't be listed just now. Try again.")
				: unavailable(
						"resources/list",
						error,
						"Couldn't read that page. List again without a cursor.",
						ProtocolErrorCode.InvalidParams,
					);
		});
		return {
			resources: notes.map((note) => ({
				uri: `note://${note.id}`,
				name: note.title,
				description: `A ${note.category} note, created on ${note.created_at.slice(0, 10)}.`,
				mimeType: "text/plain",
				annotations: { lastModified: note.created_at },
			})),
			...(nextCursor && { nextCursor }),
			...LIST_CACHE,
		};
	});
}
