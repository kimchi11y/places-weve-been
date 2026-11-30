/**
 * The People API behind the editor's People screen, on the Firestore emulator (`npm run test:emulators`):
 * the request handlers, the Firestore Allowlist and Firebase sign-in together. Skipped when the emulators aren't running.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firestoreAllowlist } from '../src/server/auth/allowlist';
import { firebaseAuth, SESSION_COOKIE, type SessionAuth } from '../src/server/auth/firebase-session';
import { viewerMayEdit, type Auth } from '../src/server/auth/viewer';
import { clearFirestore, emulatorFirestore, emulatorsUp } from './firebase-emulator';

const site = vi.hoisted(() => ({ auth: null as Auth | null }));
vi.mock('astro:middleware', () => ({ defineMiddleware: (handler: unknown) => handler }));
vi.mock('../src/server/runtime', () => ({
  auth: () => site.auth,
  people: () => site.auth?.people ?? null,
  canEdit: (viewer: never) => viewerMayEdit(() => false)(viewer),
}));
import { DELETE as removePerson, PUT as setEditor } from '../src/pages/admin/api/people/[email]';
import { GET as listPeople, POST as addPerson } from '../src/pages/admin/api/people/index';
import { onRequest } from '../src/middleware';

const web = { apiKey: 'k', authDomain: 'a.firebaseapp.com', projectId: 'p', appId: 'i' };
const people = () => firestoreAllowlist(emulatorFirestore());
/** A session cookie is just the email, here */
const sessionAuth: SessionAuth = {
  async verifyIdToken() { throw new Error('not used'); },
  async createSessionCookie() { throw new Error('not used'); },
  async verifySessionCookie(cookie) { return { email: cookie }; },
};

type Handler = (context: never) => unknown;
/** Asks as `as`, through the middleware first, like the site does. */
async function ask(handler: Handler, as: string | null, { method = 'GET', params = {}, body }: { method?: string; params?: Record<string, string>; body?: object } = {}) {
  const url = 'https://atlas.example/admin/api/people';
  const request = new Request(url, {
    method,
    body: body && JSON.stringify(body),
    headers: { 'x-places-weve-been': '1', ...(as ? { cookie: `${SESSION_COOKIE}=${as}` } : {}) },
  });
  const locals: Record<string, unknown> = {};
  let response: Response | undefined;
  const next = async () => (response = (await handler({ request, params, locals } as never)) as Response);
  const answer = (await onRequest({ url: new URL(url), request, locals, rewrite: vi.fn() } as never, next as never)) as Response;
  return { status: answer.status, data: await answer.json(), reached: !!response };
}

if (emulatorsUp()) vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 }); // a cold emulator is slow the first time

describe.skipIf(!emulatorsUp())('the People API, on the Firestore emulator', () => {
  let now: number;
  beforeEach(async () => {
    await clearFirestore();
    now = Date.now();
    site.auth = firebaseAuth({ auth: sessionAuth, allowlist: people(), web, now: () => now });
    await people().add('ana@example.com', true);
    await people().add('grandma@example.com', false);
  });

  it('lists everyone, and who is asking', async () => {
    const { status, data } = await ask(listPeople, 'ana@example.com');
    expect(status).toBe(200);
    expect(data).toEqual({ you: 'ana@example.com', people: [{ email: 'ana@example.com', editor: true }, { email: 'grandma@example.com', editor: false }] });
  });

  it('adds someone, lowercased, who can then sign in', async () => {
    const { status, data } = await ask(addPerson, 'ana@example.com', { method: 'POST', body: { email: ' Bo@Example.com ', editor: false } });
    expect(status).toBe(201);
    expect(data).toEqual({ email: 'bo@example.com', editor: false });
    expect(await people().get('bo@example.com')).toEqual({ email: 'bo@example.com', editor: false });
  });

  it('answers a bad email or a person already listed without changing anything', async () => {
    expect((await ask(addPerson, 'ana@example.com', { method: 'POST', body: { email: 'nonsense', editor: false } })).status).toBe(400);
    expect((await ask(addPerson, 'ana@example.com', { method: 'POST', body: { email: 'a/b@example.com', editor: false } })).status).toBe(400);
    const again = await ask(addPerson, 'ana@example.com', { method: 'POST', body: { email: 'GRANDMA@example.com', editor: true } });
    expect(again).toMatchObject({ status: 409 });
    expect((await people().get('grandma@example.com'))?.editor).toBe(false);
  });

  it('promotes and demotes', async () => {
    const promoted = await ask(setEditor, 'ana@example.com', { method: 'PUT', params: { email: 'grandma@example.com' }, body: { editor: true } });
    expect(promoted).toMatchObject({ status: 200, data: { email: 'grandma@example.com', editor: true } });
    const demoted = await ask(setEditor, 'ana@example.com', { method: 'PUT', params: { email: 'ana@example.com' }, body: { editor: false } });
    expect(demoted.status).toBe(200);
    expect((await people().get('ana@example.com'))?.editor).toBe(false);
  });

  it('refuses to demote the last editor, with a message the screen can show', async () => {
    const refused = await ask(setEditor, 'ana@example.com', { method: 'PUT', params: { email: 'ana@example.com' }, body: { editor: false } });
    expect(refused.status).toBe(409);
    expect(refused.data.error).toBe('ana@example.com is the only editor, so they can’t be made a viewer. Make someone else an editor first.');
    expect((await people().get('ana@example.com'))?.editor).toBe(true);
  });

  it('removes anyone, an editor themselves included, unless they are the last editor', async () => {
    expect((await ask(removePerson, 'ana@example.com', { method: 'DELETE', params: { email: 'grandma@example.com' } })).status).toBe(200);
    expect((await people().list()).map((p) => p.email)).toEqual(['ana@example.com']);

    const refused = await ask(removePerson, 'ana@example.com', { method: 'DELETE', params: { email: 'ana@example.com' } });
    expect(refused.status).toBe(409);
    expect(refused.data.error).toContain('only editor');

    await people().add('bo@example.com', true);
    expect((await ask(removePerson, 'ana@example.com', { method: 'DELETE', params: { email: 'ana@example.com' } })).status).toBe(200);
    expect((await people().list()).map((p) => p.email)).toEqual(['bo@example.com']);
  });

  it('answers 404 for someone not listed', async () => {
    expect((await ask(setEditor, 'ana@example.com', { method: 'PUT', params: { email: 'nobody@example.com' }, body: { editor: true } })).status).toBe(404);
  });

  it('is closed to viewers who are not editors, and to people not signed in', async () => {
    for (const as of ['grandma@example.com', 'stranger@example.com', null]) {
      for (const [handler, init] of [
        [listPeople, {}],
        [addPerson, { method: 'POST', body: { email: 'x@example.com', editor: true } }],
        [setEditor, { method: 'PUT', params: { email: 'grandma@example.com' }, body: { editor: true } }],
        [removePerson, { method: 'DELETE', params: { email: 'ana@example.com' } }],
      ] as const) {
        expect(await ask(handler, as, init), `${as} ${init.method ?? 'GET'}`).toMatchObject({ status: 403, reached: false });
      }
    }
    expect((await people().list()).map((p) => [p.email, p.editor])).toEqual([['ana@example.com', true], ['grandma@example.com', false]]);
  });

  it('takes effect on this instance straight away, not after the minute', async () => {
    expect((await ask(listPeople, 'grandma@example.com')).status).toBe(403); // remembered as a viewer
    await ask(setEditor, 'ana@example.com', { method: 'PUT', params: { email: 'grandma@example.com' }, body: { editor: true } });
    expect((await ask(listPeople, 'grandma@example.com')).status).toBe(200);

    await ask(removePerson, 'ana@example.com', { method: 'DELETE', params: { email: 'grandma@example.com' } });
    expect((await ask(listPeople, 'grandma@example.com')).status).toBe(403);
  });

  it('takes effect on another instance within a minute', async () => {
    const other = firebaseAuth({ auth: sessionAuth, allowlist: people(), web, now: () => now });
    const viewer = () => other.viewer(new Request('https://atlas.example/', { headers: { cookie: `${SESSION_COOKIE}=grandma@example.com` } }));
    expect(await viewer()).toMatchObject({ editor: false });
    await ask(setEditor, 'ana@example.com', { method: 'PUT', params: { email: 'grandma@example.com' }, body: { editor: true } });
    now += 61_000;
    expect(await viewer()).toMatchObject({ editor: true });
  });
});

describe('a site without an Allowlist', () => {
  it('has no People API', async () => {
    site.auth = { viewer: async () => ({ email: 'ana@example.com', editor: true }) };
    expect(await ask(listPeople, 'ana@example.com')).toMatchObject({ status: 404, reached: true });
  });
});
