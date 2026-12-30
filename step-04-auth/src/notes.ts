import { env } from "cloudflare:workers";
import type { Caller } from "./company.ts";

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

export type Owner = Pick<Caller, "orgId" | "userId">;

// Every key starts with the company and the person, both from the verified token.
// So another person's note isn't forbidden here: there is no key that reaches it.
const prefixOf = ({ orgId, userId }: Owner) => `org:${orgId}:user:${userId}:note:`;

export async function createNote(owner: Owner, input: Pick<Note, "title" | "body" | "category">): Promise<Note> {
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
	await env.NOTES.put(prefixOf(owner) + id, JSON.stringify(note), { metadata: summary });
	return note;
}

export async function getNote(owner: Owner, id: string): Promise<Note | null> {
	return env.NOTES.get<Note>(prefixOf(owner) + id, "json");
}

export async function listNotes(
	owner: Owner,
	limit: number,
	cursor?: string,
): Promise<{ notes: NoteSummary[]; nextCursor?: string }> {
	const prefix = prefixOf(owner);
	const page = await env.NOTES.list<NoteSummary>({ prefix, limit, cursor });
	return {
		// The cursor comes from outside, so check that each key is really the owner's.
		notes: page.keys.flatMap((key) => (key.name.startsWith(prefix) && key.metadata ? [key.metadata] : [])),
		nextCursor: page.list_complete ? undefined : page.cursor,
	};
}

/** Deletes a note and returns it, or returns null if there is no such note. */
export async function deleteNote(owner: Owner, id: string): Promise<Note | null> {
	// KV's delete succeeds even when the key doesn't exist, so look first.
	const note = await getNote(owner, id);
	if (note) await env.NOTES.delete(prefixOf(owner) + id);
	return note;
}
