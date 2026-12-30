// Every question about who belongs to which company, and with which role, is
// answered here, from the sign-in database.

export type Role = "admin" | "member";

/** Who is calling. It is built from a verified token, never from a tool's input. */
export interface Caller {
	userId: string;
	orgId: string;
	orgName: string;
	role: Role;
}

export interface Company {
	id: string;
	name: string;
	role: Role;
}

export interface Member {
	name: string;
	email: string;
	role: Role;
}

// Better Auth stores several roles as "admin,member". Anything unknown counts as
// member, so a mistake in the data never gives more rights.
const toRole = (stored: string): Role => (stored.split(",").includes("admin") ? "admin" : "member");

/** The companies a user belongs to now, the oldest membership first. */
export async function listCompanies(db: D1Database, userId: string): Promise<Company[]> {
	const { results } = await db
		.prepare(
			`SELECT organization.id, organization.name, member.role
			 FROM member JOIN organization ON organization.id = member.organizationId
			 WHERE member.userId = ? ORDER BY member.createdAt, member.id`,
		)
		.bind(userId)
		.all<{ id: string; name: string; role: string }>();
	return results.map((row) => ({ ...row, role: toRole(row.role) }));
}

/** The user's membership of one company now, or null if there is none. */
export async function findCompany(db: D1Database, userId: string, orgId: string): Promise<Company | null> {
	const row = await db
		.prepare(
			`SELECT organization.id, organization.name, member.role
			 FROM member JOIN organization ON organization.id = member.organizationId
			 WHERE member.userId = ? AND member.organizationId = ?`,
		)
		.bind(userId, orgId)
		.first<{ id: string; name: string; role: string }>();
	return row && { ...row, role: toRole(row.role) };
}

/** Everyone in one company. A company has at most 100 members (see auth.ts). */
export async function listMembers(db: D1Database, orgId: string): Promise<Member[]> {
	const { results } = await db
		.prepare(
			`SELECT user.name, user.email, member.role
			 FROM member JOIN user ON user.id = member.userId
			 WHERE member.organizationId = ? ORDER BY user.name, user.email LIMIT 100`,
		)
		.bind(orgId)
		.all<{ name: string; email: string; role: string }>();
	return results.map((row) => ({ ...row, role: toRole(row.role) }));
}

/** Creates a company with the user as its admin, once per user, and returns the user's first company. */
export async function ensureCompany(db: D1Database, userId: string): Promise<string | undefined> {
	const [first] = await listCompanies(db, userId);
	if (first) return first.id;
	const orgId = crypto.randomUUID();
	const now = new Date().toISOString();
	try {
		// A batch is all or nothing. The slug is unique, so if the user's personal
		// company already exists, nothing is added. That covers two first sign-ins at
		// once, and a person who was removed from their own company stays out of it.
		await db.batch([
			db
				.prepare(
					`INSERT INTO organization (id, name, slug, createdAt)
					 SELECT ?, name || '''s company', 'personal-' || id, ? FROM user WHERE id = ?`,
				)
				.bind(orgId, now, userId),
			db
				.prepare("INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, 'admin', ?)")
				.bind(crypto.randomUUID(), orgId, userId, now),
		]);
	} catch (error) {
		if (!String(error).includes("UNIQUE")) throw error;
	}
	return (await listCompanies(db, userId))[0]?.id;
}
