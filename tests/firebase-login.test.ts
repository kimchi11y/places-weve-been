/**
 * Signing in against the real Auth and Firestore emulators (`npm run test:emulators`): a Google
 * account signs in, the login route answers with a session cookie, and the middleware then lets the
 * cookie through or not depending on the Allowlist in Firestore. Skipped when the emulators aren't running.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firestoreAllowlist } from '../src/server/auth/allowlist';
import { firebaseAuth, SESSION_COOKIE } from '../src/server/auth/firebase-session';
import { viewerMayEdit, type Auth } from '../src/server/auth/viewer';
import { authEmulatorUp, clearAuth, clearFirestore, emulatorAuth, emulatorFirestore, emulatorsUp } from './firebase-emulator';

const site = vi.hoisted(() => ({ auth: null as Auth | null }));
vi.mock('astro:middleware', () => ({ defineMiddleware: (handler: unknown) => handler }));
vi.mock('../src/server/runtime', () => ({ auth: () => site.auth, canEdit: (viewer: never) => viewerMayEdit(() => false)(viewer) }));
import { POST as logIn } from '../src/pages/api/login';
import { POST as logOut } from '../src/pages/api/logout';
import { onRequest } from '../src/middleware';

const ready = emulatorsUp() && authEmulatorUp();
const web = { apiKey: 'fake', authDomain: 'demo-places.firebaseapp.com', projectId: 'demo-places', appId: 'x' };
const emulator = (path: string) => `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/${path}`;

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** What the browser would get from Firebase after Continue with Google, using the emulator's pretend Google. */
async function googleIdToken(email: string, { verified = true } = {}) {
  const google = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({ sub: `g-${email}`, email, email_verified: verified })}.`;
  const response = await fetch(emulator('identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestUri: 'http://localhost', postBody: `id_token=${google}&providerId=google.com`, returnIdpCredential: true, returnSecureToken: true }),
  });
  const { idToken } = await response.json();
  if (!idToken) throw new Error('the Auth emulator gave no token');
  return idToken as string;
}

/**
 * What the browser gets after opening an emailed link: the emulator keeps the link's one-time code
 * (a real project would have mailed it), and signing in with it gives the same kind of ID token.
 */
async function emailLinkIdToken(email: string, { verifiedCode = true } = {}) {
  const sent = await fetch(emulator('identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=fake'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestType: 'EMAIL_SIGNIN', email, continueUrl: 'https://atlas.example/login' }),
  });
  if (!sent.ok) throw new Error('the Auth emulator would not send a link');
  const { oobCodes } = await (await fetch(emulator('emulator/v1/projects/demo-places/oobCodes'))).json();
  const code = [...oobCodes].reverse().find((c: { email: string; requestType: string }) => c.email === email && c.requestType === 'EMAIL_SIGNIN');
  const response = await fetch(emulator('identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink?key=fake'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, oobCode: verifiedCode ? code.oobCode : 'not-a-code' }),
  });
  const { idToken } = await response.json();
  if (!idToken) throw new Error('the Auth emulator gave no token');
  return idToken as string;
}

async function post(handler: unknown, path: string, body: object = {}) {
  const url = `https://atlas.example${path}`;
  const request = new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'x-places-weve-been': '1' } });
  const response = await (handler as (c: never) => Promise<Response>)({ request, url: new URL(url) } as never);
  return { status: response.status, cookie: response.headers.get('set-cookie'), data: await response.json() };
}
const cookieOf = (setCookie: string | null) => setCookie!.split(';')[0];

async function visit(path: string, cookie?: string, method = 'GET') {
  const request = new Request(`https://atlas.example${path}`, { method, headers: { ...(cookie ? { cookie } : {}), 'x-places-weve-been': '1' } });
  const locals: Record<string, unknown> = {};
  const next = vi.fn(async () => new Response('the page'));
  const rewrite = vi.fn(async () => new Response('refusal', { status: 403 }));
  const response = (await onRequest({ url: new URL(request.url), request, locals, rewrite } as never, next)) as Response;
  return { status: response.status, location: response.headers.get('location'), let: next.mock.calls.length === 1, locals };
}

describe.skipIf(!ready)('signing in with Google, on the Auth and Firestore emulators', () => {
  let now: number;
  const people = () => firestoreAllowlist(emulatorFirestore());
  beforeEach(async () => {
    await Promise.all([clearFirestore(), clearAuth()]);
    now = Date.now();
    site.auth = firebaseAuth({ auth: emulatorAuth(), allowlist: people(), firstEditor: 'ana@example.com', web, now: () => now });
  });

  it('seeds the first editor on first start, who can then sign in and edit', async () => {
    expect(await people().list()).toEqual([]);
    const login = await post(logIn, '/api/login', { idToken: await googleIdToken('Ana@Example.com') });
    expect(login.status).toBe(200);
    expect(await people().list()).toEqual([{ email: 'ana@example.com', editor: true }]);

    const cookie = cookieOf(login.cookie);
    expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect(login.cookie).toMatch(/HttpOnly/);
    expect(login.cookie).toContain(`Max-Age=${14 * 24 * 60 * 60}`);
    expect(await visit('/', cookie)).toMatchObject({ status: 200, let: true, locals: { viewer: { email: 'ana@example.com', editor: true } } });
    expect(await visit('/admin', cookie)).toMatchObject({ status: 200, let: true });
  });

  it('never seeds again once someone can edit, even if the first editor is gone', async () => {
    await people().add('bo@example.com', true);
    await post(logIn, '/api/login', { idToken: await googleIdToken('bo@example.com') });
    expect((await people().list()).map((p) => p.email)).toEqual(['bo@example.com']);
  });

  it('gives family a session but not the editor', async () => {
    await people().add('ana@example.com', true);
    await people().add('grandma@example.com', false);
    const login = await post(logIn, '/api/login', { idToken: await googleIdToken('grandma@example.com') });
    const cookie = cookieOf(login.cookie);
    expect(await visit('/trips/jeju-2025', cookie)).toMatchObject({ status: 200, let: true });
    expect(await visit('/admin', cookie)).toMatchObject({ status: 403, let: false });
    expect(await visit('/admin/api/trips', cookie, 'POST')).toMatchObject({ status: 403, let: false });
  });

  it('gives an unlisted account the not-on-the-list answer and no session', async () => {
    await people().add('ana@example.com', true);
    const login = await post(logIn, '/api/login', { idToken: await googleIdToken('stranger@example.com') });
    expect(login).toMatchObject({ status: 403, cookie: null, data: { error: 'not-listed', email: 'stranger@example.com' } });
  });

  it('lets a listed email in with an emailed link: a session, with the editor if they are one', async () => {
    await people().add('ana@example.com', true);
    await people().add('grandma@example.com', false);
    const ana = await post(logIn, '/api/login', { idToken: await emailLinkIdToken('ana@example.com') });
    expect(ana.status).toBe(200);
    expect(await visit('/admin', cookieOf(ana.cookie))).toMatchObject({ status: 200, let: true });
    const grandma = await post(logIn, '/api/login', { idToken: await emailLinkIdToken('grandma@example.com') });
    expect(await visit('/', cookieOf(grandma.cookie))).toMatchObject({ let: true, locals: { viewer: { email: 'grandma@example.com', editor: false } } });
  });

  it('gives an unlisted email that completes a link the not-on-the-list answer and no session', async () => {
    await people().add('ana@example.com', true);
    const login = await post(logIn, '/api/login', { idToken: await emailLinkIdToken('stranger@example.com') });
    expect(login).toMatchObject({ status: 403, cookie: null, data: { error: 'not-listed', email: 'stranger@example.com' } });
  });

  it('turns away a link code that was never issued', async () => {
    await expect(emailLinkIdToken('ana@example.com', { verifiedCode: false })).rejects.toThrow(/no token/);
  });

  it('turns away forged cookies and ID tokens that were never issued', async () => {
    await people().add('ana@example.com', true);
    expect(await post(logIn, '/api/login', { idToken: 'not.a.token' })).toMatchObject({ status: 401, cookie: null });
    expect(await visit('/', `${SESSION_COOKIE}=forged`)).toMatchObject({ status: 302, location: '/login', let: false });
    expect(await visit('/photos/p1/full', `${SESSION_COOKIE}=forged`)).toMatchObject({ status: 403, let: false });
  });

  it('does not accept an old sign-in', async () => {
    await people().add('ana@example.com', true);
    const idToken = await googleIdToken('ana@example.com');
    now += 10 * 60_000;
    expect(await post(logIn, '/api/login', { idToken })).toMatchObject({ status: 401, cookie: null, data: { error: 'stale' } });
  });

  it('refuses an account Google hasn’t verified the email of', async () => {
    await people().add('ana@example.com', true);
    expect(await post(logIn, '/api/login', { idToken: await googleIdToken('ana@example.com', { verified: false }) })).toMatchObject({ status: 401, cookie: null });
  });

  it('cuts someone off within a minute of being removed from the Allowlist', async () => {
    await people().add('grandma@example.com', false);
    const cookie = cookieOf((await post(logIn, '/api/login', { idToken: await googleIdToken('grandma@example.com') })).cookie);
    expect(await visit('/', cookie)).toMatchObject({ let: true });
    await people().remove('grandma@example.com');
    now += 30_000;
    expect(await visit('/', cookie)).toMatchObject({ let: true });
    now += 31_000;
    expect(await visit('/', cookie)).toMatchObject({ status: 302, location: '/login', let: false });
    // and can't sign in again either
    expect(await post(logIn, '/api/login', { idToken: await googleIdToken('grandma@example.com') })).toMatchObject({ status: 403 });
  });

  it('takes the editor away within a minute of the editor flag being cleared', async () => {
    await people().add('ana@example.com', true);
    await people().add('bo@example.com', true); // somebody else stays an editor
    const cookie = cookieOf((await post(logIn, '/api/login', { idToken: await googleIdToken('ana@example.com') })).cookie);
    expect(await visit('/admin', cookie)).toMatchObject({ let: true });
    await people().add('ana@example.com', false);
    now += 61_000;
    expect(await visit('/admin', cookie)).toMatchObject({ status: 403, let: false });
    expect(await visit('/', cookie)).toMatchObject({ let: true });
  });

  it('logging out clears the cookie', async () => {
    const out = await post(logOut, '/api/logout');
    expect(out.cookie).toMatch(new RegExp(`^${SESSION_COOKIE}=; .*Max-Age=0`));
  });
});

describe.skipIf(!emulatorsUp())('the Allowlist in Firestore', () => {
  beforeEach(clearFirestore);

  it('keeps one document per lowercased email with an editor flag', async () => {
    const list = people();
    await list.add(' Ana@Example.com ', true);
    await list.add('bo@example.com', false);
    expect(await list.get('ANA@example.com')).toEqual({ email: 'ana@example.com', editor: true });
    expect(await list.get('nobody@example.com')).toBeNull();
    expect(await list.list()).toEqual([{ email: 'ana@example.com', editor: true }, { email: 'bo@example.com', editor: false }]);
    expect((await emulatorFirestore().collection('allowlist').doc('ana@example.com').get()).data()).toEqual({ email: 'ana@example.com', editor: true });
  });

  it('knows whether anyone can edit, and changes or removes people', async () => {
    const list = people();
    expect(await list.hasEditor()).toBe(false);
    await list.add('bo@example.com', false);
    expect(await list.hasEditor()).toBe(false);
    await list.add('bo@example.com', true);
    expect(await list.hasEditor()).toBe(true);
    await list.add('cy@example.com', false);
    await expect(list.remove('bo@example.com')).rejects.toThrow(/only editor/);
    await list.add('di@example.com', true);
    await list.remove('bo@example.com');
    expect(await list.list()).toEqual([{ email: 'cy@example.com', editor: false }, { email: 'di@example.com', editor: true }]);
  });

  it('rejects things that can’t be email addresses', async () => {
    await expect(people().add('a/b@example.com', false)).rejects.toThrow(/email address/);
    await expect(people().get('  ')).rejects.toThrow(/email address/);
  });

  const people = () => firestoreAllowlist(emulatorFirestore());
});
