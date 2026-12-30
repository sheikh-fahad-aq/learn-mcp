// The smallest safe way to build a page: every value is escaped, because names
// come from people and from apps, and could contain HTML.

export class Html {
	constructor(readonly text: string) {}
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function render(value: string | Html | Html[]): string {
	if (value instanceof Html) return value.text;
	if (Array.isArray(value)) return value.map((item) => item.text).join("");
	return value.replace(/[&<>"']/g, (character) => ESCAPES[character]!);
}

export function html(parts: TemplateStringsArray, ...values: (string | Html | Html[])[]): Html {
	return new Html(parts.reduce((text, part, i) => text + render(values[i - 1]!) + part));
}

const STYLE = `
body { font: 16px/1.5 system-ui, sans-serif; color: #1c1c1c; background: #f6f6f4; margin: 0; padding: 2rem 1rem; }
main { max-width: 26rem; margin: auto; padding: 1.5rem 2rem 2rem; background: #fff; border: 1px solid #ddd; border-radius: 12px; }
h1 { font-size: 1.4rem; } label { display: block; margin: .75rem 0; }
input, select { box-sizing: border-box; width: 100%; padding: .5rem; font: inherit; border: 1px solid #888; border-radius: 6px; }
button { padding: .55rem 1rem; font: inherit; border: 1px solid #1f5f4a; border-radius: 6px; background: #1f5f4a; color: #fff; cursor: pointer; }
button.quiet { background: none; color: #1f5f4a; } button:disabled { opacity: .5; }
.row { display: flex; gap: .5rem; flex-wrap: wrap; margin-top: 1rem; } .warning { background: #fff4d6; padding: .5rem .75rem; border-radius: 6px; }
#error { color: #a3180f; } code { overflow-wrap: anywhere; }`;

// Shared by every page. post() calls Better Auth on this same server, and run()
// shows an error on the page instead of losing it.
const HELPERS = `
const oauthQuery = location.search.slice(1);
async function post(path, body) {
	const response = await fetch("/api/auth" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const reply = await response.json().catch(() => null);
	if (!response.ok) throw new Error(reply?.message || reply?.error_description || (response.status === 429 ? "Too many tries. Wait a minute, then try again." : "Something went wrong. Start again from your AI app."));
	return reply;
}
async function run(work) {
	const buttons = document.querySelectorAll("button");
	document.querySelector("#error").textContent = "";
	buttons.forEach((button) => { button.disabled = true; });
	try { await work(); } catch (error) {
		document.querySelector("#error").textContent = error.message;
		buttons.forEach((button) => { button.disabled = false; });
	}
}
const onClick = (selector, work) => document.querySelectorAll(selector).forEach((item) => item.addEventListener("click", () => run(() => work(item))));
const onSubmit = (selector, work) => document.querySelectorAll(selector).forEach((form) => form.addEventListener("submit", (event) => { event.preventDefault(); run(() => work(Object.fromEntries(new FormData(form)), form)); }));
`;

/** Makes the full page. script is our own code: never put a value from outside in it. */
export function page(title: string, body: Html, script = "", status = 200): Response {
	const nonce = crypto.randomUUID();
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${render(title)} · Stockroom Notes</title><style nonce="${nonce}">${STYLE}</style></head>
<body><main><h1>${render(title)}</h1>${body.text}<p id="error" role="alert"></p></main>
<script nonce="${nonce}">${HELPERS}${script}</script></body></html>`,
		{
			status,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				// Only our own script runs, and no other site can put the consent page in a frame.
				"content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
				// The address holds the sign-in request, so other sites must not see it.
				"referrer-policy": "same-origin",
				"x-content-type-options": "nosniff",
			},
		},
	);
}
