import { type AuthEnv, createAuth } from "./auth.ts";
import { type Company, listCompanies, listMembers } from "./company.ts";
import { html, page } from "./html.ts";

// The pages a person sees in the browser. They only show things and call Better
// Auth: every rule is checked again on the server when the call arrives.

const JOIN_PATH = /^\/join\?id=[\w-]{1,64}$/;

function signIn(url: URL): Response {
	// Only our own invitation page is a possible next page, never another site.
	const wanted = url.searchParams.get("next") ?? "";
	const next = JOIN_PATH.test(wanted) ? wanted : "/company";
	return page(
		"Sign in",
		html`<form id="sign-in" data-next="${next}">
			<label>Email <input name="email" type="email" autocomplete="email" required></label>
			<label>Password <input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
			<button>Sign in</button>
		</form>
		<details><summary>No account yet? Create one</summary>
			<form id="sign-up" data-next="${next}">
				<label>Name <input name="name" autocomplete="name" maxlength="80" required></label>
				<label>Email <input name="email" type="email" autocomplete="email" required></label>
				<label>Password, 8 characters or more <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
				<button>Create account</button>
			</form>
		</details>`,
		// When an app sent the person here, Better Auth answers with the next page of
		// that request. Otherwise the person came by themselves.
		`const enter = (path) => async (fields, form) => {
			const reply = await post(path, { ...fields, ...(new URLSearchParams(oauthQuery).has("sig") && { oauth_query: oauthQuery }) });
			location.assign(reply.redirect && reply.url ? reply.url : form.dataset.next);
		};
		onSubmit("#sign-in", enter("/sign-in/email"));
		onSubmit("#sign-up", enter("/sign-up/email"));`,
	);
}

function chooseCompany(companies: Company[]): Response {
	return page(
		"Which company?",
		html`<p>Your AI app will only see your notes in the company you choose. To change it later, disconnect the app and connect it again.</p>
		<div class="row">${companies.map(({ id, name, role }) => html`<button data-id="${id}">${name} (${role})</button>`)}</div>`,
		`onClick("[data-id]", async (button) => {
			await post("/organization/set-active", { organizationId: button.dataset.id });
			location.assign((await post("/oauth2/continue", { postLogin: true, oauth_query: oauthQuery })).url);
		});`,
	);
}

function consent(url: URL, clientName: string, email: string, company: Company): Response {
	const redirect = new URL(url.searchParams.get("redirect_uri") ?? "about:blank");
	const clientId = url.searchParams.get("client_id") ?? "";
	// A web address as ID was checked: the document is really on that site. Any
	// other app chose its own name, so the person should look at where it leads.
	const checked = URL.canParse(clientId) ? new URL(clientId).host : null;
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname);
	return page(
		`Connect ${clientName}?`,
		html`<p>You are signed in as <strong>${email}</strong>.</p>
		<p>In <strong>${company.name}</strong>, this app will be able to:</p>
		<ul>
			<li>read, create and delete <strong>your own</strong> notes</li>
			${company.role === "admin" ? html`<li>see the names, emails and roles of the company's members, because you are an admin</li>` : ""}
			<li>stay connected until you disconnect it</li>
		</ul>
		<p>It will send you back to <strong>${redirect.host || redirect.protocol}</strong>.
		${checked ? html`Its identity was checked with ${checked}.` : ""}</p>
		${checked ? "" : html`<p class="warning">This app registered itself, and nobody has checked its name. Continue only if you started this connection yourself.</p>`}
		${local ? html`<p class="warning">It runs on this computer. Continue only if you just opened it.</p>` : ""}
		<div class="row" data-company="${company.id}">
			<button id="allow">Allow</button><button id="deny" class="quiet">Don't allow</button>
			<button id="switch" class="quiet">Use another account</button>
		</div>`,
		// The company is set again before "Allow", so that the company on this page is
		// the one in the token, also when another tab has changed it since.
		`const { company } = document.querySelector("[data-company]").dataset;
		const answer = async (accept) => location.assign((await post("/oauth2/consent", { accept, oauth_query: oauthQuery })).url);
		onClick("#allow", async () => { await post("/organization/set-active", { organizationId: company }); await answer(true); });
		onClick("#deny", () => answer(false));
		onClick("#switch", async () => { await post("/sign-out", {}); location.assign("/sign-in" + location.search); });`,
	);
}

async function company(db: D1Database, email: string, companies: Company[]): Promise<Response> {
	const sections = await Promise.all(
		companies.map(async ({ id, name, role }) => {
			// The same rule as the list_company_members tool: only an admin sees the list.
			if (role !== "admin") return html`<h2>${name}</h2><p>You are a member.</p>`;
			const members = await listMembers(db, id);
			return html`<h2>${name}</h2><p>You are an admin.</p>
			<ul>${members.map((member) => html`<li>${member.name}, ${member.email} (${member.role})</li>`)}</ul>
			<form class="invite"><input type="hidden" name="organizationId" value="${id}">
				<label>Invite by email <input name="email" type="email" required></label>
				<label>Role <select name="role"><option>member</option><option>admin</option></select></label>
				<button>Make an invitation link</button>
			</form>`;
		}),
	);
	return page(
		"Your companies",
		html`<p>You are signed in as <strong>${email}</strong>.</p>${sections}
		<p id="link" class="warning" hidden></p>
		<div class="row"><button id="sign-out" class="quiet">Sign out</button></div>`,
		`onSubmit(".invite", async (fields) => {
			const { id } = await post("/organization/invite-member", fields);
			const link = document.querySelector("#link");
			link.textContent = "Send this link to " + fields.email + " yourself. It works for 48 hours: " + location.origin + "/join?id=" + id;
			link.hidden = false;
			document.querySelectorAll("button").forEach((button) => { button.disabled = false; });
		});
		onClick("#sign-out", async () => { await post("/sign-out", {}); location.assign("/sign-in"); });`,
	);
}

function join(url: URL, email: string): Response {
	return page(
		"Join a company",
		html`<p>You are signed in as <strong>${email}</strong>. The invitation must be for this email address.</p>
		<div class="row"><button id="join" data-id="${url.searchParams.get("id") ?? ""}">Join</button>
		<button id="switch" class="quiet">Use another account</button></div>`,
		`onClick("#join", async (button) => { await post("/organization/accept-invitation", { invitationId: button.dataset.id }); location.assign("/company"); });
		onClick("#switch", async () => { await post("/sign-out", {}); location.assign("/sign-in?next=" + encodeURIComponent(location.pathname + location.search)); });`,
	);
}

/** Answers a browser page, or returns null if there is no page at this address. */
export async function handlePage(request: Request, env: AuthEnv): Promise<Response | null> {
	const url = new URL(request.url);
	const paths = ["/", "/sign-in", "/choose-company", "/consent", "/company", "/join"];
	if (request.method !== "GET" || !paths.includes(url.pathname)) return null;
	const goTo = (location: string) => new Response(null, { status: 302, headers: { location } });
	if (url.pathname === "/") return goTo("/company");
	if (url.pathname === "/sign-in") return signIn(url);

	const auth = createAuth(env);
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) {
		const next = url.pathname + url.search;
		// Keep an app's sign-in request, or the invitation, for after the sign-in.
		return goTo(url.pathname === "/join" ? `/sign-in?next=${encodeURIComponent(next)}` : `/sign-in${url.search}`);
	}
	const { email, id: userId } = session.user;
	if (url.pathname === "/join") return join(url, email);
	const companies = await listCompanies(env.AUTH_DB, userId);
	if (url.pathname === "/company") return company(env.AUTH_DB, email, companies);
	if (url.pathname === "/choose-company") return chooseCompany(companies);

	const chosen = companies.find(({ id }) => id === session.session.activeOrganizationId);
	if (!chosen) return goTo(`/choose-company${url.search}`);
	const client = await auth.api
		.getOAuthClientPublic({ headers: request.headers, query: { client_id: url.searchParams.get("client_id") ?? "" } })
		.catch(() => null);
	if (!client || !URL.canParse(url.searchParams.get("redirect_uri") ?? "")) {
		return page("This link doesn't work", html`<p>Start again from your AI app.</p>`, "", 400);
	}
	return consent(url, client.client_name ?? "an app without a name", email, chosen);
}
