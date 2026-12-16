# Security context: Veery

<!--
Context file for the security-audit skill (org-context.cjs). Facts a reviewer cannot read in the code.
Each packet gets the topics whose Signals: words its code uses most, at most 2 KB in all.
-->

## Supabase trust boundary
Signals: supabase, anon, from, select, insert, update, upsert, rls, policy, service_role, createclient
- The app is an Expo/React Native iOS client. EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY ship in the bundle and are public: any user can call PostgREST directly with their own JWT and skip every client-side check. The only real controls are Postgres RLS (supabase/migrations/) and the Edge Functions. Does the server enforce this, or only the client?
- User data tables in public: contacts, profiles, interactions, interests, reminders, contact_interests (owner-scoped per-command RLS), plus server-only ai_usage (RLS on, no policies). No Storage buckets; contact photos are base64 in contacts.photo_url. Can one user read or write another user's rows?
- Migrations are applied by hand and are not recorded in schema_migrations; the live database may differ from the files. A policy that only exists live is a deployed setting.

## Entitlements and AI quota
Signals: tier, trial, pro, entitlement, paywall, ai_calls, consume_ai_call, ai_usage, quota, limit, stripe
- Entitlement columns on profiles (tier, trial, stripe fields) are locked against client writes by migration. Enforcement of the free AI quota (5/month) is server-side only: the claude Edge Function calls consume_ai_call() with the service role. profiles.ai_calls_count and ai_calls_reset_at are advisory UI state and are client-writable by design. Can a free user get pro features or unmetered AI calls?
- Stripe is being removed; Apple IAP is the launch payment path. Report reachable Stripe issues, but note they may be moot.

## Edge Functions authentication
Signals: deno, serve, authorization, getuser, verify_jwt, cron, x_cron_secret, service_role_key, edge
- claude and delete-account: verify_jwt = true (config.toml), then getUser() maps the JWT to a user id. send-notifications: --no-verify-jwt, gated by an x-cron-secret header matching CRON_SECRET (pg_cron reads it from Vault). granola-proxy: not in config.toml, so its deployed verify_jwt setting is not visible here; it forwards a user-supplied Granola API key to public-api.granola.ai. Does each function act only for the caller it authenticated?

## Local device storage
Signals: asyncstorage, securestore, keychain, storage, pin, granola, backup, session, token
- Secrets belong in expo-secure-store (iOS Keychain): the Supabase session (LargeSecureStore pattern, AES key in Keychain), the PIN hash and salt, and the Granola API key. AsyncStorage is plaintext and lands in device backups. Several accounts can share one device: local state is snapshot per user id on account switch (useAppStore switchToUser). Can one account's local data or secrets leak to another account on the same device?

## AI features
Signals: claude, anthropic, prompt, messages, model, summary, outreach, meeting
- The claude Edge Function proxies to the Anthropic API with a server-held key. Inputs include contact notes and Granola meeting transcripts, which can hold text written by third parties. Can that text steer the model into acting on another user's data or leaking the system prompt or key?
