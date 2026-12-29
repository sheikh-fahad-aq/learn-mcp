import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { deleteNote } from "./notes.ts";

// DELIBERATELY BAD: this is delete_note, designed badly on purpose. Don't copy it.
// server.ts never registers it, so no app can see or call it.
// TOOL-COMPARISON.md explains what is wrong with it.

export function registerBadDeleteNote(server: McpServer): void {
	server.registerTool(
		// Vague name: process what? It shares no word with "delete my note".
		"process",
		{
			// No title, no description and no annotations.
			// Loose schema: it accepts anything, and doesn't say that it needs an ID.
			inputSchema: z.object({ data: z.any() }),
		},
		async ({ data }) => {
			await deleteNote(String(data));
			// Says "ok" even when nothing was deleted.
			return { content: [{ type: "text", text: "ok" }] };
		},
	);
}
