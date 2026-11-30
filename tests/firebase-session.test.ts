import { beforeEach, describe, expect, it } from 'vitest';
import { cachedAllowlist, normalizeEmail, seedAllowlist, type Allowlist, type AllowlistEntry } from '../src/server/auth/allowlist';
import { firebaseAuth, SESSION_COOKIE, type SessionAuth } from '../src/server/auth/firebase-session';

/** An Allowlist kept in memory that counts how often it is asked, like Firestore would be. */
function memoryAllowlist(entries: AllowlistEntry[] = []) {
  const map = new Map(entries.map((e) => [e.email, e]));
  const reads = { get: 0, hasEditor: 0 };
  const list: Allowlist = {
    async get(email) { reads.get++; return map.get(email.toLowerCase()) ?? null; },
    async hasEditor() { reads.hasEditor++; return [...map.values()].some((e) => e.editor); },
    async list() { return [...map.values()]; },
    async add(email, editor) { map.set(normalizeEmail(email), { email: normalizeEmail(email), editor }); },
    async remove(email) { map.delete(email.toLowerCase()); },
  };
  return { list, map, reads };
}

const NOW = 1_800_000_000_000;
type Claims = { email?: string; email_verified?: boolean; auth_time: number };
/** Firebase Auth, minus the network: an ID token is just a name for some claims. */
function fakeAuth() {
  const idTokens = new Map<string, Claims>();
  const cookies = new Map<string, Claims>();
  const auth: SessionAuth = {
    async verifyIdToken(token) { const c = idTokens.get(token); if (!c) throw new Error('bad token'); return c; },
    async createSessionCookie(token, { expiresIn }) { cookies.set(`session-of-${token}`, idTokens.get(token)!); void expiresIn; return `session-of-${token}`; },
    async verifySessionCookie(cookie) { const c = cookies.get(cookie); if (!c) throw new Error('bad cookie'); return c; },
  };
  return { auth, idTokens, cookies };
}
const request = (cookie?: string) => new Request('https://atlas.example/', { headers: cookie ? { cookie: `theme=dark; ${SESSION_COOKIE}=${cookie}; other=1` } : {} });
const web = { apiKey: 'k', authDomain: 'a.firebaseapp.com', projectId: 'p', appId: 'i' };

describe('the Allowlist cache', () => {
  it('asks Firestore once a minute at most, then looks again', async () => {
    const { list, map, reads } = memoryAllowlist([{ email: 'ana@example.com', editor: false }]);
    let now = NOW;
    const cached = cachedAllowlist(list, { now: () => now });
    expect(await cached.get('Ana@Example.com')).toEqual({ email: 'ana@example.com', editor: false });
    await cached.get('ana@example.com');
    expect(reads.get).toBe(1);

    map.delete('ana@example.com');
    now += 59_000;
    expect(await cached.get('ana@example.com')).not.toBeNull(); // still remembered
    now += 2_000;
    expect(await cached.get('ana@example.com')).toBeNull(); // cut off within the minute
    expect(reads.get).toBe(2);
  });

  it('remembers who is not listed too, and can be made to look again', async () => {
    const { list, reads } = memoryAllowlist();
    const cached = cachedAllowlist(list, { now: () => NOW });
    await cached.get('x@example.com');
    await cached.get('x@example.com');
    expect(reads.get).toBe(1);
    await cached.get('x@example.com', { fresh: true });
    expect(reads.get).toBe(2);
  });
});

describe('the first editor', () => {
  it('seeds an empty Allowlist with the editor from setup', async () => {
    const { list, map } = memoryAllowlist();
    await seedAllowlist(list, ' Ana@Example.com ');
    expect([...map.values()]).toEqual([{ email: 'ana@example.com', editor: true }]);
  });

  it('leaves the Allowlist alone once someone can edit', async () => {
    const { list, map } = memoryAllowlist([{ email: 'bo@example.com', editor: true }]);
    await seedAllowlist(list, 'ana@example.com');
    expect([...map.keys()]).toEqual(['bo@example.com']);
  });

  it('does nothing without a first editor', async () => {
    const { list, map } = memoryAllowlist();
    await seedAllowlist(list, undefined);
    expect(map.size).toBe(0);
  });
});

describe('signing in', () => {
  let t: ReturnType<typeof fakeAuth>;
  let people: ReturnType<typeof memoryAllowlist>;
  let now: number;
  const make = (firstEditor?: string) => firebaseAuth({ auth: t.auth, allowlist: people.list, firstEditor, web, now: () => now });
  beforeEach(() => {
    t = fakeAuth();
    people = memoryAllowlist([{ email: 'ana@example.com', editor: true }, { email: 'grandma@example.com', editor: false }]);
    now = NOW;
    t.idTokens.set('ana', { email: 'Ana@Example.com', email_verified: true, auth_time: NOW / 1000 - 5 });
    t.idTokens.set('grandma', { email: 'grandma@example.com', email_verified: true, auth_time: NOW / 1000 - 5 });
    t.idTokens.set('stranger', { email: 'stranger@example.com', email_verified: true, auth_time: NOW / 1000 - 5 });
  });

  it('gives a listed account a 14-day session cookie nobody’s scripts can read', async () => {
    const result = await make().login!.createSession('grandma', { secure: true });
    expect(result).toMatchObject({ ok: true });
    const setCookie = (result as { setCookie: string }).setCookie;
    expect(setCookie).toContain(`${SESSION_COOKIE}=session-of-grandma`);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/Secure/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).toContain(`Max-Age=${14 * 24 * 60 * 60}`);
    expect((await make().login!.createSession('grandma', { secure: false }) as { setCookie: string }).setCookie).not.toMatch(/Secure/);
  });

  it('gives no session to an account that is not on the list', async () => {
    expect(await make().login!.createSession('stranger', { secure: true })).toEqual({ ok: false, reason: 'not-listed', email: 'stranger@example.com' });
    expect(t.cookies.size).toBe(0);
  });

  it('looks at the Allowlist afresh at sign-in, so someone just added gets in', async () => {
    const auth = make();
    await auth.login!.createSession('stranger', { secure: true });
    await people.list.add('Stranger@example.com', false);
    expect(await auth.login!.createSession('stranger', { secure: true })).toMatchObject({ ok: true });
  });

  it('refuses proof that is not valid, not verified, or not recent', async () => {
    const auth = make();
    expect(await auth.login!.createSession('garbage', { secure: true })).toMatchObject({ ok: false, reason: 'invalid' });
    t.idTokens.set('unverified', { email: 'ana@example.com', email_verified: false, auth_time: NOW / 1000 });
    expect(await auth.login!.createSession('unverified', { secure: true })).toMatchObject({ ok: false, reason: 'invalid' });
    t.idTokens.set('noemail', { auth_time: NOW / 1000 });
    expect(await auth.login!.createSession('noemail', { secure: true })).toMatchObject({ ok: false, reason: 'invalid' });
    now += 6 * 60_000; // signed in six minutes ago: Firebase wants five at most
    expect(await auth.login!.createSession('ana', { secure: true })).toMatchObject({ ok: false, reason: 'stale' });
  });

  it('logging out clears the cookie', () => {
    expect(make().login!.endSession({ secure: true })).toMatch(/^__session=; .*Max-Age=0/);
  });

  describe('every request after that', () => {
    const signedIn = async (who: string) => { const r = await make().login!.createSession(who, { secure: true }); return (r as { setCookie: string }).setCookie.match(/=([^;]+)/)![1]; };

    it('knows the viewer from the cookie, and whether they may edit', async () => {
      const auth = make();
      expect(await auth.viewer(request(await signedIn('ana')))).toEqual({ email: 'ana@example.com', editor: true });
      expect(await auth.viewer(request(await signedIn('grandma')))).toEqual({ email: 'grandma@example.com', editor: false });
    });

    it('turns away requests without a session, without asking anyone anything', async () => {
      const auth = make();
      expect(await auth.viewer(request())).toBeNull();
      expect(await auth.viewer(request('forged'))).toBeNull();
      expect(people.reads.get).toBe(0);
    });

    it('cuts off someone removed from the Allowlist within a minute', async () => {
      const auth = make();
      const cookie = await signedIn('grandma');
      expect(await auth.viewer(request(cookie))).not.toBeNull();
      await people.list.remove('grandma@example.com');
      expect(await auth.viewer(request(cookie))).not.toBeNull(); // within the minute
      now += 61_000;
      expect(await auth.viewer(request(cookie))).toBeNull();
    });

    it('takes editing away within a minute too', async () => {
      const auth = make();
      const cookie = await signedIn('ana');
      await auth.viewer(request(cookie));
      await people.list.add('ana@example.com', false);
      now += 61_000;
      expect(await auth.viewer(request(cookie))).toEqual({ email: 'ana@example.com', editor: false });
    });

    it('seeds the first editor on first use, and never looks again once someone can edit', async () => {
      people = memoryAllowlist();
      const auth = make('ana@example.com');
      t.idTokens.set('ana', { email: 'ana@example.com', email_verified: true, auth_time: NOW / 1000 });
      const result = await auth.login!.createSession('ana', { secure: true });
      expect(result).toMatchObject({ ok: true });
      await auth.login!.createSession('ana', { secure: true });
      await auth.viewer(request('session-of-ana'));
      expect(people.reads.hasEditor).toBe(1);
      expect(people.map.get('ana@example.com')).toEqual({ email: 'ana@example.com', editor: true });
    });

    it('does not touch Firestore for the seed when nobody signs in', async () => {
      people = memoryAllowlist();
      const auth = make('ana@example.com');
      await auth.viewer(request());
      expect(people.reads.hasEditor).toBe(0);
    });
  });

  it('hands the login page the web config', () => {
    expect(make().login!.web).toEqual(web);
  });
});
