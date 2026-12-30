// Claude and ChatGPT identify themselves with a Client ID Metadata Document: the
// client's ID is a web address, and our server reads the document at that address.

// A Worker can't choose the exact network address it connects to, as Better Auth
// asks of this code. So we only read documents from the apps this server is for.
// An app that isn't on this list can still register itself (see auth.ts).
const TRUSTED_HOSTS = new Set(["claude.ai", "chatgpt.com"]);

export function isTrustedClientUrl(url: string): boolean {
	const { protocol, host } = new URL(url);
	return protocol === "https:" && TRUSTED_HOSTS.has(host);
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Reads a client's document or its public keys, and never follows a redirect. */
export async function fetchClientMetadata(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const url = input instanceof Request ? input.url : String(input);
	if (!isTrustedClientUrl(url)) throw new TypeError("This client's address isn't on the list of trusted hosts");
	// "manual" hands us the redirect instead of following it. Workers don't have "error".
	const response = await fetch(input, { ...init, redirect: "manual" });
	// Name the redirects one by one: 304 Not Modified is also a 3xx status, and it
	// is the good answer when Better Auth asks whether a saved document changed.
	if (REDIRECTS.has(response.status)) {
		await response.body?.cancel();
		throw new TypeError("A client's document must not redirect");
	}
	return response;
}
