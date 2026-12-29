# DaHomey connected music workspaces — staged integration

DaHomey loads the actual GleeWorld Studio and Reading Music routes in a designated
cross-origin frame. No session data, passwords, project files or provider tokens
are posted to DaHomey. The existing Supabase client, owner/tenant RLS, route
guards, subscription checks and actual Studio/Reading Music implementations
remain authoritative. A designated frame uses a memory-only login; closing the
frame discards this browser session. Normal GleeWorld tabs retain existing auth.

## Deployment gate

The public Nginx vhost is managed separately from this repository. Before enabling
the DaHomey flag, the operator must explicitly configure framing on the approved
tenant host. Do not remove framing restrictions globally or proxy around them.
Only the tool launch URLs, their Studio/editor child URLs and the authentication
and required account/profile gate routes should opt into the response header
`Content-Security-Policy: frame-ancestors https://dahomey.app` (preserve all
other existing CSP directives). An X-Frame-Options DENY/SAMEORIGIN response on
those routes must be removed only for that deliberately enabled route group.
Keep unrelated pages protected. Verify actual response headers after deployment,
including redirects and SPA index fallback, and that unrelated parent origins are
rejected. Do not send credentials to DaHomey or change tenant memberships.

Deploy GleeWorld through the guarded scripts/deploy-frontend.sh process only
after the branch is reviewed and tests pass. The existing production deploy
requires the authorized droplet SSH connection. Do not enable the DaHomey flag
until the patched GleeWorld bundle and edge policy are live.

## Acceptance tests, disposable existing GleeWorld account

- iPhone/iPad WebKit and Mac Safari: open both tools from DaHomey, sign in inside
  the genuine provider origin, check the correct tenant and existing owner-scoped
  projects, no duplicate dashboard/sidebar, no horizontal page overflow.
- Studio: create a synthetic session, import a user-owned test audio asset,
  record microphone (prompt), edit/cut/undo, adjust mixer, export a mix and
  reopen the project. Test MIDI on platforms with support; verify native hardware
  and WKWebView separately. Check frame closure stops audio/recording.
- Sight Reading: actual Reading Music sight-singing, rhythm and pitch exercises,
  permission prompts, feedback, and progress on the same test account.
- Close the frame and switch DaHomey accounts; the next connected frame must
  require independent GleeWorld authentication. Verify no stored Supabase session
  or cross-origin auth payload was created. Test expired account/incorrect
  tenant, browser storage policy, downloads, network interruption and reload.
- Test top-level GleeWorld login and normal route layout unchanged. If any gate,
  iframe permission or Safari storage restriction fails, keep DaHomey disabled.
