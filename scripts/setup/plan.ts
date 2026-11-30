/**
 * Turns the setup wizard's answers into the files to write and the instructions to print. Pure: no terminal,
 * no disk, no network, so it can be tested. scripts/setup/run.ts does the asking and the writing.
 *
 * Where things go:
 * - backend.json (committed): the backend, plus for Firebase the web config under "firebase". Those values
 *   are public by design (they ship to every browser), so nothing secret ever goes in this file.
 * - .env (git-ignored): the editors, and for Firebase the first editor's email as FIREBASE_FIRST_EDITOR.
 */
import type { Backend } from '../../src/server/backend';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  appId: string;
}

export type Answers =
  | { backend: 'cloudflare' }
  | { backend: 'self-hosted'; editors: string[]; tailscaleHostname: string }
  | { backend: 'firebase'; web: FirebaseWebConfig; firstEditor: string };

export interface Context {
  /** the text of .env.example */
  envExample: string;
  /** text of files that already exist, by path relative to the project root */
  existing: Record<string, string>;
}

export interface PlannedFile {
  path: string;
  content: string;
}

export interface Plan {
  backend: Backend;
  /** files to write; a path that already exists in `existing` needs the person's say-so first */
  files: PlannedFile[];
  /** what to do by hand, printed after the files are written */
  notes: string[];
  /** Firebase's manual console steps */
  checklist: string[];
  /** the command that deploys Firebase's rules, offered only when the Firebase CLI is installed */
  deployCommand?: string[];
}

export class SetupError extends Error {}

export const FIRST_EDITOR_KEY = 'FIREBASE_FIRST_EDITOR';
export const WEB_CONFIG_FIELDS = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'appId'] as const;

const EMAIL = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;

function email(value: string): string {
  const clean = value.trim().toLowerCase();
  if (!EMAIL.test(clean)) throw new SetupError(`"${value.trim()}" doesn’t look like an email address.`);
  return clean;
}

/** Sets KEY=value, replacing the line if there is one and adding it at the end if not. Everything else stays. */
export function setEnvValues(text: string, values: Record<string, string>): string {
  let out = text;
  for (const [key, value] of Object.entries(values)) {
    const line = new RegExp(`^${key}=.*$`, 'm');
    if (line.test(out)) out = out.replace(line, () => `${key}=${value}`);
    else out = `${out}${out === '' || out.endsWith('\n') ? '' : '\n'}${key}=${value}\n`;
  }
  return out;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const FIRESTORE_RULES = `rules_version = '2';
// Nothing reaches Firestore except through the site's own server, which is not bound by these rules.
service cloud.firestore {
  match /databases/{db}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
`;

const STORAGE_RULES = `rules_version = '2';
// Photos are only ever served through the site, never straight from the bucket.
service firebase.storage {
  match /b/{bucket}/o {
    match /{allPaths=**} {
      allow read, write: if false;
    }
  }
}
`;

const FIREBASE_CHECKLIST = [
  'Do these in the Firebase console (https://console.firebase.google.com) before the first deploy:',
  '1. Create a project (or pick one), and add a web app to it. Its config is what you just entered.',
  '2. Upgrade the project to the Blaze (pay as you go) plan. Storage needs it; a family site stays within the free allowance.',
  '3. Build → Firestore Database → Create database. Pick a region near you and start in production mode.',
  '4. Build → Storage → Get started, in the same region.',
  '5. Build → Authentication → Sign-in method: enable Google, and enable Email/Password with "Email link (passwordless sign-in)" switched on.',
  '6. Authentication → Settings → Authorized domains: add the site’s address once you know it. To try the real sign-in from your own computer, add localhost too.',
];

function firebaseWiring(existing: Record<string, string>): PlannedFile[] {
  const files: PlannedFile[] = [];
  const wanted = { firestore: { rules: 'firestore.rules', indexes: 'firestore.indexes.json' }, storage: { rules: 'storage.rules' } };
  const current = existing['firebase.json'];
  if (current === undefined) {
    files.push({ path: 'firebase.json', content: json(wanted) });
  } else {
    let config: Record<string, unknown>;
    try {
      config = JSON.parse(current);
    } catch {
      throw new SetupError('firebase.json isn’t valid JSON, so the rules can’t be wired into it. Fix or remove it and run setup again.');
    }
    const merged: Record<string, unknown> = { ...config };
    let changed = false;
    for (const [key, values] of Object.entries(wanted)) {
      const section = { ...(config[key] as Record<string, string> | undefined) };
      for (const [name, value] of Object.entries(values)) {
        if (!section[name]) {
          section[name] = value;
          changed = true;
        }
      }
      merged[key] = section;
    }
    if (changed) files.push({ path: 'firebase.json', content: json(merged) });
  }
  if (existing['firestore.rules'] === undefined) files.push({ path: 'firestore.rules', content: FIRESTORE_RULES });
  if (existing['storage.rules'] === undefined) files.push({ path: 'storage.rules', content: STORAGE_RULES });
  return files;
}

function validWeb(web: FirebaseWebConfig): FirebaseWebConfig {
  const clean = {} as FirebaseWebConfig;
  for (const field of WEB_CONFIG_FIELDS) {
    const value = (web[field] ?? '').trim();
    if (value === '') throw new SetupError(`The Firebase web config needs ${field}.`);
    clean[field] = value;
  }
  return clean;
}

export function planSetup(answers: Answers, { envExample, existing }: Context): Plan {
  switch (answers.backend) {
    case 'cloudflare':
      return {
        backend: 'cloudflare',
        files: [{ path: 'backend.json', content: json({ backend: 'cloudflare' }) }],
        notes: [
          'Create the database and photo bucket, then put the ids wrangler prints into wrangler.jsonc:',
          '  npx wrangler d1 create places-weve-been          (add the "database_id" it prints)',
          '  npx wrangler r2 bucket create places-weve-been-photos',
          'Say who may use /admin (comma-separated emails):',
          '  npx wrangler secret put EDITORS',
          'Set up Cloudflare Access for the site, then deploy with `npm run deploy`. See the README for the full steps.',
        ],
        checklist: [],
      };
    case 'self-hosted': {
      if (answers.editors.length === 0) throw new SetupError('Give at least one editor email.');
      const editors = answers.editors.map(email).join(',');
      const hostname = answers.tailscaleHostname.trim();
      if (!/^[a-z0-9-]+$/i.test(hostname)) throw new SetupError('The Tailscale hostname can only use letters, numbers and hyphens.');
      const base = existing['.env'] ?? envExample;
      return {
        backend: 'self-hosted',
        files: [
          { path: 'backend.json', content: json({ backend: 'self-hosted' }) },
          { path: '.env', content: setEnvValues(base, { EDITORS: editors, TS_HOSTNAME: hostname }) },
        ],
        notes: [
          'Add your Tailscale auth key to .env as TS_AUTHKEY (Tailscale admin console → Settings → Keys), then `docker compose up -d`.',
          'See docs/self-hosting.md for the rest.',
        ],
        checklist: [],
      };
    }
    case 'firebase': {
      const web = validWeb(answers.web);
      const firstEditor = email(answers.firstEditor);
      const files: PlannedFile[] = [
        { path: 'backend.json', content: json({ backend: 'firebase', firebase: web }) },
        { path: '.env', content: setEnvValues(existing['.env'] ?? envExample, { [FIRST_EDITOR_KEY]: firstEditor }) },
        ...firebaseWiring(existing),
      ];
      if (existing['.firebaserc'] === undefined) files.push({ path: '.firebaserc', content: json({ projects: { default: web.projectId } }) });
      return {
        backend: 'firebase',
        files,
        notes: [
          `${firstEditor} is kept in .env (git-ignored) as ${FIRST_EDITOR_KEY}; it becomes the first entry on the Allowlist.`,
          'No service account key is needed or written: the site uses the Cloud Run service account at runtime.',
        ],
        checklist: FIREBASE_CHECKLIST,
        deployCommand: ['firebase', 'deploy', '--only', 'firestore:rules,firestore:indexes,storage', '--project', web.projectId],
      };
    }
  }
}
