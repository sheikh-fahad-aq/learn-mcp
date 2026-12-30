# Step 03 notes: Resources and prompts

Live server: https://learn-mcp-step-03.sheikh-fahad-aq-ai.workers.dev/mcp
Route: Semester edition / On my own / FDE Hackathon   (keep one)
Hours: in class _1__ · at home _2__ · total _3__

## What I built and how to run it

The step 02 notes server, now with all three MCP primitives:

- **Tools:** `list_notes`, `get_note`, `create_note` and `delete_note`, as in step 02.
- **Resources:** every note at `note://{id}`, listed in pages of 100 by `resources/list` and read with `resources/read`. Clients that listen are told when a note is created or deleted.
- **Prompt:** `summarize_notes`, with an optional `tag`. A tag is the note's category: customer, supplier, delivery, stock or general.

The notes are in their own Workers KV namespace, `learn-mcp-step-03-notes`. There is no sign-in yet, so anyone with the URL can read and delete the notes. Step 04 adds it. Use made-up notes only.

Run these from `step-03-resources-and-prompts/`, with Node.js 24.22.1 or later:

| Job | Command |
| --- | --- |
| Install the packages | `npm install` |
| Run it locally, at `http://localhost:5173/mcp` | `npm run dev` |
| Check the types | `npm run typecheck` |
| Run the tests | `npm test` |
| Create the notes storage (once), then put its ID in `cloudflare.config.ts` | `npx cf kv namespaces create --title learn-mcp-step-03-notes` |
| Deploy | `npm run deploy` |

In my own words:

## My decisions

- Why the prompt's `tag` is the note's category, or what I would choose instead:
- Anything Claude proposed that I changed or refused, and why:

## Watch the list-changed notification

With `npm run dev` running, open two Git Bash windows. The first holds a stream open:

```bash
curl -N http://localhost:5173/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: subscriptions/listen' \
  -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

It first prints `notifications/subscriptions/acknowledged`. The second creates a note:

```bash
curl http://localhost:5173/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: create_note' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Hello","body":"World"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

`notifications/resources/list_changed` then appears in the first window. Stop it with Ctrl+C.

**Who gets it.** The server keeps no sessions, so it can only write to a `subscriptions/listen` stream that is open now. The list of open streams is in the memory of one handler, in one running copy of the Worker. Cloudflare may run several copies, and a note created in one doesn't reach a stream held by another.

**Why that is fine here.** The notification is only a hint to list again. No note is lost without it: a client that missed it sees the new note the next time it lists, and `ttlMs` tells it to keep a saved list for 10 seconds at most. KV itself can take up to a minute to show a new note everywhere.

**In the tests.** The listen test calls the Worker directly, in one request context. Through the test runtime's own fetch, writing to another request's stream is refused ("Cannot perform I/O on behalf of a different request"). Two real HTTP requests work, against both `npm run dev` and the local production build.

## Why MCP prompts are rarely used today, and how a skill differs

A prompt waits in a menu until a person finds it and picks it. Many clients show prompts poorly or not at all, and people usually just say what they want. The model can't pick a prompt by itself, so the prompt doesn't help when someone types "what happened with our notes this week?".

| | MCP prompt | Skill served over MCP (step 10) |
| --- | --- | --- |
| **Who picks it** | A person, from a menu | The model, by matching the request to the skill's description |
| **When it loads** | When the person picks it | The description first, and the full text only when a task needs it |
| **What it holds** | Messages with a few text arguments | Instructions, which can point to more files |
| **Across clients** | Needs a prompt menu in the client | Needs no menu, and the person asks in their own words. The files are ordinary resources, so a client without skills support can still read them if it supports resources |

A prompt is still the better choice when a task must start only because a person chose it.

## Tool, resource or prompt?

| Feature | It is a | Why |
| --- | --- | --- |
| `list_notes` | Tool | The model needs it to find a note in the middle of a question. |
| `get_note` | Tool | The same: "What did we promise Hotel Lira?" must work with nothing attached. |
| `create_note` | Tool | It changes data. Reading a resource must never do that. |
| `delete_note` | Tool | It changes data, and `destructiveHint` lets the app ask first. |
| `note://{id}` | Resource | Fixed, read-only text that a person attaches on purpose, such as an account's notes. |
| `summarize_notes` | Prompt | A person starts the same task again and again, with one choice to make. |

**Should anything move?** Nothing now. `get_note` and `note://{id}` give the same text on purpose: the model chooses one, and the person or app chooses the other. A client that shows only tools still reaches every note. `summarize_notes` should become a skill in step 10, so that it also works when someone asks in their own words.

## How ChatGPT and Claude show resources and prompts today

Tested on 30 December 2026, against the deployed server.

| Client | Tools | Prompt | Notes as resources | Evidence |
| --- | --- | --- | --- | --- |
| Claude | Work | Works: **+ > Plugins > Summarize my notes**. With the tag `customer`, it summarized Hotel Lira and left out the Karachi truck. | The **+** menu showed no notes to attach. | `claude.png` |
| ChatGPT | Work: it answered "What did Hotel Lira order?" and summarized the customer notes. | I couldn't pick it. | I couldn't attach a note. | `chatgpt.png` |
| MCP Inspector (command line) | Not tested here | Not tested here | Work: `resources/read` returned the text of the Hotel Lira note. | `inspector.png` |

ChatGPT could still reach the notes because `list_notes` and `get_note` are also tools.

## Practice

Practice: 1 A, 2 C, 3 B, 4 A, 5 C, 6 D, 7 B, 8 C, 9 A, 10 A, 11 B, 12 D, 13 B, 14 D, 15 D

## Reflection

- What I learned: I learned how and why we create MCP resources and prompts. Resources are used to store information at a fixed address so the AI can access specific details without searching or guessing. Prompts are reusable instructions for common tasks, helping users save time instead of writing the same instructions repeatedly.
- What was hard, and how I got past it: i expected to attach a note in Claude and ChatGPT, and found out that i couldn't
- What I will learn next on my own: My next step is Step 04, where i can adds sign-in, because right now anyone with your URL can read your notes
 