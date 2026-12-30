import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { inject } from "vitest";

declare module "vitest" {
	interface ProvidedContext {
		migrations: D1Migration[];
	}
}

// Each test file starts with the same empty tables that the real database has.
await applyD1Migrations(env.AUTH_DB, inject("migrations"));
