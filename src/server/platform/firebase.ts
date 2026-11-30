/**
 * Firebase, on a Node server: Firestore and Storage through the Admin SDK, and settings from the
 * environment. In `npm run dev` it talks to the emulators (`npm run emulators`) and the dev
 * sign-in in runtime.ts, so nothing real is touched. Which project and bucket come from backend.json
 * (astro.config.mjs passes them in as __FIREBASE_SITE__).
 */
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { firestoreAllowlist } from '../auth/allowlist';
import { firebaseAuth } from '../auth/firebase-session';
import type { Auth } from '../auth/viewer';
import { firebaseTarget } from '../firebase-app';
import { firebaseStoragePhotoStore } from '../photos/firebase-storage';
import { createFirestoreTripStore } from '../stores/firestore';
import type { Platform } from './platform';

// The app, and the stores on it, are made on first use so the server starts (and turns away
// visitors who aren't signed in) without credentials or network.
let services: { app: App; trips: ReturnType<typeof createFirestoreTripStore>; photos: ReturnType<typeof firebaseStoragePhotoStore> } | undefined;

function firebase() {
  if (!services) {
    const { projectId, storageBucket } = firebaseTarget(__FIREBASE_SITE__, import.meta.env.DEV, process.env);
    // initializeApp throws when called twice (Vite reloads this module in dev)
    const app = getApps()[0] ?? initializeApp({ projectId, storageBucket });
    services = { app, trips: createFirestoreTripStore(getFirestore(app)), photos: firebaseStoragePhotoStore(getStorage(app).bucket()) };
  }
  return services;
}

export const tripStore: Platform['tripStore'] = () => firebase().trips;
export const photoStore: Platform['photoStore'] = () => firebase().photos;

// People sign in with Google on the site's own login page and are let in by the Allowlist in
// Firestore. FIREBASE_FIRST_EDITOR (an environment variable) lists the first editor while the
// Allowlist has none. `npm run dev` never asks: runtime.ts signs you in as you@localhost.
let signIn: Auth | undefined;
export const auth: Platform['auth'] = () => {
  if (!signIn) {
    const { app } = firebase();
    signIn = firebaseAuth({
      auth: getAuth(app),
      allowlist: firestoreAllowlist(getFirestore(app)),
      firstEditor: process.env.FIREBASE_FIRST_EDITOR,
      web: __FIREBASE_WEB__,
    });
  }
  return signIn;
};

export const settings: Platform['settings'] = process.env;
