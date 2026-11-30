import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoginFlow, SessionResult } from '../src/server/auth/viewer';

const site = vi.hoisted(() => ({ login: null as unknown, signIn: [] as unknown[] }));
vi.mock('../src/server/runtime', () => ({ auth: () => (site.login ? { viewer: async () => null, login: site.login } : null) }));
import { POST as logIn } from '../src/pages/api/login';
import { POST as logOut } from '../src/pages/api/logout';
import { nextPage } from '../src/server/auth/login-request';

let result: SessionResult;
beforeEach(() => {
  result = { ok: true, setCookie: '__session=abc; Path=/; HttpOnly' };
  site.signIn = [];
  site.login = {
    web: { apiKey: 'k', authDomain: 'a', projectId: 'p', appId: 'i' },
    createSession: async (idToken: string, options: { secure: boolean }) => { site.signIn.push({ idToken, ...options }); return result; },
    endSession: ({ secure }: { secure: boolean }) => `__session=; Max-Age=0${secure ? '; Secure' : ''}`,
  } satisfies Partial<LoginFlow>;
});

async function post(handler: unknown, { url = 'https://atlas.example/api/login', body = JSON.stringify({ idToken: 'proof' }), headers = { 'x-places-weve-been': '1' } as Record<string, string> } = {}) {
  const request = new Request(url, { method: 'POST', body, headers });
  const response = await (handler as (c: never) => Promise<Response>)({ request, url: new URL(url) } as never);
  const text = await response.text();
  return { status: response.status, cookie: response.headers.get('set-cookie'), data: text.startsWith('{') ? JSON.parse(text) : text };
}

describe('POST /api/login', () => {
  it('sets the session cookie for a listed account', async () => {
    expect(await post(logIn)).toEqual({ status: 200, cookie: '__session=abc; Path=/; HttpOnly', data: { ok: true } });
    expect(site.signIn).toEqual([{ idToken: 'proof', secure: true }]);
  });

  it('says when the email isn’t on the list, and sets nothing', async () => {
    result = { ok: false, reason: 'not-listed', email: 'stranger@example.com' };
    expect(await post(logIn)).toEqual({ status: 403, cookie: null, data: { error: 'not-listed', email: 'stranger@example.com' } });
  });

  it('turns away proof that is invalid or too old', async () => {
    result = { ok: false, reason: 'invalid' };
    expect(await post(logIn)).toMatchObject({ status: 401, cookie: null, data: { error: 'invalid' } });
    result = { ok: false, reason: 'stale' };
    expect(await post(logIn)).toMatchObject({ status: 401, cookie: null, data: { error: 'stale' } });
  });

  it('wants a request that says what it is', async () => {
    for (const body of ['not json', '{}', JSON.stringify({ idToken: 5 }), JSON.stringify({ idToken: '' })]) {
      expect(await post(logIn, { body })).toMatchObject({ status: 400, cookie: null });
    }
    expect(site.signIn).toEqual([]);
  });

  it('ignores requests from other websites, which can’t add the site’s header', async () => {
    expect(await post(logIn, { headers: {} })).toMatchObject({ status: 403, cookie: null });
    expect(site.signIn).toEqual([]);
  });

  it('only marks the cookie Secure when the site is on https, also behind a proxy', async () => {
    await post(logIn, { url: 'http://localhost:4321/api/login' });
    await post(logIn, { url: 'http://localhost:8080/api/login', headers: { 'x-places-weve-been': '1', 'x-forwarded-proto': 'https' } });
    expect(site.signIn).toEqual([{ idToken: 'proof', secure: false }, { idToken: 'proof', secure: true }]);
  });

  it('does not exist where people don’t sign in on the site', async () => {
    site.login = null;
    expect(await post(logIn)).toMatchObject({ status: 404 });
  });
});

describe('POST /api/logout', () => {
  it('clears the session cookie', async () => {
    expect(await post(logOut, { url: 'https://atlas.example/api/logout', body: '' })).toEqual({ status: 200, cookie: '__session=; Max-Age=0; Secure', data: { ok: true } });
  });

  it('ignores requests from other websites', async () => {
    expect(await post(logOut, { url: 'https://atlas.example/api/logout', body: '', headers: {} })).toMatchObject({ status: 403, cookie: null });
  });
});

describe('where the login page sends people afterwards', () => {
  it('goes to a page on this site, otherwise the globe', () => {
    expect(nextPage('/trips/jeju-2025?x=1')).toBe('/trips/jeju-2025?x=1');
    expect(nextPage('/admin')).toBe('/admin');
    for (const bad of [null, '', 'https://evil.example/', '//evil.example', '/\\evil.example', 'trips', '/login', '/api/logout']) expect(nextPage(bad)).toBe('/');
  });

  it('refuses tricks browsers read as another website', () => {
    const bad = ['/\t/evil.com', '/\n/evil.com', '/\r/evil.com', '/\t\\evil.com', '/\\evil.com', '/\\\\evil.com', '///evil.com', '////evil.com', '/\u0000/evil.com', '/\u007f/x', '/trips/a\nb', 'javascript:alert(1)', ' //evil.com', '\t//evil.com', 'https:evil.com', '/login\t'];
    for (const wanted of bad) expect(nextPage(wanted), JSON.stringify(wanted)).toBe('/');
    // What the login page really receives after decoding ?next=%2F%09%2Fevil.com.
    expect(nextPage(new URL('https://atlas.example/login?next=%2F%09%2Fevil.com').searchParams.get('next'))).toBe('/');
  });

  it('keeps ordinary paths, queries and fragments, and normalises dots', () => {
    expect(nextPage('/')).toBe('/');
    expect(nextPage('/trips/jeju-2025')).toBe('/trips/jeju-2025');
    expect(nextPage('/admin?tab=people#top')).toBe('/admin?tab=people#top');
    expect(nextPage('/trips/a%20b?x=%2F%2Fevil.com')).toBe('/trips/a%20b?x=%2F%2Fevil.com');
    // Still-encoded characters are plain path text to a browser, so they stay on this site.
    expect(nextPage('/%09/evil.com')).toBe('/%09/evil.com');
    expect(nextPage('/%2F/evil.com')).toBe('/%2F/evil.com');
    expect(nextPage('/a/../trips/x')).toBe('/trips/x');
    expect(nextPage('/a/../../login')).toBe('/');
    expect(nextPage('/trips/x/../../api/logout')).toBe('/');
  });
});
