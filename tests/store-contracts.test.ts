/**
 * Every backend's stores run the same contract suites. To add one, add an entry to the
 * list for its kind of store; nothing else (see tests/contracts/*.ts for the options).
 */
import { eq, sql } from 'drizzle-orm';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stops } from '../src/schema/tables';
import { firebaseStoragePhotoStore } from '../src/server/photos/firebase-storage';
import { localFolderPhotoStore } from '../src/server/photos/local-folder';
import { createFirestoreTripStore } from '../src/server/stores/firestore';
import { createSqliteTripStore } from '../src/server/stores/sqlite';
import { openSqliteFile } from '../src/server/stores/sqlite-file';
import { clearFirestore, emulatorBucket, emulatorFirestore, emulatorsUp, firestoreFailingOn } from './firebase-emulator';
import { photoStoreContract, type PhotoStoreContract } from './contracts/photo-store';
import { tripStoreContract, type TripStoreContract } from './contracts/trip-store';

const tripStores: TripStoreContract[] = [
  {
    name: 'SQLite',
    async create() {
      const db = await openSqliteFile(':memory:');
      return {
        store: createSqliteTripStore(db),
        failStopInsert: async (name) => {
          await db.run(sql.raw(`create trigger no_stop before insert on stops when new.name = '${name}' begin select raise(abort, 'no'); end`));
        },
        setLegacyNotes: async (id, notes) => {
          await db.update(stops).set({ notes }).where(eq(stops.id, id));
        },
      };
    },
  },
  {
    name: 'Firestore',
    available: emulatorsUp,
    async create() {
      await clearFirestore();
      let failing: string | undefined;
      const db = firestoreFailingOn(emulatorFirestore(), () => failing);
      return {
        store: createFirestoreTripStore(db),
        failStopInsert: async (name) => {
          failing = name;
        },
        setLegacyNotes: async (id, notes) => {
          const { docs } = await db.collection('trips').get();
          const doc = docs.find((d) => d.data().stops.some((s: { id: string }) => s.id === id))!;
          await doc.ref.update({ stops: doc.data().stops.map((s: { id: string }) => (s.id === id ? { ...s, notes } : s)) });
        },
      };
    },
  },
];

const photoStores: PhotoStoreContract[] = [
  {
    name: 'Local folder',
    async create() {
      const root = await mkdtemp(path.join(tmpdir(), 'atlas-photos-'));
      return { store: localFolderPhotoStore(root), close: () => rm(root, { recursive: true, force: true }) };
    },
  },
  {
    name: 'Firebase Storage',
    available: emulatorsUp,
    async create() {
      const bucket = emulatorBucket();
      await bucket.deleteFiles({ force: true });
      return { store: firebaseStoragePhotoStore(bucket), close: () => bucket.deleteFiles({ force: true }) };
    },
  },
];

tripStores.forEach(tripStoreContract);
photoStores.forEach(photoStoreContract);
