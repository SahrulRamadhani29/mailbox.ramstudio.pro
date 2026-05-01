# Project Rules

- No public signup is allowed.
- User creation is admin-only.
- One user account maps to exactly one email address.
- Unknown catch-all recipients must be dropped/rejected and never persisted.
- Never store plain-text passwords.
- Enforce message ownership using `session.user_id` only.
- Render `text/plain` email content first.
- Never render raw HTML email without sanitization.
- Do not enable catch-all routing until `test@ramstudio.pro -> inbound-mail-worker` passes.
