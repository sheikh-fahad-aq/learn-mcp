# Step 01 notes: Hello World, a minimal remote MCP server

Live server: https://learn-mcp-step-01.sheikh-fahad-aq-ai.workers.dev/mcp
Route: Semester edition / On my own / FDE Hackathon   (keep one)
Hours: in class _1_ · at home _1__ · total __2_

## What I built and how to run it

A remote MCP server on Cloudflare Workers with two read-only tools and no sign-in: `greet` (needs a `name`) and `get_time` (takes an optional IANA `timezone`).

Run these from `step-01-hello-world/`, with Node.js 24.22.1 or later:

| Job | Command |
| --- | --- |
| Install the packages | `npm install` |
| Run it locally, at `http://localhost:5173/mcp` | `npm run dev` |
| Check the types | `npm run typecheck` |
| Run the tests | `npm test` |
| Sign in to Cloudflare (once) | `npx cf auth login` |
| Deploy | `npm run deploy` |

In my own words:

## My decisions

- What `get_time` does without a timezone, or with an unknown one, and why:

## Practice

- Practice: 1 C, 2 A, 3 C, 4 C, 5 D, 6 A, 7 C, 8 A, 9 D, 10 D, 11 A, 12 A, 13 B, 14 B, 15 A

## Reflection

- What I learned: I have learned how to create mcp and connect mcp servers on Claude and chatgpt 
- What was hard, and how I got past it: claudeflare permission , which is allowed for this cf cli
- What I will learn next on my own: My next step is Step 02, where I will learn how to design good tools.
