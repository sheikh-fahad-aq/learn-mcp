import type { McpServer, ServerNotifier } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { type Caller, listMembers } from "./company.ts";
import { createNote, deleteNote, getNote, listNotes, NOTE_CATEGORIES, NOTE_ID_PATTERN } from "./notes.ts";

// The model picks a tool by reading its name, description and input schema,
// so this text is written for the model as much as for people.

const noteId = z
	.string({ error: "Give the note's ID as text, for example note_1a2b3c4d5e6f. Use list_notes to find it." })
	.trim()
	.regex(NOTE_ID_PATTERN, "A note ID looks like note_1a2b3c4d5e6f. Use list_notes to find it.")
	.describe("The note's ID, for example note_1a2b3c4d5e6f. list_notes and create_note return it.");

const noteSummary = z.object({
	id: z.string(),
	title: z.string(),
	category: z.enum(NOTE_CATEGORIES),
	created_at: z.string(),
});

const fullNote = noteSummary.extend({ body: z.string() });

/** An error the model can act on: the text says what went wrong and what to do next. */
function toolError(text: string) {
	return { isError: true, content: [{ type: "text" as const, text }] };
}

function noteNotFound(id: string) {
	return toolError(
		`No note has the ID ${id}. Use list_notes to find the right ID. A note created in the last minute may not be visible everywhere yet.`,
	);
}

/**
 * Runs a tool's work and turns an unexpected failure, such as KV being
 * unavailable, into an error with advice. The real cause goes to the logs only:
 * the model can't act on it, and it may show how the server works inside.
 */
async function orAdvise<T>(tool: string, advice: string, work: () => Promise<T>) {
	try {
		return await work();
	} catch (error) {
		console.error(`${tool} failed:`, error);
		return toolError(advice);
	}
}

export function registerListNotes(server: McpServer, caller: Caller): void {
	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"Lists the user's own saved notes with their ID, title, category and creation time, in no particular order. Use it to show the notes, or to find a note's ID from its title. It doesn't return the text of a note; get_note does.",
			inputSchema: z.object({
				limit: z
					.number()
					.int()
					.min(1)
					.max(50)
					.default(20)
					.describe("How many notes to return, from 1 to 50. The default is 20."),
				cursor: z
					.string()
					.min(1)
					.max(1024)
					.optional()
					.describe("The next_cursor from the previous page. Leave it out for the first page."),
			}),
			outputSchema: z.object({
				notes: z.array(noteSummary),
				next_cursor: z.string().optional(),
			}),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		({ limit, cursor }) =>
			orAdvise(
				"list_notes",
				cursor
					? "Couldn't read that page of notes. Call list_notes without a cursor to start again from the first page."
					: "The notes couldn't be read just now. Try once more, and if it fails again, tell the user that the notes are unavailable.",
				async () => {
					const { notes, nextCursor } = await listNotes(caller, limit, cursor);
					const lines = notes.map((note) => `- ${note.title} (${note.category}, ${note.id})`);
					if (notes.length === 0) {
						// A wrong cursor can also give an empty page, so don't claim there are no notes.
						lines.push(
							cursor
								? "This page is empty. To check for notes, call list_notes without a cursor."
								: "There are no notes yet.",
						);
					}
					if (nextCursor) lines.push("There are more notes. Pass next_cursor as cursor to see them.");
					return {
						content: [{ type: "text", text: lines.join("\n") }],
						structuredContent: { notes, ...(nextCursor && { next_cursor: nextCursor }) },
					};
				},
			),
	);
}

export function registerGetNote(server: McpServer, caller: Caller): void {
	server.registerTool(
		"get_note",
		{
			title: "Read a note",
			description:
				"Returns one note with its full text. Use it when the user wants to read, open or ask about a note and you have its ID. If you only know the title or topic, list_notes gives the ID.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: fullNote,
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		({ id }) =>
			orAdvise(
				"get_note",
				"This note couldn't be read just now. Try once more, and if it fails again, tell the user that the note is unavailable.",
				async () => {
					const note = await getNote(caller, id);
					if (!note) return noteNotFound(id);
					return {
						content: [{ type: "text", text: `${note.title} (${note.category})\n\n${note.body}` }],
						structuredContent: { ...note },
					};
				},
			),
	);
}

export function registerCreateNote(server: McpServer, caller: Caller, notify: ServerNotifier): void {
	server.registerTool(
		"create_note",
		{
			title: "Create a note",
			description:
				"Saves a new note and returns it with its ID. Use it when the user asks to write down, save, add or remember something as a note. It always makes a new note and can't change an existing one.",
			inputSchema: z.object({
				title: z
					.string()
					.trim()
					.min(1)
					.max(120)
					.describe("A short title that makes the note easy to find, for example Karachi delivery delayed."),
				body: z.string().trim().min(1).max(5000).describe("The text of the note, up to 5,000 characters."),
				category: z
					.enum(NOTE_CATEGORIES)
					.default("general")
					.describe("What the note is about. Use general if none of the others fits."),
			}).strict(), // Refuse an unknown field, such as a due date, instead of losing it silently.
			outputSchema: fullNote,
			// It adds data, so it isn't read-only, but it never overwrites or removes any.
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		},
		(input) =>
			orAdvise(
				"create_note",
				// A failed save may still have gone through, so a blind retry could make a copy.
				"The note may not have been saved. Use list_notes to check for its title before trying again, so that it isn't saved twice.",
				async () => {
					const note = await createNote(caller, input);
					// Each note is a resource, so a new note changes the resource list.
					notify.resourcesChanged();
					return {
						content: [{ type: "text", text: `Saved the note "${note.title}" with the ID ${note.id}.` }],
						structuredContent: { ...note },
					};
				},
			),
	);
}

export function registerDeleteNote(server: McpServer, caller: Caller, notify: ServerNotifier): void {
	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Permanently deletes one note by its ID and returns the ID and title of what was deleted. It can't be undone. Use it only when the user asks to delete or remove a specific note. If you only know the title, list_notes gives the ID.",
			inputSchema: z.object({ id: noteId }),
			outputSchema: z.object({ id: z.string(), title: z.string() }),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
		},
		({ id }) =>
			orAdvise(
				"delete_note",
				"The note may not have been deleted. Trying again with the same ID is safe, and if the answer is then that no note has this ID, the note is gone.",
				async () => {
					const note = await deleteNote(caller, id);
					if (!note) return noteNotFound(id);
					notify.resourcesChanged();
					return {
						content: [{ type: "text", text: `Deleted the note "${note.title}" (${note.id}).` }],
						structuredContent: { id: note.id, title: note.title },
					};
				},
			),
	);
}

export function registerListCompanyMembers(server: McpServer, caller: Caller): void {
	server.registerTool(
		"list_company_members",
		{
			title: "List company members",
			description:
				"Lists the people in the user's company with their name, email and role (admin or member). Only an admin of the company can use it. Use it when the user asks who is in the company or who its admins are. It shows nobody's notes.",
			// No company as input: it is always the one the user chose when they connected.
			inputSchema: z.object({}).strict(),
			outputSchema: z.object({
				company: z.string(),
				members: z.array(z.object({ name: z.string(), email: z.string(), role: z.enum(["admin", "member"]) })),
			}),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		() =>
			orAdvise(
				"list_company_members",
				"The members couldn't be read just now. Try once more, and if it fails again, tell the user that the list is unavailable.",
				async () => {
					// An answer the model can explain, not an HTTP 403: with that, an app would
					// ask the user to approve more access, and approval can't change a role.
					if (caller.role !== "admin") {
						return toolError(
							`403 Forbidden: only an admin of ${caller.orgName} can see its members, and this user is a member. Don't try again. Tell the user to ask an admin of the company.`,
						);
					}
					const members = await listMembers(env.AUTH_DB, caller.orgId);
					const lines = members.map(({ name, email, role }) => `- ${name}, ${email} (${role})`);
					return {
						content: [{ type: "text", text: `Members of ${caller.orgName}:\n${lines.join("\n")}` }],
						structuredContent: { company: caller.orgName, members },
					};
				},
			),
	);
}
