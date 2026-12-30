import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { APIError, betterAuth, type BetterAuthOptions } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { fetchClientMetadata, isTrustedClientUrl } from "./client-metadata.ts";
import { ensureCompany, findCompany, listCompanies } from "./company.ts";

export interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_URL: string;
	BETTER_AUTH_SECRET: string;
}

/** What a token must allow before /mcp answers. The consent page explains it in words. */
export const NOTES_SCOPE = "notes";

/** The address that tokens are made for. It must be exactly the URL people add in Claude. */
export const mcpResource = (env: Pick<AuthEnv, "BETTER_AUTH_URL">) => `${env.BETTER_AUTH_URL}/mcp`;

/**
 * Builds Better Auth, which starts working at once. So call it once in each
 * request that needs it, and wait for its answer. A Worker can't reuse one
 * request's work in another: a shared or a forgotten instance makes later
 * requests hang.
 */
export function createAuth(env: AuthEnv) {
	const db = env.AUTH_DB;
	return betterAuth({
		appName: "Stockroom Notes",
		baseURL: env.BETTER_AUTH_URL,
		secret: env.BETTER_AUTH_SECRET,
		database: db,
		emailAndPassword: { enabled: true },
		// The jwt plugin's own /token would hand out tokens without a consent screen.
		disabledPaths: ["/token"],
		// Slows down password guessing. The counts are in D1, because a Worker has no
		// memory shared between requests. Cloudflare sets this header, so a caller can't fake it.
		rateLimit: { enabled: true, storage: "database" },
		advanced: {
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
			// Would compare all tables with the options again on every request. The tests
			// run on the tables from migrations/, so they notice a difference.
			database: { validateSchema: false },
		},
		databaseHooks: {
			session: {
				create: {
					// Runs at every sign-in. The first one also creates the personal company.
					before: async (session) => ({
						data: { ...session, activeOrganizationId: await ensureCompany(db, session.userId) },
					}),
				},
			},
		},
		plugins: [
			organization({
				roles: { admin: adminAc, member: memberAc },
				creatorRole: "admin",
				membershipLimit: 100,
				// Everybody gets one company at their first sign-in, and joins others by invitation.
				allowUserToCreateOrganization: false,
			}),
			// Signs access tokens, and publishes the public keys that check them. A
			// session token has the same signature, so don't also send it in a header.
			jwt({ disableSettingJwtHeader: true }),
			// The OAuth server for MCP: discovery, sign-in, consent and tokens.
			mcp({
				resource: mcpResource(env),
				loginPage: "/sign-in",
				consentPage: "/consent",
				// offline_access lets an app renew its access without a new sign-in.
				scopes: [NOTES_SCOPE, "offline_access"],
				// No client_credentials: every token must belong to a person.
				grantTypes: ["authorization_code", "refresh_token"],
				// Short, because a signed token can't be taken back before it ends.
				accessTokenExpiresIn: 600,
				// Better Auth is built per request, so remember that the resource is saved.
				resourceSeedScope: "process",
				// Between sign-in and consent: which company is this connection for?
				postLogin: {
					page: "/choose-company",
					shouldRedirect: async ({ user, session, isContinuation }) => {
						const companies = await listCompanies(db, user.id);
						const chosen = companies.some((company) => company.id === session.activeOrganizationId);
						return !chosen || (companies.length > 1 && !isContinuation);
					},
					// Better Auth keeps this ID with the consent, the code and the refresh token.
					consentReferenceId: async ({ user, session }) => {
						const orgId = session.activeOrganizationId;
						if (typeof orgId !== "string" || !(await findCompany(db, user.id, orgId))) {
							throw new APIError("FORBIDDEN", { message: "Choose one of your companies first." });
						}
						return orgId;
					},
				},
				// Runs for every new token, also a renewed one. No membership, no token.
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user || !referenceId || !(await findCompany(db, user.id, referenceId))) {
						throw new APIError("BAD_REQUEST", {
							error: "invalid_grant",
							error_description: "This user is no longer a member of the company. Sign in again.",
						});
					}
					return { org_id: referenceId };
				},
				// The older way for an app to introduce itself: it registers and gets an ID.
				// Claude and ChatGPT don't need it. It is here for apps not on the trusted list.
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				// Let an app on the user's own computer, such as the MCP Inspector, register.
				clientRegistrationDefaultApplicationType: "infer",
			}),
			// The preferred way: the app's ID is the address of its own description.
			cimd({
				fetchClientMetadataResource: fetchClientMetadata,
				isMetadataDocumentUrlAllowed: isTrustedClientUrl,
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	} satisfies BetterAuthOptions);
}
