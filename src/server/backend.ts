/** Which backend a build is for, read from the committed backend.json. astro.config.mjs uses it to pick the code to include. */

export type Backend = 'cloudflare' | 'firebase' | 'self-hosted';
/** Where the built site runs. Firebase and self-hosted sites both run on a Node server. */
export type PlatformName = 'cloudflare' | 'node';

/** The shape of backend.json. */
export interface BackendRecord {
  backend: Backend;
}

const PLATFORM: Record<Backend, PlatformName> = { cloudflare: 'cloudflare', firebase: 'node', 'self-hosted': 'node' };

function parse(record: string): Backend {
  let value: unknown;
  try {
    value = JSON.parse(record);
  } catch {
    throw new Error('backend.json isn’t valid JSON. It should look like {"backend": "cloudflare"}.');
  }
  const backend = (value as { backend?: unknown } | null)?.backend;
  if (typeof backend !== 'string' || !Object.hasOwn(PLATFORM, backend)) {
    throw new Error('backend.json must say which backend: "cloudflare", "firebase" or "self-hosted".');
  }
  return backend as Backend;
}

/**
 * `record` is backend.json's text, or undefined when the file doesn't exist, which means Cloudflare so
 * sites that predate it keep working. `target` is the TARGET setting: "node" without a node-based backend
 * recorded is the older way of asking for self-hosted.
 */
export function selectBackend(record: string | undefined, target?: string): { backend: Backend; platform: PlatformName } {
  let backend: Backend = record === undefined ? 'cloudflare' : parse(record);
  if (target === 'node' && PLATFORM[backend] === 'cloudflare') backend = 'self-hosted';
  return { backend, platform: PLATFORM[backend] };
}

/** What the site needs to know about its Firebase project (the "firebase" key written by `npm run setup`). */
export interface FirebaseSiteConfig {
  projectId: string;
  storageBucket: string;
}

/** null unless the record is for Firebase; throws if it doesn't say which project and bucket. */
export function firebaseSiteConfig(record: string | undefined): FirebaseSiteConfig | null {
  if (record === undefined || selectBackend(record).backend !== 'firebase') return null;
  const web = (JSON.parse(record) as { firebase?: Partial<FirebaseSiteConfig> }).firebase;
  if (!web?.projectId || !web.storageBucket) {
    throw new Error('backend.json needs "firebase": {"projectId": …, "storageBucket": …} for a Firebase site. Run `npm run setup` again.');
  }
  return { projectId: web.projectId, storageBucket: web.storageBucket };
}

/** What the login page needs to sign in with Google: the public web config, also from backend.json. */
export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

/** null unless the record is for Firebase; throws if a value is missing. */
export function firebaseWebConfig(record: string | undefined): FirebaseWebConfig | null {
  if (record === undefined || selectBackend(record).backend !== 'firebase') return null;
  const { apiKey, authDomain, projectId, appId } = (JSON.parse(record) as { firebase?: Partial<FirebaseWebConfig> }).firebase ?? {};
  if (!apiKey || !authDomain || !projectId || !appId) {
    throw new Error('backend.json needs "firebase": {"apiKey": …, "authDomain": …, "projectId": …, "appId": …} for the login page. Run `npm run setup` again.');
  }
  return { apiKey, authDomain, projectId, appId };
}
