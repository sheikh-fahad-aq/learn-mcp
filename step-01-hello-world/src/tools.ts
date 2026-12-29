import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// The model picks a tool by reading its name, description and input schema,
// so this text is written for the model as much as for people.

export function registerGreet(server: McpServer): void {
	server.registerTool(
		"greet",
		{
			title: "Greet someone",
			description:
				"Returns a short, friendly greeting for one person. Use it when the user asks to greet, welcome or say hello to someone by name.",
			inputSchema: z.object({
				name: z
					.string()
					.trim()
					.min(1)
					.max(100)
					.describe("The name of the person to greet, for example Sara."),
			}),
			outputSchema: z.object({ greeting: z.string() }),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome to Stockroom.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting },
			};
		},
	);
}

export function registerGetTime(server: McpServer): void {
	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Returns the current date and time in one timezone. Use it when the user asks what time or date it is now, there or in another place. Without a timezone it returns UTC, which may not be the user's local time.",
			inputSchema: z.object({
				timezone: z
					.string()
					.trim()
					.min(1)
					.max(64)
					.optional()
					.describe(
						"IANA timezone name, for example Asia/Karachi or America/Toronto. Leave it out for UTC.",
					),
			}),
			outputSchema: z.object({
				timezone: z.string(),
				local_time: z.string(),
				utc_time: z.string(),
			}),
			annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
		},
		async ({ timezone = "UTC" }) => {
			const now = new Date();
			let localTime: string;
			try {
				localTime = new Intl.DateTimeFormat("en-GB", {
					dateStyle: "full",
					timeStyle: "medium",
					timeZone: timezone,
				}).format(now);
			} catch {
				// Intl throws on an unknown timezone. Say how to fix it, so the model can retry.
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Unknown timezone "${timezone}". Use an IANA name such as Asia/Karachi, or leave it out for UTC.`,
						},
					],
				};
			}
			return {
				// Always name the timezone, so nobody mistakes UTC for their local time.
				content: [{ type: "text", text: `${localTime} (${timezone})` }],
				structuredContent: {
					timezone,
					local_time: localTime,
					utc_time: now.toISOString(),
				},
			};
		},
	);
}
