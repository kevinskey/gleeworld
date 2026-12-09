// Cross-tenant sign-in handoff.
//
// A tenant user who signs in on gleeworld.org (or on the wrong subdomain)
// used to get a raw alert() and a bounce to /auth on their own site, where
// they had to type their password a second time — because the guard called
// signOut() before redirecting. This module resolves where they actually
// belong and hands the live session across, so the redirect lands them
// signed in.
//
// Why a token handoff works: every tenant's bootstrap points at the SAME
// Supabase instance (supabase.gleeworld.org) with the same anon key, so an
// access token minted on gleeworld.org is valid on <tenant>.gleeworld.org.
// It's only localStorage — which is origin-scoped — that doesn't follow the
// browser across the subdomain boundary. Passing the tokens in the URL
// fragment is the same mechanism the magic-link flow already uses
// (see AuthCallback.tsx); fragments are never sent to the server, and
// AuthCallback strips them via history.replaceState once consumed.
//
// If tenants are ever split onto separate Supabase projects, this handoff
// MUST be reduced to a plain redirect — a token from project A is not
// valid against project B.

import {
  supabase,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  getTenantHeaders,
} from '@/integrations/supabase/client';

const ROOT_DOMAIN = 'gleeworld.org';

export interface TenantHostRow {
  slug: string;
  subdomain: string | null;
  custom_domain: string | null;
}

/**
 * Turn a gw_tenants row into the host to send the user to.
 *
 * The `subdomain` column is not normalized: some rows hold a full host
 * ('demo-choir.gleeworld.org', 'gleeworld.org') and others hold a bare
 * label ('kevin'). Treating every value as a label produces
 * 'gleeworld.org.gleeworld.org' — the bug in PlatformTenantsPortal's local
 * tenantUrl() helper. Detect which form we have by looking for a dot.
 *
 * custom_domain is deliberately NOT preferred: this is a recovery path
 * where landing successfully is the entire point, and custom domains are
 * the least reliable hosts we have (a Cloudflare-proxied record sends the
 * SPA into a reload loop until it's grey-clouded, and the provisioning
 * verification gate only ever probes the gleeworld.org host). The canonical
 * subdomain is always provisioned. Callers wanting branded-domain behavior
 * should use tenantPublicHostFromRow below.
 */
export function tenantHostFromRow(row: TenantHostRow | null, slug: string): string {
  if (slug === 'main') return ROOT_DOMAIN;
  const sub = row?.subdomain?.trim();
  if (sub) return sub.includes('.') ? sub : `${sub}.${ROOT_DOMAIN}`;
  return `${slug}.${ROOT_DOMAIN}`;
}

/**
 * The column stores a bare host ('example.org'), but the admin field that
 * writes it accepts free text, so tolerate a pasted 'https://example.org/'.
 */
function normalizeCustomDomain(raw: string | null | undefined): string {
  const v = (raw ?? '').trim().toLowerCase();
  if (!v) return '';
  return v.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

/**
 * Turn a gw_tenants row into the host to SHOW the tenant's own audience —
 * "View site", share links, anything the public is meant to see.
 *
 * The inverse preference of tenantHostFromRow, and deliberately so. That one
 * is a recovery path where landing successfully is all that matters, so it
 * takes the always-provisioned subdomain. Here the branded host IS the point:
 * an admin who has configured example.org does not want to be handed
 * example.gleeworld.org. Falls back to the canonical subdomain when no custom
 * domain is set.
 *
 * Caveat worth knowing: a custom domain is only as good as its DNS. A
 * Cloudflare-proxied record sends the SPA into a reload loop until it is
 * grey-clouded, and provisioning never verifies the custom host — so this
 * link can point somewhere broken while the subdomain works fine.
 */
export function tenantPublicHostFromRow(row: TenantHostRow | null, slug: string): string {
  return normalizeCustomDomain(row?.custom_domain) || tenantHostFromRow(row, slug);
}

/**
 * PostgREST call that never touches the auth client. For code that runs
 * INSIDE a supabase.auth.onAuthStateChange listener.
 *
 * Every query through the supabase client first calls auth.getSession() to
 * fetch the bearer token, and getSession() takes the auth client's internal
 * lock. gotrue-js fires listeners — and awaits them — while that same lock
 * is still held for USER_UPDATED (updateUser) and TOKEN_REFRESHED (the
 * auto-refresh tick). A listener that awaits a client query is therefore
 * waiting on a lock that is waiting on the listener, and the auth client is
 * wedged for the life of the page: updateUser() never resolves, every later
 * auth call queues behind it.
 *
 * That is what hung /reset-password on "Updating Password..." (yo-doc.com,
 * 2026-12-09) for a member whose JWT named another of her tenants: the
 * mismatch guard in AuthContext awaited isMemberOfTenant() on USER_UPDATED.
 * Reproduced against @supabase/auth-js 2.70.0. The listener already holds
 * the session, so send its access token by hand instead.
 */
async function restWithToken<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...getTenantHeaders(),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Look up the tenant's host. Falls back to `<slug>.gleeworld.org` on any
 * failure — a wrong-but-plausible host beats blocking the redirect, since
 * the fallback is correct for the overwhelming majority of tenants.
 *
 * Pass `accessToken` when calling from an onAuthStateChange listener (see
 * restWithToken). Without it the lookup goes through the supabase client,
 * which is fine anywhere else.
 */
export async function resolveTenantHost(slug: string, accessToken?: string): Promise<string> {
  if (slug === 'main') return ROOT_DOMAIN;
  try {
    let row: TenantHostRow | null;
    if (accessToken) {
      const rows = await restWithToken<TenantHostRow[]>(
        `gw_tenants?select=slug,subdomain,custom_domain&slug=eq.${encodeURIComponent(slug)}&limit=1`,
        accessToken,
      );
      row = rows[0] ?? null;
    } else {
      const { data, error } = await supabase
        .from('gw_tenants')
        .select('slug, subdomain, custom_domain')
        .eq('slug', slug)
        .maybeSingle();
      if (error) throw error;
      row = (data as TenantHostRow) ?? null;
    }
    return tenantHostFromRow(row, slug);
  } catch (e) {
    console.warn('[auth] tenant host lookup failed, using default host', e);
    return tenantHostFromRow(null, slug);
  }
}

/**
 * True when the signed-in user has a gw_tenant_members row for `slug`.
 *
 * Used by AuthContext's mismatch guard: a person whose JWT names another
 * of their tenants is still a legitimate visitor of this site when they are
 * a member here too (e.g. someone a playlist was shared with by email —
 * 20261008160000). current_tenant_id() honours this site's x-tenant-slug for
 * members, so RLS already scopes them to this tenant; no JWT pivot needed.
 *
 * Fails closed: any error reads as "not a member", which keeps the old
 * redirect behaviour.
 *
 * `accessToken` is required because the only caller is the auth listener,
 * which must not go through the supabase client (see restWithToken).
 */
export async function isMemberOfTenant(slug: string, accessToken: string): Promise<boolean> {
  if (!slug || !accessToken) return false;
  try {
    // Deliberately not supabase.rpc(): this runs inside the auth listener,
    // where the supabase client deadlocks. See restWithToken.
    const data = await restWithToken<Array<{ slug: string | null }>>(
      'rpc/my_tenants',
      accessToken,
      { method: 'POST', body: '{}' },
    );
    return (data ?? []).some((t) => t.slug === slug);
  } catch (e) {
    console.warn('[auth] membership lookup failed; treating as non-member', e);
    return false;
  }
}

/**
 * Build the URL that lands the user signed in on their own tenant.
 *
 * With tokens: /auth/callback#access_token=…&refresh_token=… — AuthCallback
 * calls setSession() and routes onward. Without them: plain /auth, so the
 * user at least arrives at the right site's login form.
 */
export function buildTenantHandoffUrl(
  host: string,
  tokens: { accessToken?: string | null; refreshToken?: string | null },
  next = '/dashboard',
): string {
  const { accessToken, refreshToken } = tokens;
  if (!accessToken || !refreshToken) {
    return `https://${host}/auth`;
  }
  const frag = new URLSearchParams({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  return `https://${host}/auth/callback?next=${encodeURIComponent(next)}#${frag.toString()}`;
}
