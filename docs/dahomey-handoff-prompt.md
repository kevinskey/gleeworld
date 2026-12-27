# Handoff prompt for the DaHomey side

Paste the block below into ChatGPT (the session working in `kevinskey/dahomey`).
Attach or commit `docs/dahomey-module-manifest.json` from the GleeWorld repo first —
DaHomey needs the file, and ChatGPT has no access to the GleeWorld repo.

---

You are working in `kevinskey/dahomey` only. Do not modify the GleeWorld repo;
another agent owns that side and has already shipped the GleeWorld half.

## Goal

Make GleeWorld's 35 modules reachable from DaHomey, primarily through Arturo, with
GleeWorld as a **silent backend**: the user never sees a tenant, slug, or org concept.
The tenant id stays a constant on the wire.

## What already exists (do not rebuild)

- `yodoc-auth.mjs` already holds an authenticated GleeWorld Supabase session —
  `gw-send-signin-code` for email-code sign-in, `/rest/v1/rpc/my_tenants` to verify,
  and an access token pinned to tenant `kevin`. GleeWorld's RLS governs every read as
  the real user. **Do not add a new OAuth client or a second auth path.** Reuse the
  existing `this.music.call(...)` pattern for all GleeWorld reads.
- `arturo-service.mjs` builds its system prompt from `catalog`, and the home command
  field already opens apps/subviews from explicit commands. Extend that mechanism;
  do not invent a parallel one.

## The contract

`dahomey-module-manifest.json` is generated from GleeWorld's registry and is the only
source of module truth. Never hand-edit it; never hardcode a module id or URL that is
not in it. Fields per module:

- `id`, `title`, `description`, `category`, `active`
- `tier` — `native` (DaHomey renders its own view), `answer` (the assistant may
  summarise a scoped read in chat, no UI), `handoff` (link only)
- `sensitive` — **true means these rows must never be placed in an AI prompt**
- `open` — the uniform deep link, `https://gleeworld.org/dashboard?module=<id>`,
  read by GleeWorld's `UnifiedDashboard`/`ModularDashboard`
- `route` — a nicer dedicated landing page where one exists; prefer it over `open`
- `permission`, `requiredRoles`, `requiredExecPositions` — GleeWorld's own gating,
  for display hints only. Never use them to decide access; RLS is the authority.
- `stub` / `stubReason` — the module has no working data access. It renders nothing,
  or renders hardcoded sample data. **Link only; never read, never summarise.**
  Summarising one means reporting invented figures as fact.
- `reads` — the scoped read contract, present on exactly the native and answer modules.
  Each entry carries `kind`, `endpoint` (PostgREST path under the manifest's `api`
  host), `filters` (the permitted query parameters), `select` (the allowlist of columns
  safe to leave GleeWorld), `summarizable`, and `notes` with per-table traps. Request
  only the listed columns — the allowlist exists because these tables also hold
  licensing, acquisition, payment and PII columns that must not cross over.
  `summarizable: false` means the rows may appear in a DaHomey view but must never be
  placed in a prompt.

Call every endpoint with the tenant-scoped token you already hold. RLS is the authority
on access; the contract is about what is appropriate to request, not what is permitted.

Current shape: 35 modules, 30 active — 4 native, 1 answer, 30 handoff; 13 sensitive,
5 stubs.

## Build this

1. **Import the manifest into the app registry** using the existing
   `plugin-manifest.example.json` mechanism, as a GleeWorld category. Load it from a
   committed file; do not fetch it from a public URL at runtime.

2. **Teach Arturo the modules.** Add their `title` + `description` to the `appGuide`
   catalog text so the model knows what exists. Keep the existing rule that it must
   not claim it opened something unless the client actually handled a navigation
   command.

3. **Deterministic resolution.** Arturo must emit a constrained
   `{ "open": "<module-id>", "params": { ... } }`. Validate the id against the manifest
   server-side and reject anything not in it — `deepseek-flash` with thinking disabled
   will otherwise invent plausible ids. An unresolved request should say so, not guess.
   The client performs navigation; the model never does.

4. **Honour the tiers.**
   - `handoff` → open `route` (or `open`) in GleeWorld's own PWA. GleeWorld sends
     `X-Frame-Options: SAMEORIGIN`, so **it cannot be framed** — do not attempt to add
     it to the Universe workspace or to `frame-src`. This is an external handoff.
   - `answer` → fetch a scoped read with the existing token and summarise in chat.
   - `native` → build a DaHomey view against that module's `reads`. Start with
     `music-library` and `media-library`; they follow paths Yo Player and the Viewer
     already prove. `concert-ticket-requests` is native but sensitive — render it,
     never summarise it.

5. **Enforce `sensitive` in code, not by convention.** Arturo runs on DeepSeek, so
   prompt content leaves our infrastructure. Rows from a `sensitive` module must never
   reach the prompt — the assistant may name and link the module, nothing more. These
   cover student coursework, assessments, roster, finance, and platform admin data.
   Add a test that a sensitive module's rows cannot be placed in a completion payload.

## Constraints

- Node 22+, ESM, **zero production npm dependencies**, vanilla front-end JS. Match the
  surrounding style.
- Extend `npm test` with synthetic-provider tests for the resolver: unknown id, a
  sensitive module, an inactive module, and a successful native read.
- `public/viewer-page.js` is yours; the GleeWorld-side agent will not touch it.
