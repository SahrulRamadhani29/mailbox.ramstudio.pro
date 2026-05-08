import { Link, Navigate, Outlet, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";

type Me = { id: string; email: string; role: "admin" | "user" };
type Message = { id: string; from_email: string; from_name?: string; subject: string; snippet: string; body_text?: string; received_at: string; is_read: number };

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({ error: "Request failed" }))).error);
  return res.json();
}

function formatDateTime(value?: string): string {
  if (!value) return "-";
  const d = new Date(value);
  return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

function compactText(value?: string): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function EyeToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="eye-btn" onClick={onToggle} aria-label={shown ? "Hide password" : "Show password"}>
      {shown ? "Hide" : "Show"}
    </button>
  );
}

function PasswordInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password-wrap">
      <input type={shown ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      <EyeToggle shown={shown} onToggle={() => setShown((s) => !s)} />
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 48 48" className="brand-icon" aria-hidden="true">
        <rect x="5" y="10" width="38" height="28" rx="8" fill="currentColor" opacity="0.16" />
        <path d="M9 16L24 27L39 16" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M24 8L29 12H19L24 8Z" fill="currentColor" />
        <path d="M24 30L29 34H19L24 30Z" fill="currentColor" opacity="0.8" />
      </svg>
      <div>
        <h1>Ramstudio Mail</h1>
        <p>Modern Inbox Platform</p>
      </div>
    </div>
  );
}

function Login({ admin }: { admin?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const path = admin ? "/admin/login" : "/auth/login";

  return (
    <div className="page">
      <div className="shell auth-shell">
        <Brand />
        <div className="card">
          <h2>{admin ? "Admin Login" : "User Login"}</h2>
          <form
            className="form-grid"
            onSubmit={async (e) => {
              e.preventDefault();
              setError("");
              try {
                await api(path, { method: "POST", body: JSON.stringify({ email, password }) });
                const me = (await api("/auth/me")) as Me;
                location.href = me.role === "admin" ? "/admin" : "/me";
              } catch (err: any) {
                setError(err.message);
              }
            }}
          >
            <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <PasswordInput value={password} onChange={setPassword} placeholder="Password" />
            <button>Login</button>
            {error && <p className="error">{error}</p>}
          </form>
          <p className="muted">{admin ? "Admin area access" : "User inbox access"}</p>
        </div>
      </div>
    </div>
  );
}

function RoleGate({ role }: { role: "admin" | "user" }) {
  const [me, setMe] = useState<Me | null | "loading">("loading");
  useEffect(() => {
    api("/auth/me").then((v) => setMe(v as Me)).catch(() => setMe(null));
  }, []);
  if (me === "loading") return <div className="page"><p>Loading...</p></div>;
  if (!me) return <Navigate to={role === "admin" ? "/admin/login" : "/login"} replace />;
  if (role === "admin" && me.role !== "admin") return <Navigate to="/me" replace />;
  if (role === "user" && me.role !== "user") return <Navigate to="/admin" replace />;
  return <Outlet />;
}

function UserShell() {
  return (
    <div className="page">
      <div className="shell">
        <header className="topbar">
          <Brand />
          <nav>
            <Link to="/me">Dashboard</Link>
          </nav>
        </header>
        <Outlet />
      </div>
    </div>
  );
}

function AdminShell() {
  return (
    <div className="page">
      <div className="shell">
        <header className="topbar">
          <Brand />
          <nav>
            <Link to="/admin">Dashboard</Link>
            <Link to="/admin/users">Users</Link>
            <Link to="/admin/users/create">Add User</Link>
            <Link to="/admin/messages">Messages</Link>
            <Link to="/admin/audit">Audit</Link>
            <Link to="/admin/account">Account</Link>
          </nav>
        </header>
        <Outlet />
      </div>
    </div>
  );
}

function UserDashboard() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [selected, setSelected] = useState<any>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [oldPassword, setOld] = useState("");
  const [newPassword, setNew] = useState("");
  const [err, setErr] = useState("");
  const navigate = useNavigate();

  async function loadInbox() {
    const list = (await api("/me/inbox")) as Message[];
    setMessages(list);
    if (!selectedId && list.length > 0) setSelectedId(list[0].id);
  }

  useEffect(() => {
    loadInbox().catch(() => setMessages([]));
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    api(`/me/messages/${selectedId}`).then(setSelected).catch(() => setSelected(null));
    api(`/me/messages/${selectedId}/read`, { method: "POST" }).then(() => loadInbox()).catch(() => undefined);
  }, [selectedId]);

  const unread = useMemo(() => messages.filter((m) => m.is_read === 0).length, [messages]);

  async function messageAction(path: string) {
    await api(path, { method: "POST" });
    await loadInbox();
    if (selectedId) setSelected(await api(`/me/messages/${selectedId}`));
  }

  return (
    <>
      <div className="toolbar card">
        <div className="toolbar-left">
          <h2>User Dashboard</h2>
          <p className="muted">Unread {unread} | Total {messages.length}</p>
        </div>
        <div className="toolbar-right">
          <button onClick={() => setPasswordOpen(true)}>Change Password</button>
          <button className="ghost" onClick={async () => { await api("/auth/logout", { method: "POST" }); navigate("/login"); }}>Logout</button>
        </div>
      </div>

      <div className="inbox-layout">
        <section className="card list-panel">
          <h2>Inbox</h2>
          {messages.length === 0 && <p className="muted">No messages.</p>}
          {messages.map((m) => (
            <button key={m.id} className={`mail-row ${selectedId === m.id ? "active" : ""}`} onClick={() => setSelectedId(m.id)}>
              <strong>{m.subject || "(no subject)"}</strong>
              <span>{m.from_email}</span>
              <small>{compactText(m.snippet) || compactText(m.body_text) || "No preview"}</small>
              <small className="time">{formatDateTime(m.received_at)}</small>
            </button>
          ))}
        </section>

        <section className="card detail-panel">
          <h2>{selected?.subject || "Message"}</h2>
          <p className="muted">From: {selected?.from_email || "-"}</p>
          <p className="muted">Received: {formatDateTime(selected?.received_at)}</p>
          <div className="message-body">{compactText(selected?.body_text) || "Select a message."}</div>
          {selected?.body_html && <details><summary>Show sanitized HTML</summary><div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(selected.body_html) }} /></details>}
          {selectedId && (
            <div className="actions">
              <button onClick={() => messageAction(`/me/messages/${selectedId}/unread`)}>Mark Unread</button>
              <button className="danger" onClick={() => messageAction(`/me/messages/${selectedId}/delete`)}>Delete</button>
            </div>
          )}
        </section>
      </div>

      {passwordOpen && (
        <div className="modal-backdrop" onClick={() => setPasswordOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Change Password</h2>
            <form className="form-grid" onSubmit={async (e) => {
              e.preventDefault();
              setErr("");
              try {
                await api("/auth/change-password", { method: "POST", body: JSON.stringify({ oldPassword, newPassword }) });
                setPasswordOpen(false);
                setOld("");
                setNew("");
              } catch (error: any) {
                setErr(error.message);
              }
            }}>
              <PasswordInput value={oldPassword} onChange={setOld} placeholder="Current password" />
              <PasswordInput value={newPassword} onChange={setNew} placeholder="New password" />
              <button>Update Password</button>
              {err && <p className="error">{err}</p>}
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function AdminDashboard() {
  const [stats, setStats] = useState<any>(null);
  useEffect(() => { api("/admin/dashboard").then(setStats).catch(() => setStats(null)); }, []);
  return (
    <div className="stats-row">
      <div className="stat-card"><p>Active Users</p><h3>{stats?.active_users ?? 0}</h3></div>
      <div className="stat-card"><p>Suspended</p><h3>{stats?.suspended_users ?? 0}</h3></div>
      <div className="stat-card"><p>Unread</p><h3>{stats?.unread_messages ?? 0}</h3></div>
      <div className="stat-card"><p>Messages 24h</p><h3>{stats?.messages_24h ?? 0}</h3></div>
    </div>
  );
}

function AdminUsers() {
  const [users, setUsers] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => {
      const q = query.trim();
      const path = q ? `/admin/users?q=${encodeURIComponent(q)}` : "/admin/users";
      api(path).then((result) => {
        setUsers(result);
        setError("");
      }).catch(() => {
        setUsers([]);
        setError("Failed to load users");
      });
    }, 200);

    return () => clearTimeout(timer);
  }, [query]);

  return (
    <section className="card">
      <div className="section-head">
        <h2>Users</h2>
        <Link className="chip-link" to="/admin/users/create">+ Add User</Link>
      </div>
      <label className="field-label">
        Search users
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="search by email, contoh: haruna" />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="table-list">
        {users.map((u) => (
          <Link key={u.id} className="table-row" to={`/admin/users/${u.id}`}>
            <strong>{u.email}</strong>
            <span className={`status ${u.status}`}>{u.status}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function AdminCreateUser() {
  const [localPart, setLocalPart] = useState("");
  const [password, setPassword] = useState("");
  const [templatePassword, setTemplatePassword] = useState("@Ramagokil123");
  const [generated, setGenerated] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const domain = "ramstudio.pro";

  function makeRandomLocalPart() {
    const firstNames = [
      "andika", "budi", "dimas", "fajar", "galih", "indra", "rangga", "rizky", "surya", "wisnu",
      "ayu", "bella", "citra", "dinda", "fitri", "hana", "intan", "nabila", "putri", "salsa",
      "alif", "adit", "bayu", "deva", "evan", "farhan", "gio", "hanif", "iqbal", "jovan",
      "kevin", "lutfi", "miko", "nanda", "oki", "pandu", "qori", "rafi", "satria", "tio",
    ];
    const lastNames = [
      "pratama", "saputra", "wijaya", "kurniawan", "nugroho", "setiawan", "maulana", "permana", "ramadhan", "syahputra",
      "lestari", "maharani", "oktaviani", "rahmawati", "permatasari", "anggraini", "kusuma", "kartika", "melati", "utami",
      "adinata", "putranto", "santoso", "purnama", "ananta", "hermawan", "wibowo", "setiadi", "hidayat", "fauzan",
      "safitri", "amalia", "novitasari", "maulida", "handayani", "susanti", "nirmala", "paramita", "damayanti", "mutiara",
    ];
    const separators = [".", "", "_"];
    const first = firstNames[Math.floor(Math.random() * firstNames.length)];
    const last = lastNames[Math.floor(Math.random() * lastNames.length)];
    const sep = separators[Math.floor(Math.random() * separators.length)];
    const year = String(1990 + Math.floor(Math.random() * 20));
    const suffix = Math.floor(Math.random() * 900 + 100);
    const pattern = Math.floor(Math.random() * 4);

    if (pattern === 0) return `${first}${sep}${last}${suffix}`;
    if (pattern === 1) return `${first}${sep}${last}${year}`;
    if (pattern === 2) return `${first}${suffix}`;
    return `${first}${sep}${last}`;
  }

  function applyTemplate(fillRandomLocal: boolean) {
    setPassword(templatePassword);
    if (fillRandomLocal || !localPart) setLocalPart(makeRandomLocalPart());
  }

  const email = `${localPart.trim().toLowerCase()}@${domain}`;

  return (
    <section className="card">
      <h2>Create User</h2>
      <form className="form-grid" onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        setMessage("");
        setGenerated("");
        if (!localPart.trim()) return;
        try {
          const r = await api("/admin/users/create", { method: "POST", body: JSON.stringify({ email, password }) });
          setGenerated(r.generatedPassword);
          setMessage(r.restored ? "Deleted user restored with the new password." : "User created successfully.");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed to create user");
        }
      }}>
        <label className="field-label">
          Email local name
          <input value={localPart} onChange={(e) => setLocalPart(e.target.value)} placeholder="contoh: user001" />
        </label>
        <label className="field-label">
          Domain
          <input value={domain} disabled />
        </label>
        <label className="field-label">
          Template password
          <PasswordInput value={templatePassword} onChange={setTemplatePassword} placeholder="Template password" />
        </label>
        <div className="actions">
          <button type="button" onClick={() => applyTemplate(false)}>Use Template</button>
          <button type="button" onClick={() => applyTemplate(true)}>Template + Random Name Email</button>
        </div>
        <label className="field-label">
          Password for new user
          <PasswordInput value={password} onChange={setPassword} placeholder="isi atau pakai template" />
        </label>
        <p className="muted">Final email: <strong>{localPart ? email : "-"}</strong></p>
        {error && <p className="error">{error}</p>}
        <button>Create User</button>
      </form>
      {message && <p className="info">{message}</p>}
      {generated && <p className="info">Generated password: {generated}</p>}
    </section>
  );
}

function AdminUserDetail() {
  const { id } = useParams();
  const [u, setU] = useState<any>(null);
  const [newPass, setNewPass] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [resetError, setResetError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => { if (id) api(`/admin/users/${id}`).then(setU); }, [id]);
  if (!u) return <p>Loading...</p>;
  return (
    <>
      <section className="card">
        <h2>{u.email}</h2>
        <p>Status: {u.status}</p>
        <p>Messages: {u.message_count}</p>
        <div className="actions">
          <button onClick={() => { setResetOpen(true); setResetPassword(""); setResetError(""); setNewPass(""); }}>Reset Password</button>
          {u.status !== "active" && <button onClick={async () => { await api(`/admin/users/${id}/activate`, { method: "POST" }); setU(await api(`/admin/users/${id}`)); setMessage("User activated."); }}>Activate Account</button>}
          {u.status !== "suspended" && <button onClick={async () => { await api(`/admin/users/${id}/suspend`, { method: "POST" }); setU(await api(`/admin/users/${id}`)); setMessage("User suspended."); }}>Suspend</button>}
          {u.status !== "deleted" && <button className="danger" onClick={async () => { await api(`/admin/users/${id}/delete`, { method: "POST" }); setU(await api(`/admin/users/${id}`)); setMessage("User deleted."); }}>Delete</button>}
        </div>
        {message && <p className="info">{message}</p>}
        {newPass && <p className="info">New password: {newPass}</p>}
      </section>

      {resetOpen && (
        <div className="modal-backdrop" onClick={() => setResetOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Reset Password</h2>
            <p className="muted">Set a new password for {u.email}.</p>
            <form className="form-grid" onSubmit={async (e) => {
              e.preventDefault();
              setResetError("");
              try {
                const r = await api(`/admin/users/${id}/reset-password`, { method: "POST", body: JSON.stringify({ password: resetPassword }) });
                setNewPass(r.generatedPassword);
                setMessage("Password updated.");
                setResetPassword("");
                setResetOpen(false);
              } catch (err) {
                setResetError(err instanceof Error ? err.message : "Failed to reset password");
              }
            }}>
              <label className="field-label">
                New password
                <PasswordInput value={resetPassword} onChange={setResetPassword} placeholder="New password" />
              </label>
              {resetError && <p className="error">{resetError}</p>}
              <button>Update Password</button>
              <button type="button" className="ghost" onClick={() => setResetOpen(false)}>Cancel</button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

function AdminMessages() {
  const [messages, setMessages] = useState<any[]>([]);
  useEffect(() => { api("/admin/messages").then(setMessages); }, []);
  return <section className="card"><h2>Messages</h2>{messages.map((m) => <p key={m.id}>{m.recipient_email} | {m.from_email} | {m.subject}</p>)}</section>;
}

function AdminAudit() {
  const [logs, setLogs] = useState<any[]>([]);
  useEffect(() => { api("/admin/audit").then(setLogs).catch(() => setLogs([])); }, []);
  return (
    <section className="card">
      <h2>Audit Logs</h2>
      {logs.map((log) => (
        <p key={log.id}>{log.created_at} | {log.admin_email || "admin"} | {log.action} | {log.target_email || "-"}</p>
      ))}
    </section>
  );
}

function AdminAccount() {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const navigate = useNavigate();

  return (
    <section className="card">
      <h2>Admin Account</h2>
      <p className="muted">Change your admin password. You will stay logged in after updating it.</p>
      <form className="form-grid" onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        setMessage("");
        if (newPassword !== confirmPassword) {
          setError("New password confirmation does not match");
          return;
        }
        try {
          await api("/auth/change-password", { method: "POST", body: JSON.stringify({ oldPassword, newPassword }) });
          setOldPassword("");
          setNewPassword("");
          setConfirmPassword("");
          setMessage("Admin password updated successfully.");
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed to update password");
        }
      }}>
        <label className="field-label">
          Current password
          <PasswordInput value={oldPassword} onChange={setOldPassword} placeholder="Current password" />
        </label>
        <label className="field-label">
          New password
          <PasswordInput value={newPassword} onChange={setNewPassword} placeholder="New password" />
        </label>
        <label className="field-label">
          Confirm new password
          <PasswordInput value={confirmPassword} onChange={setConfirmPassword} placeholder="Confirm new password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button>Update Password</button>
      </form>
      {message && <p className="info">{message}</p>}
      <div className="actions">
        <button className="ghost" onClick={async () => { await api("/auth/logout", { method: "POST" }); navigate("/admin/login"); }}>Logout Admin</button>
      </div>
    </section>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/admin/login" element={<Login admin />} />

      <Route element={<RoleGate role="user" />}>
        <Route element={<UserShell />}>
          <Route path="/me" element={<UserDashboard />} />
        </Route>
      </Route>

      <Route element={<RoleGate role="admin" />}>
        <Route element={<AdminShell />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="/admin/users/create" element={<AdminCreateUser />} />
          <Route path="/admin/users/:id" element={<AdminUserDetail />} />
          <Route path="/admin/messages" element={<AdminMessages />} />
          <Route path="/admin/audit" element={<AdminAudit />} />
          <Route path="/admin/account" element={<AdminAccount />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
