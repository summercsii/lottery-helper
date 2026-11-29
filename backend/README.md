# Community Management API (Cloudflare Worker + D1)

The GitHub Pages app is a static client. This Worker stores shared team work records, encrypts connected Page tokens, receives Meta webhooks, deduplicates comment events, and applies enabled keyword rules.

## Deploy

1. Install Node.js and Wrangler, then from this directory run `npx wrangler d1 create lottery-community`.
2. Put the returned database ID in `wrangler.toml` (`database_id`).
3. Initialize the database: `npx wrangler d1 execute lottery-community --remote --file=./schema.sql`.
4. Set Worker secrets:

   ```powershell
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put META_APP_SECRET
   npx wrangler secret put META_WEBHOOK_VERIFY_TOKEN
   npx wrangler secret put TOKEN_ENCRYPTION_KEY
   ```

   `TOKEN_ENCRYPTION_KEY` must be Base64 for a random 32-byte key. Generate one with PowerShell:
   `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`

5. Deploy: `npx wrangler deploy`. Set that Worker URL in `js/community-config.js` as `window.COMMUNITY_API_BASE`, then publish the GitHub Pages site.

## Meta configuration

- Add the Worker URL `/webhooks/meta` in the Meta app's Webhooks product; subscribe to Page `feed`. For Instagram, configure the Instagram comments webhook and subscribe the professional account too.
- Page subscription is attempted when a page is linked. It requires the appropriate Meta permissions and the Page's app subscription.
- The Facebook OAuth flow currently requests read scopes only. Before connecting a page for automatic replies, request and add the needed write scopes to the login flow and App Review: `pages_manage_metadata`, `pages_manage_engagement`, and messaging access for private replies. Instagram comment events/replies require the matching Instagram comment permissions. Verify each permission's current Standard/Advanced access in the Meta dashboard.
- App Review must cover the actual use case and policy disclosures. Test with an app-role account until approval.
- FB public replies use `POST /{comment-id}/comments`; IG public replies use `POST /{ig-comment-id}/replies`. Private replies use Meta's comment private-replies endpoint and are subject to Meta eligibility/time limits and one-reply restrictions. Failed API responses are recorded without retrying the same event automatically.

## Notes

- Set `ALLOWED_ORIGIN` to the exact GitHub Pages origin, not the full path.
- Current backend allows the two company email domains to create shared records and rules. Any employee who can access the company-only site can view shared records and manage rules; add role-based administration before inviting a broader audience.
- Do not commit Worker secrets or page tokens. Tokens are encrypted with AES-GCM in D1.
- The Worker validates Google ID tokens server-side. After configuring the backend, employees should sign out/in once so the current browser session has a fresh Google credential.
