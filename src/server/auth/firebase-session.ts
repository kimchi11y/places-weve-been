/**
 * Signing in on a Firebase site. The login page signs in with Google in the browser and hands the
 * server an ID token; the server checks it, checks the Allowlist, and answers with a 14-day session
 * cookie (Firebase's own session cookie, verified without a network call). Every later request is
 * checked against the Allowlist again through a ~60 second cache, so removing someone cuts them off.
 */
import { cachedAllowlist, seedAllowlist, type Allowlist } from './allowlist';
import type { Auth, LoginFlow } from './viewer';

export const SESSION_COOKIE = '__session';
const SESSION_MS = 14 * 24 * 60 * 60 * 1000; // the longest Firebase allows
/** Firebase only turns an ID token into a session cookie shortly after sign-in */
const RECENT_SECONDS = 5 * 60;

/** The parts of the Admin SDK's Auth used here. */
export interface SessionAuth {
  verifyIdToken(token: string): Promise<{ email?: string; email_verified?: boolean; auth_time: number }>;
  createSessionCookie(token: string, options: { expiresIn: number }): Promise<string>;
  verifySessionCookie(cookie: string): Promise<{ email?: string }>;
}

interface Options {
  auth: SessionAuth;
  allowlist: Allowlist;
  /** FIREBASE_FIRST_EDITOR: lists the first editor when the Allowlist has none */
  firstEditor?: string;
  /** the Firebase project's web config, the public part of backend.json */
  web: LoginFlow['web'];
  now?: () => number;
}

function cookieHeader(value: string, maxAge: number, secure: boolean) {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function sessionOf(request: Request) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === SESSION_COOKIE) return value.join('=');
  }
  return null;
}

export function firebaseAuth({ auth, allowlist, firstEditor, web, now = Date.now }: Options): Auth {
  const people = cachedAllowlist(allowlist, { now });
  // Done once, the first time someone is checked against the Allowlist; never again after that
  let seeded: Promise<void> | undefined;
  const seed = () =>
    (seeded ??= seedAllowlist(allowlist, firstEditor).catch((error) => {
      seeded = undefined;
      throw error;
    }));

  const login: LoginFlow = {
    web,
    async createSession(idToken, { secure }) {
      let claims;
      try {
        claims = await auth.verifyIdToken(idToken);
      } catch {
        return { ok: false, reason: 'invalid' };
      }
      if (!claims.email || claims.email_verified !== true) return { ok: false, reason: 'invalid' };
      if (now() / 1000 - claims.auth_time > RECENT_SECONDS) return { ok: false, reason: 'stale' };
      await seed();
      const email = claims.email.toLowerCase();
      if (!(await people.get(email, { fresh: true }))) return { ok: false, reason: 'not-listed', email };
      const cookie = await auth.createSessionCookie(idToken, { expiresIn: SESSION_MS });
      return { ok: true, setCookie: cookieHeader(cookie, SESSION_MS / 1000, secure) };
    },
    endSession: ({ secure }) => cookieHeader('', 0, secure),
  };

  // Changes made here are written through the Allowlist, and this instance forgets what it remembered
  const forgetting = async (email: string, write: () => Promise<void>) => {
    try {
      await write();
    } finally {
      people.forget(email);
    }
  };

  return {
    login,
    people: {
      get: (email) => allowlist.get(email),
      list: () => allowlist.list(),
      add: (email, editor) => forgetting(email, () => allowlist.add(email, editor)),
      remove: (email) => forgetting(email, () => allowlist.remove(email)),
    },
    async viewer(request) {
      const cookie = sessionOf(request);
      if (!cookie) return null;
      let email;
      try {
        email = (await auth.verifySessionCookie(cookie)).email?.toLowerCase();
      } catch {
        return null;
      }
      if (!email) return null;
      await seed();
      const entry = await people.get(email);
      return entry ? { email, editor: entry.editor } : null;
    },
  };
}
