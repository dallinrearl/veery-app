# Threat model: Veery
<!-- threat-model-format: 1 -->

## System
Veery is a personal CRM for iOS: an Expo/React Native app (`App.js`, `src/`) on a Supabase backend
(Postgres with RLS, Supabase Auth, four Edge Functions in `supabase/functions/`). It ships through the
App Store; the client and everything in it, including the Supabase URL and anon key, are public. Every
user is a separate tenant in one shared database. A Stripe billing function is deployed but is not in
this repository and is being replaced by Apple IAP (assumed: removed before launch). `assets/`,
`.expo/`, and `radius-check.txt` do not ship as code.

## Principals
- P1 Anonymous internet party: anyone with the app bundle. Controls: any HTTP request to PostgREST,
  Supabase Auth, and the Edge Function URLs, with the public anon key. Trusted for: sign-up and sign-in only.
- P2 Signed-in user (free tier by default): holds their own JWT. Controls: every request body and
  header sent to PostgREST and the Edge Functions, bypassing the app entirely; all fields of their
  own contacts and profile. Trusted for: their own rows only.
- P3 Third-party content authors: whoever made a QR code or vCard the user scans or imports, the people
  in the phone's address book, and participants whose words land in Granola meeting notes. Controls:
  text that the app stores, displays, and sends to the AI. Trusted for: nothing.
- P4 Another Veery account on the same device (shared phone, assumed). Controls: their own session and
  local state. Trusted for: their own local data only.
- P5 Person holding the device while the app is locked. Controls: PIN attempts, app switching.
  Trusted for: nothing until PIN or Face ID succeeds.
- P6 Supabase platform and pg_cron (trusted): call `send-notifications` on schedule.
- P7 Owners, via the service role key and the Supabase dashboard (trusted).

## Assets
- A1 Contact records: names, phone numbers, emails, birthdays, notes, and meeting summaries about third
  parties who never agreed to be in the database.
- A2 Entitlements and spend: the pro tier, the trial, and the AI quota; the server-held Anthropic key
  and its budget.
- A3 Account sessions and the account itself (deletion is irreversible).
- A4 The user's Granola API key and the meeting transcripts it can read.
- A5 The push channel to every user (Expo push tokens).
- A6 Server secrets: service role key, Anthropic key, `CRON_SECRET`.

## Wanted
- W1 A user reads, changes, or deletes another user's contacts or profile. Where: S1, S3, S5. Why: A1 is the product. (assumed)
- W2 A user grants themselves pro or an active trial, or makes AI calls past the free quota. Where: S1, S2. Why: A2. (assumed)
- W3 An Edge Function runs with the service role for a caller it did not authenticate, or for a user other than the caller. Where: S2, S3, S4, S5. Why: A1, A5, A6. (assumed)
- W4 A secret (session, PIN material, Granola key) sits in plaintext on the device or is readable by another account on the same device. Where: S6. Why: A3, A4. (assumed)
- W5 Third-party content (QR, vCard, address book, transcript) does more than add data: opens an unexpected URL scheme, steers an AI call into changing other records, or crashes the import. Where: S4, S7, S2. Why: P3 is untrusted. (assumed)
- W6 Account deletion leaves the user's data behind or deletes someone else's. Where: S3. Why: A1, A3, App Store account-deletion rule. (assumed)

## Not wanted

## Validation
- V1 A finding names the principal (P1-P5), the request or input that principal sends, and the code path from that input to the effect.
- V2 A database finding names the table, the operation, and the grant or policy in `supabase/migrations/` that allows it. Migrations are applied by hand and the live database can differ: say when the finding depends on that.
- V3 A finding that depends on a setting outside this repository (the deployed `verify_jwt` of `granola-proxy`, the Stripe function, Supabase Auth settings) is reported as needs validation with the exact setting, not assumed either way.

## Surfaces
### S1 Supabase database API (PostgREST and Auth)
- paths: `supabase/migrations/**`, `src/lib/supabase.js`, `src/lib/auth.js`, `src/lib/contactsApi.js`, `src/lib/profileApi.js`, `src/hooks/useAppStore.js`, `src/screens/AuthScreen.js`
- reached by: P1, P2
- input: arbitrary PostgREST queries and row bodies with the anon key and the caller's JWT
- invariants:
  - I1 Every user table has RLS enabled with per-command policies scoped to `auth.uid()`. Enforced: `supabase/migrations/20260604195555_enable_rls_contacts_profiles.sql`, `supabase/migrations/20260604211831_rls_legacy_tables.sql`.
  - I2 `authenticated` cannot update the entitlement columns of `profiles` (tier, trial, Stripe fields). Enforced: `supabase/migrations/20260604204908_lock_profile_entitlement_columns.sql`.
  - I3 `ai_usage` and `consume_ai_call` are unreachable by `anon` and `authenticated`. Enforced: `supabase/migrations/20260604205711_consume_ai_call_function.sql`.
  - I4 The client uses only the anon key; the service role key never appears under `src/` or `App.js`. Enforced: `src/lib/supabase.js` `supabase`.
- sinks: row reads and writes on `contacts`, `profiles`

### S2 AI proxy (`claude` Edge Function)
- paths: `supabase/functions/claude/**`, `src/utils/ai.js`
- reached by: P2; P3 indirectly through contact notes and transcripts in the prompt
- input: prompt, system prompt, `max_tokens`, tools, and tool choice, all chosen by the caller
- invariants:
  - I5 The caller is resolved with `getUser()` from the Authorization header before any work. Enforced: `supabase/functions/claude/index.ts`.
  - I6 `consume_ai_call` runs for the caller's own id before the Anthropic request, and a refusal returns 429. Enforced: `supabase/functions/claude/index.ts`.
  - I7 `max_tokens` is capped at 4096. Enforced: `supabase/functions/claude/index.ts`.
- sinks: the Anthropic API call billed to the owners' key

### S3 Account deletion (`delete-account` Edge Function)
- paths: `supabase/functions/delete-account/**`
- reached by: P2
- input: the JWT in the Authorization header
- invariants:
  - I8 The user id comes only from `getUser()` on the caller's JWT, and the function deletes that user's `contacts`, `profiles` row, and auth user. Enforced: `supabase/functions/delete-account/index.ts`.
- sinks: service-role deletes, `auth.admin.deleteUser`

### S4 Granola integration
- paths: `supabase/functions/granola-proxy/**`, `src/utils/granola.js`, `src/utils/granolaSync.js`, `src/utils/reviewQueue.js`, `src/screens/ReviewQueueScreen.js`
- reached by: P2 (any caller of the proxy, see V3), P3 through meeting content
- input: a Granola API key, an action, a note id and paging parameters; note titles, attendees, and transcripts returned by Granola
- invariants:
  - I9 The proxy only calls the fixed host `GRANOLA_BASE` with the actions `test`, `list`, `get`, and URL-encodes the note id. Enforced: `supabase/functions/granola-proxy/index.ts`.
- sinks: outbound request carrying the user's key; contacts and review-queue items created from meeting data

### S5 Scheduled notifications (`send-notifications`)
- paths: `supabase/functions/send-notifications/**`, `supabase/migrations/20261215120000_send_notifications_cron_secret.sql`, `src/utils/notifications.js`
- reached by: P6; P1 can reach the URL (JWT verification is off)
- input: the `x-cron-secret` header; each user's push token, timezone, and contacts
- invariants:
  - I10 The request is refused with 401 before any database read unless `x-cron-secret` matches `CRON_SECRET`, compared in constant time, and the function fails closed when the secret is unset. Enforced: `supabase/functions/send-notifications/index.ts` `secretsMatch`.
  - I11 Each user's push is built only from that user's own contacts. Enforced: `supabase/functions/send-notifications/index.ts`.
- sinks: Expo push API sends to every opted-in user

### S6 Device storage and app lock
- paths: `src/lib/secureSupabaseStorage.js`, `src/lib/secureMigration.js`, `src/lib/securePin.js`, `src/lib/secureGranola.js`, `src/utils/storage.js`, `src/screens/LockScreen.js`, `src/screens/SecurityScreen.js`, `src/hooks/useAppStore.js`
- reached by: P4, P5
- input: PIN attempts; account switches on one device
- invariants:
  - I12 The Supabase session is stored encrypted, with its AES key in the Keychain. Enforced: `src/lib/secureSupabaseStorage.js` `secureSupabaseStorage`.
  - I13 The PIN is stored only as a salted SHA-256 hash in the Keychain, and verification stops after `MAX_PIN_ATTEMPTS` failures. Enforced: `src/lib/securePin.js` `verifyPin`.
  - I14 The Granola key is stored only in the Keychain. Enforced: `src/lib/secureGranola.js`, `src/lib/secureMigration.js` `runV3`.
  - I15 On an account switch, the previous user's local state and secrets are snapshotted under their user id and cleared before the next user's are restored. Enforced: `src/hooks/useAppStore.js` `switchToUser`.
- sinks: AsyncStorage (plaintext, backed up), Keychain

### S7 Untrusted contact input on the device
- paths: `src/screens/AddScreen.js`, `src/components/ContactForm.js`, `src/screens/DetailScreen.js`
- reached by: P3
- input: scanned QR payloads, picked vCard files, address-book entries
- invariants:
  - I16 A scanned QR code is accepted only when it starts with `BEGIN:VCARD`, then parsed into contact fields. Enforced: `src/screens/AddScreen.js` `onScan`, `parseVcard`.
  - I17 Phone and email values are only opened with a fixed `tel:`, `sms:`, or `mailto:` prefix. Enforced: `src/screens/DetailScreen.js`.
- sinks: `Linking.openURL`, contact rows written to S1

## Global invariants
- G1 No code path uses the service role except Edge Functions, and each of those acts only for the user it authenticated (or, for S5, for each user's own data). Enforced: S2-S5 above.
- G2 Client-side checks (tier limits, paywall, `profiles.ai_calls_count`) are display only; enforcement lives in S1 grants and RLS and in S2. Enforced: `src/utils/tierLimits.js` (display), I2, I6.
