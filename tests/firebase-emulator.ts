/**
 * The Firebase emulators the Firebase stores are tested against (`npm run test:emulators`).
 * The project id starts with `demo-`, so nothing here can ever reach a real project.
 */
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

export const EMULATOR_PROJECT = 'demo-places';

export const emulatorsUp = () => Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_STORAGE_EMULATOR_HOST);
export const authEmulatorUp = () => Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);

function app() {
  return getApps()[0] ?? initializeApp({ projectId: EMULATOR_PROJECT, storageBucket: `${EMULATOR_PROJECT}.appspot.com` });
}

export const emulatorFirestore = () => getFirestore(app());
export const emulatorAuth = () => getAuth(app());
export const emulatorBucket = () => getStorage(app()).bucket();

/** Removes every account from the Auth emulator. */
export async function clearAuth() {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/emulator/v1/projects/${EMULATOR_PROJECT}/accounts`, { method: 'DELETE' });
  if (!response.ok) throw new Error(`Couldn't clear the Auth emulator: ${response.status}`);
}

/** Empties Firestore, so each test starts from nothing. */
export async function clearFirestore() {
  const url = `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`;
  const response = await fetch(url, { method: 'DELETE' });
  if (!response.ok) throw new Error(`Couldn't clear the Firestore emulator: ${response.status}`);
}

/**
 * Firestore, except that a transaction writing a document that mentions `failing()` fails
 * part-way through (after other writes were queued), to see that nothing is kept.
 */
export function firestoreFailingOn(db: Firestore, failing: () => string | undefined): Firestore {
  return new Proxy(db, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== 'runTransaction') return typeof value === 'function' ? value.bind(target) : value;
      return (update: (tx: any) => Promise<unknown>, options?: object) =>
        target.runTransaction(
          (tx) =>
            update(
              new Proxy(tx, {
                get(t, method) {
                  const original = Reflect.get(t, method).bind(t);
                  if (method !== 'set' && method !== 'update' && method !== 'create') return original;
                  return (ref: unknown, data: unknown, ...rest: unknown[]) => {
                    const name = failing();
                    if (name && JSON.stringify(data).includes(`"name":"${name}"`)) throw new Error('no');
                    return original(ref, data, ...rest);
                  };
                },
              }),
            ),
          options,
        );
    },
  });
}
