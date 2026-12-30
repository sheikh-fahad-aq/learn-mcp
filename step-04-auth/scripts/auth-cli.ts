// Only for "npm run auth:generate", which writes the database tables that Better
// Auth's options need. It uses an empty database in memory, and nothing online.
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createAuth } from "../src/auth.ts";

export const auth = createAuth({
	// Better Auth accepts both databases. Only this script uses a local one.
	AUTH_DB: new DatabaseSync(":memory:") as unknown as D1Database,
	BETTER_AUTH_URL: "http://localhost:5173",
	BETTER_AUTH_SECRET: randomBytes(32).toString("base64"),
});
