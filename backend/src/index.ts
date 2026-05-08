import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { cors } from "hono/cors";
import { z } from "zod";
import bcrypt from "bcryptjs";

type Bindings = {
  DB: D1Database;
  RAW_BUCKET: R2Bucket;
  APP_DOMAIN?: string;
};

type User = {
  id: string;
  email: string;
  password_hash: string;
  role: "admin" | "user";
  status: "active" | "suspended" | "deleted";
};

const app = new Hono<{ Bindings: Bindings; Variables: { sessionUser: User } }>();
const SESSION_COOKIE = "ramstudio_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const nowIso = () => new Date().toISOString();
const randomId = () => crypto.randomUUID();
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
};
const json = (metadata: unknown) => JSON.stringify(metadata ?? {});
const getAllowedOrigin = (appDomain?: string) => (appDomain ? `https://${appDomain}` : "");

app.use("*", async (c, next) => {
  const origin = getAllowedOrigin(c.env.APP_DOMAIN);
  return cors({
    origin: origin || "*",
    credentials: true,
    allowHeaders: ["Content-Type"],
    allowMethods: ["GET", "POST", "OPTIONS"],
  })(c, next);
});

const getClientIp = (c: any) => c.req.header("CF-Connecting-IP") ?? "unknown";

async function getUserByEmail(db: D1Database, email: string): Promise<User | null> {
  return (await db.prepare("SELECT * FROM users WHERE email = ? LIMIT 1").bind(email.toLowerCase()).first()) as User | null;
}

async function createSession(c: any, user: User) {
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await c.env.DB.prepare(
    "INSERT INTO sessions (id,user_id,token_hash,expires_at,created_at,ip_address,user_agent) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(randomId(), user.id, tokenHash, expiresAt, nowIso(), getClientIp(c), c.req.header("user-agent") ?? "")
    .run();

  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
}

async function recordLoginAttempt(c: any, email: string, success: boolean) {
  await c.env.DB.prepare("INSERT INTO login_attempts (id,email,ip_address,success,created_at) VALUES (?,?,?,?,?)")
    .bind(randomId(), email.toLowerCase(), getClientIp(c), success ? 1 : 0, nowIso())
    .run();
}

async function enforceRateLimit(c: any, email: string) {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const row = (await c.env.DB.prepare(
    "SELECT COUNT(*) as count FROM login_attempts WHERE email = ? AND ip_address = ? AND success = 0 AND created_at >= ?",
  )
    .bind(email.toLowerCase(), getClientIp(c), oneHourAgo)
    .first()) as { count: number } | null;

  return (row?.count ?? 0) < 10;
}

async function audit(c: any, action: string, targetUserId: string | null, metadata: unknown) {
  const actor = c.get("sessionUser") as User;
  await c.env.DB.prepare(
    "INSERT INTO admin_audit_logs (id,admin_user_id,action,target_user_id,metadata,ip_address,created_at) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(randomId(), actor.id, action, targetUserId, json(metadata), getClientIp(c), nowIso())
    .run();
}

async function requireAuth(c: any, next: any) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: "Unauthorized" }, 401);
  const tokenHash = await sha256(token);
  const session = (await c.env.DB.prepare(
    "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? LIMIT 1",
  )
    .bind(tokenHash, nowIso())
    .first()) as User | null;

  if (!session || session.status !== "active") return c.json({ error: "Unauthorized" }, 401);
  c.set("sessionUser", session);
  await next();
}

async function requireAdmin(c: any, next: any) {
  const user = c.get("sessionUser") as User;
  if (user.role !== "admin") return c.json({ error: "Forbidden" }, 403);
  await next();
}

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(8) });
const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128).optional(),
});
const resetPasswordSchema = z.object({
  password: z.string().min(8).max(128).optional(),
});
const passwordSchema = z.object({ oldPassword: z.string().min(8), newPassword: z.string().min(8) });

async function handleLogin(c: any) {
  const body = loginSchema.safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Invalid payload" }, 400);

  if (!(await enforceRateLimit(c, body.data.email))) return c.json({ error: "Too many attempts" }, 429);

  const user = await getUserByEmail(c.env.DB, body.data.email);
  if (!user || user.status !== "active") {
    await recordLoginAttempt(c, body.data.email, false);
    return c.json({ error: "Invalid credentials" }, 401);
  }

  const ok = await bcrypt.compare(body.data.password, user.password_hash);
  await recordLoginAttempt(c, body.data.email, ok);
  if (!ok) return c.json({ error: "Invalid credentials" }, 401);

  await c.env.DB.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), user.id).run();
  await createSession(c, user);
  return c.json({ ok: true, role: user.role });
}

app.post("/auth/login", handleLogin);

app.post("/admin/login", handleLogin);

app.post("/auth/logout", requireAuth, async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const tokenHash = await sha256(token);
    await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/auth/me", requireAuth, async (c) => {
  const user = c.get("sessionUser") as User;
  return c.json({ id: user.id, email: user.email, role: user.role, status: user.status });
});

app.post("/auth/change-password", requireAuth, async (c) => {
  const body = passwordSchema.safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Invalid payload" }, 400);
  const user = c.get("sessionUser") as User;
  const ok = await bcrypt.compare(body.data.oldPassword, user.password_hash);
  if (!ok) return c.json({ error: "Invalid current password" }, 400);
  const hash = await bcrypt.hash(body.data.newPassword, 12);
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(hash, nowIso(), user.id).run();
  return c.json({ ok: true });
});

app.get("/me/inbox", requireAuth, async (c) => {
  const user = c.get("sessionUser") as User;
  const limit = Number(c.req.query("limit") ?? "20");
  const offset = Number(c.req.query("offset") ?? "0");
  const rows = await c.env.DB.prepare(
    "SELECT id,from_email,from_name,subject,snippet,body_text,received_at,is_read FROM messages WHERE user_id = ? AND is_deleted = 0 ORDER BY received_at DESC LIMIT ? OFFSET ?",
  )
    .bind(user.id, limit, offset)
    .all();
  return c.json(rows.results ?? []);
});

app.get("/me/messages/:id", requireAuth, async (c) => {
  const user = c.get("sessionUser") as User;
  const msg = await c.env.DB.prepare("SELECT * FROM messages WHERE id = ? AND user_id = ? LIMIT 1").bind(c.req.param("id"), user.id).first();
  if (!msg) return c.json({ error: "Not found" }, 404);
  return c.json(msg);
});

app.post("/me/messages/:id/read", requireAuth, async (c) => {
  const user = c.get("sessionUser") as User;
  await c.env.DB.prepare("UPDATE messages SET is_read = 1 WHERE id = ? AND user_id = ?").bind(c.req.param("id"), user.id).run();
  return c.json({ ok: true });
});

app.post("/me/messages/:id/unread", requireAuth, async (c) => {
  const user = c.get("sessionUser") as User;
  await c.env.DB.prepare("UPDATE messages SET is_read = 0 WHERE id = ? AND user_id = ?").bind(c.req.param("id"), user.id).run();
  return c.json({ ok: true });
});

app.post("/me/messages/:id/delete", requireAuth, async (c) => {
  const user = c.get("sessionUser") as User;
  await c.env.DB.prepare("UPDATE messages SET is_deleted = 1 WHERE id = ? AND user_id = ?").bind(c.req.param("id"), user.id).run();
  return c.json({ ok: true });
});

app.get("/admin/users", requireAuth, requireAdmin, async (c) => {
  const q = (c.req.query("q") ?? "").trim().toLowerCase();
  const rows = q
    ? await c.env.DB.prepare(
      "SELECT id,email,role,status,created_at,last_login_at FROM users WHERE email LIKE ? ORDER BY created_at DESC LIMIT 200",
    ).bind(`%${q}%`).all()
    : await c.env.DB.prepare("SELECT id,email,role,status,created_at,last_login_at FROM users ORDER BY created_at DESC LIMIT 200").all();
  return c.json(rows.results ?? []);
});

app.post("/admin/users/create", requireAuth, requireAdmin, async (c) => {
  const body = createUserSchema.safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Invalid payload" }, 400);
  const email = body.data.email.toLowerCase();
  if (!email.endsWith("@ramstudio.pro")) return c.json({ error: "Email must be @ramstudio.pro" }, 400);

  const plainPassword = body.data.password ?? crypto.randomUUID().replace(/-/g, "").slice(0, 14);
  const hash = await bcrypt.hash(plainPassword, 12);
  const existingUser = await getUserByEmail(c.env.DB, email);
  if (existingUser) {
    if (existingUser.status !== "deleted") return c.json({ error: "Email already exists" }, 409);

    await c.env.DB.prepare("UPDATE users SET password_hash = ?, status = 'active', updated_at = ? WHERE id = ?")
      .bind(hash, nowIso(), existingUser.id)
      .run();
    await audit(c, "restore_user", existingUser.id, { email, custom_password: Boolean(body.data.password) });
    return c.json({ ok: true, userId: existingUser.id, email, generatedPassword: plainPassword, restored: true });
  }

  const id = randomId();
  await c.env.DB.prepare(
    "INSERT INTO users (id,email,password_hash,role,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(id, email, hash, "user", "active", nowIso(), nowIso())
    .run();
  await audit(c, "create_user", id, { email, custom_password: Boolean(body.data.password) });
  return c.json({ ok: true, userId: id, email, generatedPassword: plainPassword });
});

app.get("/admin/users/:id", requireAuth, requireAdmin, async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT u.id,u.email,u.role,u.status,u.created_at,u.last_login_at,COUNT(m.id) as message_count FROM users u LEFT JOIN messages m ON u.id=m.user_id WHERE u.id = ? GROUP BY u.id",
  )
    .bind(c.req.param("id"))
    .first();
  if (!row) return c.json({ error: "Not found" }, 404);
  return c.json(row);
});

app.post("/admin/users/:id/reset-password", requireAuth, requireAdmin, async (c) => {
  const body = resetPasswordSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: "Invalid payload" }, 400);
  const plainPassword = body.data.password ?? crypto.randomUUID().replace(/-/g, "").slice(0, 14);
  const hash = await bcrypt.hash(plainPassword, 12);
  const id = c.req.param("id");
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(hash, nowIso(), id).run();
  await audit(c, "reset_password", id, { custom_password: Boolean(body.data.password) });
  return c.json({ ok: true, generatedPassword: plainPassword });
});

app.post("/admin/users/:id/suspend", requireAuth, requireAdmin, async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("UPDATE users SET status='suspended', updated_at=? WHERE id = ?").bind(nowIso(), id).run();
  await audit(c, "suspend_user", id, {});
  return c.json({ ok: true });
});

app.post("/admin/users/:id/activate", requireAuth, requireAdmin, async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("UPDATE users SET status='active', updated_at=? WHERE id = ?").bind(nowIso(), id).run();
  await audit(c, "activate_user", id, {});
  return c.json({ ok: true });
});

app.post("/admin/users/:id/delete", requireAuth, requireAdmin, async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare("UPDATE users SET status='deleted', updated_at=? WHERE id = ?").bind(nowIso(), id).run();
  await audit(c, "delete_user", id, {});
  return c.json({ ok: true });
});

app.get("/admin/messages", requireAuth, requireAdmin, async (c) => {
  const userId = c.req.query("user_id");
  const sql = userId
    ? "SELECT * FROM messages WHERE user_id=? ORDER BY received_at DESC LIMIT 200"
    : "SELECT * FROM messages ORDER BY received_at DESC LIMIT 200";
  const stmt = userId ? c.env.DB.prepare(sql).bind(userId) : c.env.DB.prepare(sql);
  const rows = await stmt.all();
  return c.json(rows.results ?? []);
});

app.get("/admin/dashboard", requireAuth, requireAdmin, async (c) => {
  const [activeUsers, suspendedUsers, unreadMessages, recentMessages] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) as total FROM users WHERE role='user' AND status='active'").first<{ total: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) as total FROM users WHERE role='user' AND status='suspended'").first<{ total: number }>(),
    c.env.DB.prepare("SELECT COUNT(*) as total FROM messages WHERE is_read = 0 AND is_deleted = 0").first<{ total: number }>(),
    c.env.DB
      .prepare("SELECT COUNT(*) as total FROM messages WHERE received_at >= ?")
      .bind(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
      .first<{ total: number }>(),
  ]);

  return c.json({
    active_users: activeUsers?.total ?? 0,
    suspended_users: suspendedUsers?.total ?? 0,
    unread_messages: unreadMessages?.total ?? 0,
    messages_24h: recentMessages?.total ?? 0,
  });
});

app.get("/admin/audit", requireAuth, requireAdmin, async (c) => {
  const limit = Math.min(Number(c.req.query("limit") ?? "100"), 200);
  const rows = await c.env.DB.prepare(
    `SELECT l.id, l.action, l.target_user_id, l.metadata, l.ip_address, l.created_at,
            a.email as admin_email, t.email as target_email
     FROM admin_audit_logs l
     LEFT JOIN users a ON a.id = l.admin_user_id
     LEFT JOIN users t ON t.id = l.target_user_id
     ORDER BY l.created_at DESC
     LIMIT ?`,
  )
    .bind(limit)
    .all();
  return c.json(rows.results ?? []);
});

app.get("/health", (c) => c.json({ ok: true }));

export default app;
