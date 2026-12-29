# One tool, designed badly and well

Both versions delete a note. The bad one is in `src/bad-example.ts` and is never registered, so no app can call it. The good one is `delete_note` in `src/tools.ts`.

## What the model sees

| | Bad | Good |
| --- | --- | --- |
| **Name** | `process` | `delete_note` |
| **Description** | none | What it does, that it can't be undone, when to use it, and that `list_notes` gives the ID |
| **Input** | `data`: anything | `id`: text that must match `note_` and 12 characters, with an example |
| **Annotations** | none | Not read-only, destructive, safe to repeat |
| **Result** | always `ok` | The ID and title of the deleted note, or an error with a next step |

## The same request, run on both

The user says "delete my note about the Karachi delivery", and the model sends the title instead of the ID.

| | Reply | Note deleted? |
| --- | --- | --- |
| `process` with the title | `ok` | **No**, but the model will tell the user that it is |
| `delete_note` with the title | "A note ID looks like note_1a2b3c4d5e6f. Use list_notes to find it." | No, and the model knows what to do next |

`process` also answers `ok` to `{ "data": { "id": "note_..." } }`, a sensible guess, and deletes nothing.

## Why the good one is called correctly more often

1. **It can be found.** Some apps search tool names and descriptions for the user's words. "Delete" and "note" are both in `delete_note`. Neither is in `process`.
2. **It can be chosen.** With no description, the model has to guess what `process` does, so it may skip it, or call it for something else.
3. **It can be filled in.** The pattern and example show what an ID looks like. `data` gives no clue, so the model guesses.
4. **Mistakes can be corrected.** A wrong call gets an error with a next step. `ok` hides the mistake.
5. **The app knows the risk.** `destructiveHint` tells the app that this call deletes data, so it can ask the user first.

## What this doesn't prove

The replies above come from running both tools. How often a model picks each one was not measured: that part is reasoning. Testing the real tools in Claude and ChatGPT is the next instruction, and step 17 adds automated evals.
