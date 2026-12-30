import { env, exports } from "cloudflare:workers";

// Does what a browser and an AI app do together when a person connects the app.

export const BASE = env.BETTER_AUTH_URL;
export const RESOURCE = `${BASE}/mcp`;
export const REDIRECT = "https://app.example/callback";

let addresses = 0;

/** One person's browser. It keeps cookies, and has its own IP address, so tests don't share a rate limit. */
export class Browser {
	#cookies = new Map<string, string>();
	readonly ip = `203.0.113.${++addresses}`;

	async fetch(path: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers);
		headers.set("cookie", [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; "));
		headers.set("cf-connecting-ip", this.ip);
		if (init.method === "POST") headers.set("origin", BASE);
		const response = await exports.default.fetch(new Request(new URL(path, BASE), { ...init, headers, redirect: "manual" }));
		for (const cookie of response.headers.getSetCookie()) {
			const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
			this.#cookies.set(name!, value!);
		}
		return response;
	}

	/** Calls Better Auth the way our pages do. */
	async post(path: string, body: unknown): Promise<any> {
		const response = await this.fetch(`/api/auth${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		const reply = await response.json();
		if (!response.ok) throw new Error(`${path} ${response.status}: ${JSON.stringify(reply)}`);
		return reply;
	}
}

/** Creates an account and signs it in. */
export async function signUp(name: string): Promise<Browser> {
	const browser = new Browser();
	await browser.post("/sign-up/email", { name, email: emailOf(name), password: "correct horse" });
	return browser;
}

export const emailOf = (name: string) => `${name.toLowerCase()}@example.com`;

/** Registers an app, and returns its client ID. */
export async function registerApp(): Promise<string> {
	const app = await new Browser().post("/oauth2/register", {
		client_name: "Test app",
		redirect_uris: [REDIRECT],
		token_endpoint_auth_method: "none",
		grant_types: ["authorization_code", "refresh_token"],
		response_types: ["code"],
	});
	return app.client_id;
}

const VERIFIER = "a-verifier-that-is-long-enough-for-the-pkce-rules-0123456789";

export async function authorizeUrl(clientId: string, changes: Record<string, string> = {}): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
	const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
	return `/api/auth/oauth2/authorize?${new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: REDIRECT,
		scope: "notes offline_access",
		state: "some-state",
		resource: RESOURCE,
		code_challenge: challenge,
		code_challenge_method: "S256",
		...changes,
	})}`;
}

export async function token(fields: Record<string, string>): Promise<{ status: number; body: any }> {
	const response = await new Browser().fetch("/api/auth/oauth2/token", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(fields).toString(),
	});
	return { status: response.status, body: await response.json() };
}

/** Changes a code into tokens. Some apps add a signature of their own, in proof. */
export function redeem(clientId: string, code: string, proof: Record<string, string> = {}) {
	return token({ ...proof, grant_type: "authorization_code", client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: VERIFIER, resource: RESOURCE });
}

export function refresh(clientId: string, refreshToken: string) {
	return token({ grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken, resource: RESOURCE });
}

const queryOf = (url: string) => new URL(url, BASE).search.slice(1);

/** Connects an app for a signed-in person, all the way to its tokens. */
export async function connect(browser: Browser, clientId: string, companyName?: string, proof?: Record<string, string>) {
	let next = (await browser.fetch(await authorizeUrl(clientId))).headers.get("location")!;
	if (new URL(next, BASE).pathname === "/choose-company") {
		const text = await (await browser.fetch(next)).text();
		const choices = [...text.matchAll(/data-id="([^"]+)">([^(]+) \(/g)];
		const id = choices.find(([, , name]) => name === companyName?.replace("'", "&#39;"))?.[1];
		if (!id) throw new Error(`No company ${companyName} in ${choices.map((choice) => choice[2])}`);
		await browser.post("/organization/set-active", { organizationId: id });
		next = (await browser.post("/oauth2/continue", { postLogin: true, oauth_query: queryOf(next) })).url;
	}
	let consentPage = "";
	if (new URL(next, BASE).pathname === "/consent") {
		consentPage = await (await browser.fetch(next)).text();
		next = (await browser.post("/oauth2/consent", { accept: true, oauth_query: queryOf(next) })).url;
	}
	const code = new URL(next).searchParams.get("code");
	if (!code) throw new Error(`No code in ${next}`);
	const { status, body } = await redeem(clientId, code, proof);
	if (status !== 200) throw new Error(JSON.stringify(body));
	return { accessToken: body.access_token as string, refreshToken: body.refresh_token as string, code, consentPage };
}
