/**
 * The Trip store and Photo store that `npm run backup` and `npm run restore` talk to, for the
 * backend recorded in backend.json (none means Cloudflare). `remote` is the live site; without
 * it, the local simulation (Wrangler's, or the Firebase emulators).
 */
import { readFile } from 'node:fs/promises';
import { selectBackend, type Backend } from '../src/server/backend';
import { emulatorVariablesRefusal } from './seed-target';
import type { PhotoStore } from '../src/server/photos/photo-store';
import type { TripStore } from '../src/server/stores/trip-store';

export interface Connection {
  backend: Backend;
  trips: TripStore;
  photos: PhotoStore;
  /** "your Cloudflare account", "the local simulation", ... */
  description: string;
  /** several photo files at a time are fine */
  concurrency: number;
}

export async function connect({ remote, record: given, env = process.env }: { remote: boolean; /** backend.json's text; read from the folder when left out */ record?: string; env?: Record<string, string | undefined> }): Promise<Connection> {
  const record = given ?? (await readFile('backend.json', 'utf8').catch(() => undefined));
  const { backend } = selectBackend(record);
  if (backend === 'self-hosted') {
    throw new Error('A self-hosted site is backed up with docker/backup.sh and restored with docker/restore.sh.');
  }

  if (backend === 'firebase') {
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const { getStorage } = await import('firebase-admin/storage');
    const { createFirestoreTripStore } = await import('../src/server/stores/firestore');
    const { firebaseStoragePhotoStore } = await import('../src/server/photos/firebase-storage');
    const config = (JSON.parse(record!) as { firebase?: { projectId?: string; storageBucket?: string } }).firebase ?? {};
    if (remote) {
      // Backing up or restoring the real project through the emulators would be a quiet mistake.
      const refusal = emulatorVariablesRefusal(config.projectId ?? 'your Firebase project', env);
      if (refusal) throw new Error(refusal);
    } else {
      // The Firebase emulators (`npm run emulators`), which never touch the real project.
      process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
      process.env.FIREBASE_STORAGE_EMULATOR_HOST ??= '127.0.0.1:9199';
    }
    const projectId = remote ? config.projectId : 'demo-places';
    if (!projectId) throw new Error('backend.json has no Firebase projectId. Run `npm run setup` again.');
    const storageBucket = remote ? config.storageBucket : 'demo-places.appspot.com';
    // Signs in with your own Google login: `gcloud auth application-default login`
    const app = getApps()[0] ?? initializeApp({ projectId, storageBucket });
    return {
      backend,
      trips: createFirestoreTripStore(getFirestore(app)),
      photos: firebaseStoragePhotoStore(getStorage(app).bucket()),
      description: remote ? `your Firebase project ${projectId}` : 'the Firebase emulators',
      concurrency: 6,
    };
  }

  const { connect: connectCloudflare } = await import('./cloudflare-env');
  const { createSqliteTripStore } = await import('../src/server/stores/sqlite');
  const { db, photos } = connectCloudflare({ remote });
  return {
    backend,
    trips: createSqliteTripStore(db),
    photos,
    description: remote ? 'your Cloudflare account' : 'the local simulation',
    // The local simulation can't serve several Wrangler commands at once.
    concurrency: remote ? 6 : 1,
  };
}
