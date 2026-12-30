import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchClientMetadata } from "../src/client-metadata.ts";
import { askAs, callToolAs, post } from "./client.ts";
import { authorizeUrl, BASE, Browser, connect, emailOf, redeem, refresh, registerApp, REDIRECT, RESOURCE, signUp } from "./sign-in.ts";

let app: string;
let admin: Browser;
let member: Browser;
let adminToken: string;
let memberToken: string;
let outsiderToken: string;

/** An admin invites a person by email, and that person accepts. */
async function invite(inviter: Browser, guest: Browser, guestName: string, role = "member") {
	const { session } = await (await inviter.fetch("/api/auth/get-session")).json<any>();
	const { id } = await inviter.post("/organization/invite-member", {
		email: emailOf(guestName),
		role,
		organizationId: session.activeOrganizationId,
	});
	await guest.post("/organization/accept-invitation", { invitationId: id });
	return session.activeOrganizationId as string;
}

const claimsOf = (token: string) => JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));

// Farah is the admin of her company, and Musa is a member of it. Omar has
// nothing to do with them: he is the admin of his own company.
beforeAll(async () => {
	app = await registerApp();
	admin = await signUp("Farah");
	member = await signUp("Musa");
	await invite(admin, member, "Musa");
	adminToken = (await connect(admin, app)).accessToken;
	memberToken = (await connect(member, app, "Farah's company")).accessToken;
	outsiderToken = (await connect(await signUp("Omar"), app)).accessToken;
});

describe("without a good token", () => {
	it.each([undefined, "not-a-token"])("/mcp answers 401 and says where to sign in (token: %s)", async (token) => {
		const response = await post(token, "tools/list", {}, 1, "2026-07-28");
		expect(response.status).toBe(401);
		const challenge = response.headers.get("www-authenticate")!;
		expect(challenge).toContain('scope="notes"');
		// Follow the trail that Claude and ChatGPT follow.
		const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)![1]!;
		const resource = await (await exports.default.fetch(metadataUrl)).json<any>();
		expect(resource).toMatchObject({ resource: RESOURCE, authorization_servers: [`${BASE}/api/auth`], scopes_supported: ["notes"] });
		const server = await (await exports.default.fetch(`${BASE}/.well-known/oauth-authorization-server/api/auth`)).json<any>();
		expect(server).toMatchObject({
			issuer: `${BASE}/api/auth`,
			// Claude needs both of these before it uses its metadata document.
			client_id_metadata_document_supported: true,
			token_endpoint_auth_methods_supported: expect.arrayContaining(["none"]),
			registration_endpoint: `${BASE}/api/auth/oauth2/register`,
			code_challenge_methods_supported: ["S256"],
			grant_types_supported: ["authorization_code", "refresh_token"],
		});
	});

	it("refuses a real token that somebody has changed", async () => {
		const [head, , signature] = memberToken.split(".");
		const changed = btoa(JSON.stringify({ ...claimsOf(memberToken), org_id: claimsOf(outsiderToken).org_id })).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
		expect((await post(`${head}.${changed}.${signature}`, "tools/list", {}, 1, "2026-07-28")).status).toBe(401);
	});

	it("refuses a real token once it is too old", async () => {
		vi.useFakeTimers({ now: Date.now() + 11 * 60_000, toFake: ["Date"] });
		const { status } = await post(memberToken, "tools/list", {}, 1, "2026-07-28");
		vi.useRealTimers();
		expect(status).toBe(401);
	});

	it("doesn't take a browser's cookie instead of a token", async () => {
		const response = await admin.fetch("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
		expect(response.status).toBe(401);
	});

	it("makes no token for another server", async () => {
		const location = (await admin.fetch(await authorizeUrl(app, { resource: "https://other.example/mcp" }))).headers.get("location")!;
		expect(new URL(location).searchParams.get("error")).toBe("invalid_target");
	});
});

describe("one person's notes", () => {
	let id: string;
	beforeAll(async () => {
		id = (await callToolAs(adminToken, "create_note", { title: "Farah's plan", body: "Raise the price" })).result.structuredContent!.id;
	});

	it("are stored under the company and the person", async () => {
		const { sub, org_id } = claimsOf(adminToken);
		const { keys } = await env.NOTES.list();
		expect(keys.map((key) => key.name)).toContain(`org:${org_id}:user:${sub}:note:${id}`);
	});

	// A colleague in the same company, and a person in another one.
	it.each([["a colleague", () => memberToken], ["another company", () => outsiderToken]])("can't be read, listed or deleted by %s", async (_who, token) => {
		const read = (await callToolAs(token(), "get_note", { id })).result;
		expect(read.isError).toBe(true);
		expect(read.content[0]!.text).toContain("No note has the ID");
		expect((await callToolAs(token(), "delete_note", { id })).result.isError).toBe(true);
		expect((await askAs(token(), "resources/read", { uri: `note://${id}` })).error.message.toLowerCase()).toContain("not found");
		expect(JSON.stringify((await callToolAs(token(), "list_notes", { limit: 50 })).result)).not.toContain(id);
		expect(JSON.stringify(await askAs(token(), "resources/list"))).not.toContain(id);
		// It is still there for its owner.
		expect((await callToolAs(adminToken, "get_note", { id })).result.structuredContent?.body).toBe("Raise the price");
	});

	it("can't be reached with another person's page cursor", async () => {
		await callToolAs(adminToken, "create_note", { title: "Second", body: "x" });
		const cursor = (await callToolAs(adminToken, "list_notes", { limit: 1 })).result.structuredContent!.next_cursor;
		expect(cursor).toBeTruthy();
		expect(JSON.stringify((await callToolAs(outsiderToken, "list_notes", { cursor })).result)).not.toContain("note_");
	});

	it("can't be asked for with a company or a user as input", async () => {
		const { tools } = (await askAs(memberToken, "tools/list")).result;
		for (const tool of tools) expect(Object.keys(tool.inputSchema.properties ?? {}).join()).not.toMatch(/org|company|user/i);
	});
});

describe("list_company_members", () => {
	it("shows an admin the members of their own company only", async () => {
		const { result } = await callToolAs(adminToken, "list_company_members");
		expect(result.structuredContent).toEqual({
			company: "Farah's company",
			members: [
				{ name: "Farah", email: "farah@example.com", role: "admin" },
				{ name: "Musa", email: "musa@example.com", role: "member" },
			],
		});
	});

	it("refuses a member, and says who can help", async () => {
		const { result } = await callToolAs(memberToken, "list_company_members");
		expect(result.isError).toBe(true);
		expect(result.content[0]!.text).toMatch(/403.*only an admin of Farah's company.*ask an admin/i);
		expect(JSON.stringify(result)).not.toContain("farah@example.com");
	});
});

describe("companies and roles", () => {
	it("gives a new person one company of their own, also after a second sign-in", async () => {
		const browser = await signUp("Sana");
		await browser.post("/sign-in/email", { email: emailOf("Sana"), password: "correct horse" });
		const { accessToken } = await connect(browser, app);
		const { result } = await callToolAs(accessToken, "list_company_members");
		expect(result.structuredContent).toEqual({ company: "Sana's company", members: [{ name: "Sana", email: "sana@example.com", role: "admin" }] });
		const { results } = await env.AUTH_DB.prepare("SELECT 1 FROM organization WHERE name = ?").bind("Sana's company").all();
		expect(results).toHaveLength(1);
	});

	it("keeps a person's notes in two companies apart", async () => {
		const own = (await connect(member, app, "Musa's company")).accessToken;
		await callToolAs(own, "create_note", { title: "Private to Musa's company", body: "x" });
		expect(JSON.stringify((await callToolAs(memberToken, "list_notes")).result)).not.toContain("Private to Musa");
		expect((await callToolAs(own, "list_company_members")).result.structuredContent?.company).toBe("Musa's company");
	});

	it("uses a new role at the next call, and stops at once when a person is removed", async () => {
		const guest = await signUp("Hira");
		const orgId = await invite(admin, guest, "Hira", "admin");
		const { accessToken, refreshToken } = await connect(guest, app, "Farah's company");
		const allowed = async () => !(await callToolAs(accessToken, "list_company_members")).result.isError;
		expect(await allowed()).toBe(true);

		const members = (await (await admin.fetch(`/api/auth/organization/list-members?organizationId=${orgId}`)).json<any>()).members;
		const memberId = members.find((item: any) => item.user.email === emailOf("Hira")).id;
		await admin.post("/organization/update-member-role", { memberId, role: "member", organizationId: orgId });
		expect(await allowed()).toBe(false);

		await admin.post("/organization/remove-member", { memberIdOrEmail: memberId, organizationId: orgId });
		const response = await post(accessToken, "tools/list", {}, 1, "2026-07-28");
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
		// Nor can the app get a new token for that company.
		const renewed = await refresh(app, refreshToken);
		expect(renewed.status).toBe(400);
		expect(renewed.body.error).toBe("invalid_grant");
	});

	it("doesn't let a member invite people, or anybody use an invitation for another email", async () => {
		const invitation = { email: "someone@example.com", role: "member", organizationId: claimsOf(adminToken).org_id };
		await expect(member.post("/organization/invite-member", invitation)).rejects.toThrow("403");
		const { id } = await admin.post("/organization/invite-member", invitation);
		await expect((await signUp("Zain")).post("/organization/accept-invitation", { invitationId: id })).rejects.toThrow("403");
	});
});

describe("signing in", () => {
	it("goes from sign-in to consent, and asks before it gives a code", async () => {
		const person = new Browser();
		const location = (await person.fetch(await authorizeUrl(app))).headers.get("location")!;
		expect(location).toMatch(/^\/sign-in\?/);
		expect(await (await person.fetch(location)).text()).toContain("Create account");
		const { url } = await person.post("/sign-up/email", {
			name: "Ayesha", email: emailOf("Ayesha"), password: "correct horse", oauth_query: location.split("?")[1],
		});
		expect(url).toMatch(/\/consent\?/);
		const page = await (await person.fetch(url)).text();
		for (const text of ["Connect Test app?", "ayesha@example.com", "Ayesha&#39;s company", "app.example", "registered itself"]) expect(page).toContain(text);

		const denied = await person.post("/oauth2/consent", { accept: false, oauth_query: url.split("?")[1] });
		expect(denied.url).toContain("error=access_denied");
		expect(denied.url).not.toContain("code=");
	});

	it("refuses a changed sign-in request", async () => {
		const location = (await admin.fetch(await authorizeUrl(await registerApp()))).headers.get("location")!;
		await expect(
			admin.post("/oauth2/consent", { accept: true, oauth_query: location.split("?")[1]!.replace("app.example", "evil.example") }),
		).rejects.toThrow("invalid_signature");
	});

	it("refuses an address that the app didn't register", async () => {
		for (const redirect_uri of ["https://evil.example/callback", `${REDIRECT}/more`, `${REDIRECT}?x=1`]) {
			const location = (await admin.fetch(await authorizeUrl(app, { redirect_uri }))).headers.get("location")!;
			expect(location).toContain("invalid_redirect");
			expect(new URL(location, BASE).origin).toBe(BASE);
		}
	});

	it("refuses a request without PKCE", async () => {
		const location = (await admin.fetch((await authorizeUrl(app)).replace(/&code_challenge=[^&]+/, ""))).headers.get("location")!;
		expect(new URL(location).searchParams.get("error")).toBe("invalid_request");
	});

	it("uses a code only once, and changes the refresh token every time", async () => {
		const { code, refreshToken } = await connect(await signUp("Iqra"), app);
		expect((await redeem(app, code)).body.error).toBe("invalid_grant");
		const other = await connect(await signUp("Junaid"), app);
		const renewed = await refresh(app, other.refreshToken);
		expect(renewed.status).toBe(200);
		expect(renewed.body.refresh_token).not.toBe(other.refreshToken);
		expect(claimsOf(renewed.body.access_token).org_id).toBe(claimsOf(other.accessToken).org_id);
		expect(refreshToken).toBeTruthy();
	});

	it("gives no token to an app without a person", async () => {
		const response = await new Browser().fetch("/api/auth/oauth2/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: `grant_type=client_credentials&client_id=${encodeURIComponent(app)}&resource=${encodeURIComponent(RESOURCE)}`,
		});
		expect(response.status).toBeGreaterThanOrEqual(400);
		expect((await admin.fetch("/api/auth/token")).status).toBe(404);
	});

	it("slows down password guessing", async () => {
		const guesser = new Browser();
		const statuses: number[] = [];
		for (let i = 0; i < 5; i++) {
			const response = await guesser.fetch("/api/auth/sign-in/email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email: emailOf("Farah"), password: `wrong guess ${i}` }),
			});
			statuses.push(response.status);
		}
		expect(statuses[0]).toBe(401);
		expect(statuses.at(-1)).toBe(429);
	});
});

describe("the pages", () => {
	it("can't be put in a frame, and keep the address away from other sites", async () => {
		const { headers } = await new Browser().fetch("/sign-in");
		expect(headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
		expect(headers.get("referrer-policy")).toBe("same-origin");
		expect(headers.get("cache-control")).toBe("no-store");
	});

	it("show a name as text, and never as HTML", async () => {
		const browser = new Browser();
		await browser.post("/sign-up/email", { name: "<script>alert(1)</script>", email: "html@example.com", password: "correct horse" });
		const text = await (await browser.fetch("/company")).text();
		expect(text).toContain("&lt;script&gt;alert(1)");
		expect(text).not.toContain("<script>alert(1)");
	});

	it("go on only to our own invitation page after a sign-in", async () => {
		for (const next of ["https://evil.example", "//evil.example", "/join?id=x&y=//evil.example"]) {
			const text = await (await new Browser().fetch(`/sign-in?next=${encodeURIComponent(next)}`)).text();
			expect(text).toContain('data-next="/company"');
			expect(text).not.toContain("evil.example");
		}
	});

	it("show the member list only to an admin", async () => {
		expect(await (await admin.fetch("/company")).text()).toContain("musa@example.com");
		expect(await (await member.fetch("/company")).text()).not.toContain("farah@example.com");
	});
});

describe("Client ID Metadata Documents", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});
	const CLAUDE = "https://claude.ai/oauth/mcp-oauth-client-metadata";
	const answer = (response: () => Response) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());

	it.each([301, 302, 303, 307, 308])("refuses a %i redirect", async (status) => {
		const fetch = answer(() => new Response(null, { status, headers: { location: "https://claude.ai/other" } }));
		await expect(fetchClientMetadata(CLAUDE)).rejects.toThrow("redirect");
		expect(fetch).toHaveBeenCalledOnce();
		expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: "manual" });
	});

	it("lets 304 Not Modified through, with the headers that asked for it", async () => {
		const fetch = answer(() => new Response(null, { status: 304, headers: { etag: '"1"' } }));
		const response = await fetchClientMetadata(CLAUDE, { headers: { "if-none-match": '"1"' } });
		expect(response.status).toBe(304);
		expect(new Headers(fetch.mock.calls[0]![1]!.headers).get("if-none-match")).toBe('"1"');
	});

	it.each(["https://evil.example/client.json", "http://claude.ai/x", "https://claude.ai.evil.example/x", "https://claude.ai:8443/x", "https://169.254.169.254/x"])(
		"never reads %s",
		async (url) => {
			const fetch = answer(() => new Response("{}"));
			await expect(fetchClientMetadata(url)).rejects.toThrow("trusted");
			// The sign-in stops too: no page, and no way back to the app.
			const response = await admin.fetch(await authorizeUrl(url));
			expect(response.headers.get("location") ?? "").not.toMatch(/consent|app\.example/);
			expect(await response.text() + response.headers.get("location")).toContain("invalid_client");
			expect(fetch).not.toHaveBeenCalled();
		},
	);

	it("lets Claude connect with its document, without registering", async () => {
		// The fields of Claude's real document that matter here.
		answer(() =>
			Response.json({
				client_id: CLAUDE,
				client_name: "Claude",
				client_uri: "https://claude.ai",
				redirect_uris: [REDIRECT],
				grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
				response_types: ["code"],
				token_endpoint_auth_method: "none",
			}),
		);
		const { accessToken, consentPage } = await connect(await signUp("Bilal"), CLAUDE);
		expect(consentPage).toContain("Its identity was checked with claude.ai");
		expect(consentPage).not.toContain("registered itself");
		expect((await askAs(accessToken, "tools/list")).result.tools).toHaveLength(5);
	});

	// ChatGPT signs its token request, and publishes the key that checks it.
	describe("ChatGPT", () => {
		const CHATGPT = "https://chatgpt.com/oauth/client.json";
		const KEYS = "https://chatgpt.com/oauth/jwks.json";
		const base64url = (data: ArrayBuffer | string) =>
			btoa(typeof data === "string" ? data : String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

		async function prove(signingKey: CryptoKey) {
			const now = Math.floor(Date.now() / 1000);
			const text = [
				{ alg: "RS256", typ: "JWT", kid: "test" },
				{ iss: CHATGPT, sub: CHATGPT, aud: `${BASE}/api/auth/oauth2/token`, jti: crypto.randomUUID(), iat: now, exp: now + 60 },
			].map((part) => base64url(JSON.stringify(part))).join(".");
			const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, new TextEncoder().encode(text));
			return {
				client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
				client_assertion: `${text}.${base64url(signature)}`,
			};
		}
		const makeKeys = () =>
			crypto.subtle.generateKey(
				{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
				true,
				["sign", "verify"],
			) as Promise<CryptoKeyPair>;

		let keys: CryptoKeyPair;
		beforeAll(async () => {
			keys = await makeKeys();
		});
		async function serveChatGpt() {
			const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
			vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
				const url = input instanceof Request ? input.url : String(input);
				if (url === KEYS) return Response.json({ keys: [{ ...(jwk as object), kid: "test", alg: "RS256", use: "sig" }] });
				return Response.json({
					client_id: CHATGPT,
					client_name: "ChatGPT",
					client_uri: "https://chatgpt.com/",
					redirect_uris: [REDIRECT],
					grant_types: ["authorization_code", "refresh_token"],
					response_types: ["code"],
					token_endpoint_auth_method: "private_key_jwt",
					token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
					token_endpoint_auth_signing_alg: "RS256",
					jwks_uri: KEYS,
				});
			});
		}

		it("connects with its own signature", async () => {
			await serveChatGpt();
			const { accessToken, consentPage } = await connect(await signUp("Dania"), CHATGPT, undefined, await prove(keys.privateKey));
			expect(consentPage).toContain("Its identity was checked with chatgpt.com");
			expect((await askAs(accessToken, "tools/list")).result.tools).toHaveLength(5);
		});

		it("gets no token when the signature is missing or somebody else's", async () => {
			await serveChatGpt();
			await expect(connect(await signUp("Elif"), CHATGPT)).rejects.toThrow("invalid_client");
			await expect(connect(await signUp("Hamza"), CHATGPT, undefined, await prove((await makeKeys()).privateKey))).rejects.toThrow("invalid_client");
		});
	});
});
