import PostalMime from "postal-mime";

type Env = {
  DB: D1Database;
  RAW_BUCKET: R2Bucket;
};

const nowIso = () => new Date().toISOString();
const id = () => crypto.randomUUID();

export function normalizeRecipient(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = value.match(/<([^>]+)>/);
  const email = (match?.[1] ?? value).trim().toLowerCase();
  return email.includes("@") ? email : null;
}

export function snippet(text: string | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
}

function htmlToPlain(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const recipient = normalizeRecipient(message.to);
    if (!recipient) return;

    const user = await env.DB.prepare(
      "SELECT id,email,status,role FROM users WHERE email = ? AND role = 'user' LIMIT 1",
    )
      .bind(recipient)
      .first<{ id: string; status: string; role: string }>();

    if (!user || user.status !== "active") {
      return;
    }

    const raw = await new Response(message.raw).arrayBuffer();
    const parser = new PostalMime();
    const parsed = await parser.parse(raw);

    const receivedAt = parsed.date ? new Date(parsed.date).toISOString() : nowIso();
    const messageId = id();
    const rawKey = `raw/${user.id}/${messageId}.eml`;
    await env.RAW_BUCKET.put(rawKey, raw, { httpMetadata: { contentType: "message/rfc822" } });

    let htmlKey: string | null = null;
    if (parsed.html) {
      htmlKey = `html/${user.id}/${messageId}.html`;
      await env.RAW_BUCKET.put(htmlKey, parsed.html, { httpMetadata: { contentType: "text/html; charset=utf-8" } });
    }

    const bodyText = (parsed.text ?? "").trim() || htmlToPlain(parsed.html);
    await env.DB.prepare(
      `INSERT INTO messages (id,user_id,recipient_email,from_email,from_name,subject,snippet,body_text,body_html_r2_key,raw_r2_key,received_at,is_read,is_deleted,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
      .bind(
        messageId,
        user.id,
        recipient,
        parsed.from?.address ?? null,
        parsed.from?.name ?? null,
        parsed.subject ?? "(no subject)",
        snippet(bodyText),
        bodyText,
        htmlKey,
        rawKey,
        receivedAt,
        0,
        0,
        nowIso(),
      )
      .run();
  },
};
