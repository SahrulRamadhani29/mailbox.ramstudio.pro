# DEPLOYMENT.md

## Prerequisites

1. Install dependencies:
- `npm install`

2. Authenticate Wrangler:
- `npx wrangler login`

3. Ensure Cloudflare resources exist:
- D1 database: `ramstudio_mail_db`
- R2 bucket: `ramstudio-mail-raw`
- Pages project: `ramstudio-mail-frontend`

4. Ensure config values are correct:
- `backend/wrangler.toml`
- `email-worker/wrangler.toml`

## Step 1: Run tests and build

1. Run test suite:
- `npm test`

2. Build all packages:
- `npm run build`

## Step 2: Set Worker secrets (before deploy)

Set secrets for backend worker `ramstudio-mail-api`:

1. Set `SESSION_SECRET`:
- `npm --workspace backend exec wrangler secret put SESSION_SECRET --config backend/wrangler.toml`

2. Set `ADMIN_BOOTSTRAP_PASSWORD`:
- `npm --workspace backend exec wrangler secret put ADMIN_BOOTSTRAP_PASSWORD --config backend/wrangler.toml`

## Step 3: Apply D1 migrations

1. Apply local migrations (sanity check):
- `npm --workspace backend exec wrangler d1 migrations apply ramstudio_mail_db --local --config backend/wrangler.toml`

2. Apply remote migrations (required before backend is used):
- `npm --workspace backend exec wrangler d1 migrations apply ramstudio_mail_db --remote --config backend/wrangler.toml`

## Step 4: Deploy backend API worker

1. Deploy API worker:
- `npm run deploy:backend`

2. Verify custom API domain is active:
- `api.ramstudio.pro` (configured as Worker custom domain)

3. Verify health endpoint:
- `GET https://api.ramstudio.pro/health`

## Step 5: Deploy inbound email worker

1. Deploy email worker:
- `npm run deploy:email`

## Step 6: Deploy frontend and bind domain (before email routing test)

1. Build frontend:
- `npm --workspace frontend run build`

2. Deploy `frontend/dist` to Pages project `ramstudio-mail-frontend`.

3. Bind custom domain to Pages project:
- `mailbox.ramstudio.pro`

4. Frontend production API base must point to:
- `VITE_API_BASE_URL=https://api.ramstudio.pro`

## Step 7: Configure safe email routing test

1. Add test route first:
- `test@ramstudio.pro -> inbound-mail-worker`

2. Login to admin UI and create mailbox user:
- `test@ramstudio.pro`

3. Send test email to `test@ramstudio.pro` and confirm all pass:
- worker receives message
- recipient validation works
- message metadata stored in D1
- raw email stored in R2
- message visible only to `test@ramstudio.pro`

4. Only after `test@ramstudio.pro` test succeeds, enable catch-all:
- `*@ramstudio.pro -> inbound-mail-worker`

## Step 8: Post-deploy verification

1. Admin login with bootstrap admin.
2. Create another user mailbox from admin UI.
3. Send mail to that user and verify inbox visibility only for that user.
4. Verify unknown recipient is dropped/rejected and not stored.
5. Verify audit logs are created for admin actions.

## Security reminders

- Never commit real secrets to repo.
- Keep API tokens and session secrets in secure local env / Cloudflare secrets.
- Rotate any token that was ever exposed in chat or logs.
