# Ramstudio Mailbox MVP

Monorepo for custom inbox platform on Cloudflare Workers + D1 + R2.

## Structure

- `backend`: Hono API Worker (`ramstudio-mail-api`)
- `email-worker`: inbound email ingest Worker (`inbound-mail-worker`)
- `frontend`: React + Vite app (`ramstudio-mail-frontend` Pages)

## Default Domain Behavior

- Default app domain is `mailbox.ramstudio.pro`.
- If you explicitly want `mail.ramstudio.pro`, override `APP_DOMAIN` in your Cloudflare Worker vars.

## Scripts

- `npm run dev:backend`
- `npm run dev:email`
- `npm run dev:frontend`
- `npm run build`
- `npm run test`
- `npm run deploy:backend`
- `npm run deploy:email`

## Migrations

1. Local D1 migration:
- `npm --workspace backend exec wrangler d1 migrations apply ramstudio_mail_db --local --config backend/wrangler.toml`

2. Remote D1 migration:
- `npm --workspace backend exec wrangler d1 migrations apply ramstudio_mail_db --remote --config backend/wrangler.toml`

## Deploy

1. Backend deploy:
- `npm run deploy:backend`

2. Email-worker deploy:
- `npm run deploy:email`

3. Frontend deploy (Pages):
- `npm --workspace frontend run build`
- Deploy `frontend/dist` to Pages project `ramstudio-mail-frontend`.

## Email Routing Rollout (Safe Order)

1. Create and verify test route first:
- `test@ramstudio.pro -> inbound-mail-worker`

2. Send test email to `test@ramstudio.pro` and confirm worker ingest, D1 write, and R2 storage all pass.

3. Only after test passes, enable catch-all:
- `*@ramstudio.pro -> inbound-mail-worker`

## Security Requirements

- No public signup endpoints.
- Passwords must be hashed.
- Session cookie must be HttpOnly + Secure + SameSite.
- Enforce ownership by session user id.
- Unknown or inactive recipients must not be stored.
