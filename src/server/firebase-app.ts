/**
 * Which Firebase project and services the site talks to. In `npm run dev` that is always the
 * local emulators (`npm run emulators`), under the `demo-places` project that no real project can
 * be mistaken for, whatever backend.json says. Anywhere else it is the real project and its
 * bucket from backend.json, with the credentials of the machine it runs on.
 */
import type { FirebaseSiteConfig } from './backend';

export const EMULATOR_PROJECT = 'demo-places';

/** Where `npm run emulators` listens (firebase.json); the Admin SDK finds the emulators through these. */
export const EMULATOR_HOSTS = {
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
} as const;

export interface FirebaseTarget {
  projectId: string;
  storageBucket: string;
  emulated: boolean;
}

/**
 * Chooses the project and bucket. When `dev`, fills in any emulator address `env` doesn't already
 * set (so you can still point them elsewhere) and uses the demo project.
 */
export function firebaseTarget(config: FirebaseSiteConfig, dev: boolean, env: Record<string, string | undefined>): FirebaseTarget {
  if (!dev) return { ...config, emulated: false };
  for (const [name, address] of Object.entries(EMULATOR_HOSTS)) env[name] ||= address;
  return { projectId: EMULATOR_PROJECT, storageBucket: `${EMULATOR_PROJECT}.appspot.com`, emulated: true };
}
