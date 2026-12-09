import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The auth-listener helpers must never go through the supabase client: every
// client query calls auth.getSession(), which takes the auth lock that
// gotrue-js is still holding while it awaits onAuthStateChange listeners
// (USER_UPDATED, TOKEN_REFRESHED). That deadlock is what left /reset-password
// on "Updating Password..." forever. So the mock client throws on contact.
const { touched } = vi.hoisted(() => ({
  touched: () => {
    throw new Error('supabase client used inside the auth listener (auth-lock deadlock)');
  },
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: touched,
    from: touched,
    auth: { getSession: touched },
  },
  SUPABASE_URL: 'https://sb.test',
  SUPABASE_PUBLISHABLE_KEY: 'anon-key',
  getTenantHeaders: () => ({ 'x-tenant-slug': 'yo-doc' }),
}));

import { isMemberOfTenant, resolveTenantHost } from '../tenantRedirect';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('isMemberOfTenant (lock-free)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('calls my_tenants over raw fetch with the session token it was handed', async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ slug: 'main' }, { slug: 'yo-doc' }]));

    await expect(isMemberOfTenant('yo-doc', 'tok-123')).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://sb.test/rest/v1/rpc/my_tenants');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok-123');
    expect(headers.apikey).toBe('anon-key');
    expect(headers['x-tenant-slug']).toBe('yo-doc');
  });

  it('is false when the slug is not among the memberships', async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ slug: 'main' }]));
    await expect(isMemberOfTenant('yo-doc', 'tok')).resolves.toBe(false);
  });

  it('fails closed on an HTTP error or a network failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: 'nope' }, 401));
    await expect(isMemberOfTenant('yo-doc', 'tok')).resolves.toBe(false);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(isMemberOfTenant('yo-doc', 'tok')).resolves.toBe(false);
    warn.mockRestore();
  });

  it('is false without a token rather than falling back to the client', async () => {
    await expect(isMemberOfTenant('yo-doc', '')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('resolveTenantHost with a token (lock-free)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads gw_tenants over raw fetch and maps the row to a host', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([{ slug: 'yo-doc', subdomain: 'yo-doc', custom_domain: 'yo-doc.com' }]),
    );
    await expect(resolveTenantHost('yo-doc', 'tok')).resolves.toBe('yo-doc.gleeworld.org');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://sb.test/rest/v1/gw_tenants?select=slug,subdomain,custom_domain&slug=eq.yo-doc&limit=1',
    );
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('falls back to <slug>.gleeworld.org when the lookup fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValue(jsonResponse({}, 500));
    await expect(resolveTenantHost('yo-doc', 'tok')).resolves.toBe('yo-doc.gleeworld.org');
    warn.mockRestore();
  });

  it('short-circuits main without any request', async () => {
    await expect(resolveTenantHost('main', 'tok')).resolves.toBe('gleeworld.org');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
