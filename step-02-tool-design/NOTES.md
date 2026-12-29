# Step 02 notes: Tool design

Live server: https://learn-mcp-step-02.sheikh-fahad-aq-ai.workers.dev/mcp
Route: Semester edition / On my own / FDE Hackathon   (keep one)
Hours: in class __1_ · at home _2__ · total _3__

## What I built and how to run it

A remote MCP server on Cloudflare Workers with four notes tools and no sign-in: `list_notes`, `get_note`, `create_note` and `delete_note`. The notes are stored in a Workers KV namespace, `learn-mcp-step-02-notes`, bound as `NOTES`. `TOOL-COMPARISON.md` compares `delete_note` with a deliberately bad version, `src/bad-example.ts`, which is never registered.

Run these from `step-02-tool-design/`, with Node.js 24.22.1 or later:

| Job | Command |
| --- | --- |
| Install the packages | `npm install` |
| Run it locally, at `http://localhost:5173/mcp` | `npm run dev` |
| Check the types | `npm run typecheck` |
| Run the tests | `npm test` |
| Sign in to Cloudflare (once) | `npx cf auth login` |
| Create the notes storage (once) | `npx cf kv namespaces create --title learn-mcp-step-02-notes` |
| Deploy | `npm run deploy` |

In my own words:

## My decisions

- Why `delete_note` takes an ID and not a title:
- Whether notes should have tags, or a "follow-up" category, and why:

## Practice

- Practice: 1 C, 2 C, 3 A, 4 C, 5 B, 6 D, 7 C, 8 B, 9 A, 10 B, 11 D, 12 D, 13 D, 14 A, 15 B

## Reflection

- What I learned: I have learned how to design tools and create and manage notes using tools.
- What was hard, and how I got past it:  The challenging part was understanding how tools work, but I overcame it through practice and hands-on experience
- What I will learn next on my own: My next step is Step 03, where I will learn how to use resources and prompts.
