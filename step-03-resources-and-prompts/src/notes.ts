import { env } from "cloudflare:workers";

// The only file that touches Workers KV. The tools and resources call these
// functions, so they never need to know how or where a note is stored.

export const NOTE_CATEGORIES = ["customer", "supplier", "delivery", "stock", "general"] as const;

export const NOTE_ID_PATTERN = /^note_[0-9a-f]{12}$/;

export interface NoteSummary {
	id: string;
	title: string;
	category: (typeof NOTE_CATEGORIES)[number];
	created_at: string;
}

export interface Note extends NoteSummary {
	body: string;
}

// The prefix keeps notes apart from anything else stored in this namespace later.
const PREFIX = "note:";

export async function createNote(input: Pick<Note, "title" | "body" | "category">): Promise<Note> {
	const id = `note_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
	const summary: NoteSummary = {
		id,
		title: input.title,
		category: input.category,
		created_at: new Date().toISOString(),
	};
	const note: Note = { ...summary, body: input.body };
	// The summary is also saved as metadata, because KV returns metadata when it
	// lists keys. Listing notes then needs one call, not one more per note.
	await env.NOTES.put(PREFIX + id, JSON.stringify(note), { metadata: summary });
	return note;
}

export async function getNote(id: string): Promise<Note | null> {
	return env.NOTES.get<Note>(PREFIX + id, "json");
}

export async function listNotes(
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const page = await env.NOTES.list<NoteSummary>({ prefix: PREFIX, limit, cursor });
	return {
		notes: page.keys.flatMap((key) => (key.metadata ? [key.metadata] : [])),
		nextCursor: page.list_complete ? undefined : page.cursor,
	};
}

/** Deletes a note and returns it, or returns null if there is no such note. */
export async function deleteNote(id: string): Promise<Note | null> {
	// KV's delete succeeds even when the key doesn't exist, so look first.
	const note = await getNote(id);
	if (note) await env.NOTES.delete(PREFIX + id);
	return note;
}
