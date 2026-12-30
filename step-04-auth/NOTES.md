# Step 04 notes: Authorization with Better Auth and D1

Live server: https://learn-mcp-step-04.sheikh-fahad-aq-ai.workers.dev/mcp
Route: Semester edition / On my own / FDE Hackathon
Hours: in class _2__ · at home _4__ · total _6__
Defence video: https://drive.google.com/file/d/1qTRNxs-1s4Jd3wGhtaAQ-VhxoJWeXpez/view?usp=drive_link

## What I built and how to run it

The step 03 notes server, now behind sign-in.

- **Sign-in:** Better Auth with email and password. Its data is in the D1 database `learn-mcp-step-04-auth`.
- **Companies:** the first sign-in creates a personal company with the person as its admin. At `/company`, an admin sees the members and makes invitation links. A person in two companies chooses one when they connect an app.
- **Notes:** each person sees only their own. The key in Workers KV is `org:<orgId>:user:<userId>:note:<noteId>`.
- **New tool:** `list_company_members`, for admins only.

Run these from `step-04-auth/`, with Node.js 24.22.1 or later:

| Job | Command |
| --- | --- |
| Install the packages | `npm install` |
| Create the notes storage (once), then put its ID in `cloudflare.config.ts` | `npx cf kv namespaces create --title learn-mcp-step-04-notes` |
| Create the sign-in database (once), then put its ID in `cloudflare.config.ts` | `npx cf d1 create --name learn-mcp-step-04-auth` |
| Make the local secret (once) | `node -e "require('fs').writeFileSync('.dev.vars','BETTER_AUTH_SECRET='+require('crypto').randomBytes(32).toString('base64'))"` |
| Make a different one for the online server (once) | `node -e "require('fs').writeFileSync('.dev.vars.production','BETTER_AUTH_SECRET='+require('crypto').randomBytes(32).toString('base64'))"` |
| Create the tables on this computer | `npx cf d1 migrations apply 4396818d-1edb-4541-9dbf-b71a424bb9fc --local` |
| Create the tables online | `npx cf d1 migrations apply 4396818d-1edb-4541-9dbf-b71a424bb9fc` |
| Run it locally, at `http://localhost:5173/mcp` | `npm run dev` |
| Check the types | `npm run typecheck` |
| Run the tests | `npm test` |
| Deploy the first time, with the secret | `npm run deploy -- --secrets-file .dev.vars.production` |
| Deploy after that | `npm run deploy` |
| Change the online secret later, in my own terminal | `npx cf workers secrets update BETTER_AUTH_SECRET` |

In my own words:

## My decisions

- Why sign-in is by email and password, or what I would choose instead:
- One tenant-isolation decision I can defend:
- Anything Claude proposed that I changed or refused, and why:

## One tool call, from token to key

1. An app calls `/mcp` without a token. The server answers 401 and says where its sign-in is described.
2. The person signs in, chooses a company if they have more than one, and approves the app. The app gets a token for ten minutes, made for this server's address only.
3. The app calls `get_note` with the token. `handleMcp` in `src/index.ts` checks the signature, issuer, audience, end time and scope.
4. The token names the user and the company. `findCompany` in `src/company.ts` checks in D1 that the person is still a member, and with which role.
5. `createServer` gives this caller to every tool. No tool has a company or a user as input.
6. `prefixOf` in `src/notes.ts` builds the key from the caller. Another person's note ID gives "No note has the ID", because the key starts with my own company and user.

## Better Auth options

| Option | Why |
| --- | --- |
| `mcp()` | It is the OAuth server: discovery, sign-in, consent and tokens. `resource` is the address that tokens are made for. |
| `jwt()` | Signs the tokens and publishes the keys that check them. Its own `/token` address is off, because it skips consent. |
| `cimd()` | An app's ID is the address of its own description. We only read descriptions on `claude.ai` and `chatgpt.com`. |
| Dynamic Client Registration | The older way, kept for other apps such as the MCP Inspector. The consent page warns that nobody checked the app's name. |
| `organization()` | Companies, members, invitations, and the roles `admin` and `member`. |
| `postLogin` | Asks which company, and keeps the answer with the consent and the refresh token. |
| `customAccessTokenClaims` | Puts the company in each token. A person who was removed gets no new one. |
| `accessTokenExpiresIn: 600` | A signed token can't be taken back, so it is short. |
| `rateLimit` | Slows down password guessing. The counts are in D1, because requests share no memory. |
| `grantTypes` | No `client_credentials`, so every token belongs to a person. |

**How do Claude and ChatGPT introduce themselves?** By their documentation, both use a metadata document when the server says it reads them, as this one does. Claude's needs no signature. ChatGPT also signs its token request, and the server checks that with the key ChatGPT publishes. The tests play both. After connecting for real, look in the `oauthClient` table: a client ID that starts with `https://` came from a metadata document.

## Security review

| Checked | Result |
| --- | --- |
| Tokens | Tests refuse a missing, changed or expired token, and a token request for another server. |
| Redirect addresses | Only an exact match with a registered address. PKCE is required, and a code works once. |
| Secrets | Only `BETTER_AUTH_SECRET`. It is in `.dev.vars`, which git ignores, and in Cloudflare. |
| CORS | Turned off on `/mcp`, because Claude and ChatGPT call from their own servers. |
| Metadata documents | 301, 302, 303, 307 and 308 are refused, and 304 passes. There is a test for each. |
| Consent page | Shows the app, the account, the company and the return address. Other sites can't frame it. |

**Found and fixed**

- Step 03 had one notifier for everybody, so a new note would also have told other people's apps that something changed. Now each person in each company has their own.
- Opening the sign-in page started Better Auth without waiting for it, and in the tests every later request then hung. Now it only starts where its answer is needed.

**The checker's warning about `handlers` in `src/server.ts`:** this collection holds open listening streams, one handler for each person in each company. It holds no notes, and the role is read again on every call.

**Known limits**

- Emails aren't verified, because the server can't send email yet. Someone could sign up with an address that isn't theirs, so an invitation link should go only to the right person.
- There is no password reset, for the same reason.
- Cloudflare's free plan gives a request 10 ms of processor time, and checking a password takes longer. Cloudflare allows this now and then. If a sign-in fails with error 1102, this is why.

## Practice

Practice: Practice: 1 A, 2 A, 3 A, 4 B, 5 C, 6 A, 7 A, 8 A, 9 B, 10 C, 11 D, 12 D, 13 B, 14 B, 15 D

## Reflection

- What I learned: I learned how Better Auth handles user sign-in and how companies and roles are used to manage access .
- What was hard, and how I got past it: Understanding the OAuth connection between the client and the server was hard, but I worked through it step by step.
- What I will learn next on my own: My next step is Step 05, where I will learn to design a relational database.
