/**
 * Who is looking at the site. Pages and the editor only ask this interface, so how people
 * sign in can change: Cloudflare Access today (cloudflare-access.ts), or a sign-in built into
 * the site later, without touching the pages or the editor.
 */

export interface Viewer {
  email: string;
  /** Whether they may use the editor, when how they signed in already knows (the Firebase Allowlist). Otherwise the EDITORS setting decides. */
  editor?: boolean;
}

/** The result of handing the site proof of a sign-in. */
export type SessionResult =
  | { ok: true; setCookie: string }
  | { ok: false; reason: 'not-listed'; email: string }
  | { ok: false; reason: 'invalid' | 'stale' };

/** A sign-in the site runs itself (Firebase), with a login page, instead of one that happens before requests arrive. */
export interface LoginFlow {
  /** What the login page needs to sign in with Google in the browser (public). */
  web: { apiKey: string; authDomain: string; projectId: string; appId: string };
  /** Turns the browser's proof of sign-in into a session cookie, if the Allowlist has them. */
  createSession(idToken: string, options: { secure: boolean }): Promise<SessionResult>;
  /** The Set-Cookie value that ends the session. */
  endSession(options: { secure: boolean }): string;
}

/** What the editor's People screen manages: the Allowlist, where sign-in has one. */
export type People = Pick<import('./allowlist').Allowlist, 'get' | 'list' | 'add' | 'remove'>;

export interface Auth {
  /** The signed-in person, or null when the request doesn't prove who sent it. */
  viewer(request: Request): Promise<Viewer | null>;
  /** Only when people sign in on the site itself: unsigned page requests then go to /login. */
  login?: LoginFlow;
  /** Only when who may sign in is kept on the site (the Firebase Allowlist); elsewhere it is set up outside the site (EDITORS, Access, Tailscale). */
  people?: People;
}

/** `npm run dev`: the site only runs on your own computer, so you're always signed in. */
export const devAuth: Auth = {
  viewer: async () => ({ email: 'you@localhost' }),
};

/** Who may use the editor: what the sign-in says if it knows, otherwise `listed` (the EDITORS setting). */
export const viewerMayEdit = (listed: (viewer: Viewer | null) => boolean) => (viewer: Viewer | null) => viewer?.editor ?? listed(viewer);

/** "Ana@Example.com, bo@example.com" → a check for whether someone may use the editor */
export function editorList(emails: string) {
  const allowed = new Set(emails.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
  return (viewer: Viewer | null) => !!viewer && allowed.has(viewer.email.toLowerCase());
}
