import { requireMcpAuth } from "@better-auth/mcp";
import { createAuth, mcpResource, NOTES_SCOPE } from "./auth.ts";
import { type Caller, findCompany } from "./company.ts";
import { handlePage } from "./pages.ts";
import { mcpHandlerFor } from "./server.ts";

/** A 401 tells the app to renew its access or to send the person to sign in again. */
function signInAgain(env: Env, reason: string): Response {
	return Response.json(
		{ jsonrpc: "2.0", error: { code: -32000, message: reason }, id: null },
		{
			status: 401,
			headers: {
				"www-authenticate": `Bearer error="invalid_token", error_description="${reason}", resource_metadata="${env.BETTER_AUTH_URL}/.well-known/oauth-protected-resource/mcp"`,
			},
		},
	);
}

/** Answers /mcp, but only with a token that this server made for this address. */
function handleMcp(request: Request, env: Env): Promise<Response> {
	// This checks the signature, issuer, audience, end time and scope. Without a good
	// token it answers 401 and says where the sign-in is.
	const guard = requireMcpAuth(
		createAuth(env),
		async (_request, claims) => {
			const { sub: userId, org_id: orgId, azp } = claims;
			if (typeof userId !== "string" || typeof orgId !== "string") return signInAgain(env, "The token names no company");
			// The token says who and which company. Whether that is still true, and with
			// which role, comes from the database on every call. So a person who is
			// removed or gets another role notices it at the next call.
			const company = await findCompany(env.AUTH_DB, userId, orgId);
			if (!company) return signInAgain(env, "You are no longer a member of this company");
			const caller: Caller = { userId, orgId, orgName: company.name, role: company.role };
			return mcpHandlerFor(caller).fetch(request, {
				authInfo: { token: "", clientId: String(azp), scopes: [NOTES_SCOPE], extra: { caller } },
			});
		},
		{ resource: mcpResource(env), requiredScopes: [NOTES_SCOPE] },
	);
	return guard(request);
}

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		if (pathname === "/mcp") return handleMcp(request, env);
		// Sign-in, tokens and keys, and the discovery documents that apps look for.
		if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) return createAuth(env).handler(request);
		return (await handlePage(request, env)) ?? new Response("Not Found", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
