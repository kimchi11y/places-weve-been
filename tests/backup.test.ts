import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyPhotos, exportData, importData, missingFiles, photoKeys, replaceAll, type BackupData } from '../src/server/backup';
import { firebaseStoragePhotoStore } from '../src/server/photos/firebase-storage';
import { localFolderPhotoStore } from '../src/server/photos/local-folder';
import { photoKey, type PhotoStore } from '../src/server/photos/photo-store';
import { createFirestoreTripStore } from '../src/server/stores/firestore';
import { createSqliteTripStore } from '../src/server/stores/sqlite';
import { openSqliteFile } from '../src/server/stores/sqlite-file';
import type { TripStore } from '../src/server/stores/trip-store';
import { clearFirestore, emulatorBucket, emulatorFirestore, emulatorsUp } from './firebase-emulator';

const jeju = { title: 'Jeju', startDate: '2025-04-03', endDate: '2025-04-08', countries: ['KR'], summary: 'Islands.' };
const stop = { name: 'Seogwipo', code: 'SGP', lat: 33.25, lng: 126.56, date: '2025-04-07', story: 'Waterfalls.' };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'atlas-backup-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** A backend to run the backup tests against: empty stores to put things in. */
interface Backend {
  name: string;
  available?: () => boolean;
  /** A new empty Trip store; every call is the same store, emptied. */
  trips(): Promise<TripStore>;
  /** A new empty Photo store. */
  photos(): Promise<PhotoStore>;
}

const backends: Backend[] = [
  {
    name: 'SQLite and a photo folder',
    trips: async () => createSqliteTripStore(await openSqliteFile(':memory:')),
    photos: async () => localFolderPhotoStore(await mkdtemp(path.join(dir, 'photos-'))),
  },
  {
    name: 'Firestore and Firebase Storage',
    available: emulatorsUp,
    async trips() {
      await clearFirestore();
      return createFirestoreTripStore(emulatorFirestore());
    },
    async photos() {
      const bucket = emulatorBucket();
      await bucket.deleteFiles({ force: true });
      return firebaseStoragePhotoStore(bucket);
    },
  },
];

/** A trip with one stop, a cover and a postcard pick, and its photo files. */
async function fill(store: TripStore, photoStore: PhotoStore) {
  const trip = await store.createTrip(jeju);
  const { trip: saved } = await store.saveTrip(trip.id, { ...jeju, draft: true, stops: [stop] });
  await store.addPhoto(trip.id, saved.stops[0].id, { id: 'p1', fileName: 'a.jpg', takenAt: '2025-04-07 09:00:00', width: 2000, height: 1500 });
  await store.saveTrip(trip.id, { ...jeju, draft: false, story: 'The long story.', coverPhotoId: 'p1', stops: [{ ...stop, id: saved.stops[0].id, postcard: ['p1'] }] });
  for (const key of photoKeys(['p1'])) await photoStore.put(key, new Uint8Array([1, 2, key.length]), 'image/webp');
  return trip.id;
}

/** Something else already on the site, which a restore must clear out. */
async function addOldTrip(store: TripStore, photoStore: PhotoStore, title: string) {
  const trip = await store.createTrip({ ...jeju, title });
  const { trip: saved } = await store.saveTrip(trip.id, { ...jeju, title, draft: true, stops: [stop] });
  await store.addPhoto(trip.id, saved.stops[0].id, { id: 'old', fileName: 'o.jpg', takenAt: null, width: 1, height: 1 });
  await photoStore.put(photoKey('old', 'full'), new Uint8Array([9]), 'image/webp');
}

/** Every trip, in id order (trips that start the same day have no fixed order). */
const allTrips = async (store: TripStore) => (await store.getTrips({ drafts: true })).sort((a, b) => (a.id < b.id ? -1 : 1));

const bytes = async (store: PhotoStore, key: string) => {
  const file = await store.get(key);
  return file && { type: file.contentType, data: [...new Uint8Array(await new Response(file.body).arrayBuffer())] };
};

for (const backend of backends) {
  describe(`backups on ${backend.name}`, () => {
    let live: TripStore;
    let livePhotos: PhotoStore;
    beforeEach(async (ctx) => {
      if (backend.available && !backend.available()) return ctx.skip();
      live = await backend.trips();
      livePhotos = await backend.photos();
    });

    it('restores into an empty site exactly as it was', async () => {
      const id = await fill(live, livePhotos);
      const backup: BackupData = JSON.parse(JSON.stringify(await exportData(live)));
      const saved = localFolderPhotoStore(path.join(dir, 'saved'));
      await copyPhotos(livePhotos, saved, photoKeys(['p1']));
      const before = await live.getTrip(id);

      const fresh = await backend.trips();
      const freshPhotos = await backend.photos();
      expect(await replaceAll({ store: fresh, photos: freshPhotos, saved, backup })).toEqual({ copied: 4, removed: 0 });
      expect(await fresh.getTrip(id)).toEqual(before);
      expect((await fresh.getTrip(id))!.stops[0].photos[0].postcard).toBe(0);
      expect(await bytes(freshPhotos, photoKey('p1', 'full'))).toEqual({ type: 'image/webp', data: [1, 2, photoKey('p1', 'full').length] });
    });

    it('replaces what was there, and can be run again', async () => {
      const id = await fill(live, livePhotos);
      const backup = await exportData(live);
      const saved = localFolderPhotoStore(path.join(dir, 'saved'));
      await copyPhotos(livePhotos, saved, photoKeys(['p1']));
      await addOldTrip(live, livePhotos, 'Added later');

      for (let i = 0; i < 2; i++) await replaceAll({ store: live, photos: livePhotos, saved, backup });
      expect((await live.listTrips({ drafts: true })).map((t) => t.id)).toEqual([id]);
      expect(await livePhotos.get(photoKey('old', 'full'))).toBeNull();
      expect(await missingFiles(livePhotos, photoKeys(['p1']))).toEqual([]);
    });

    it('changes nothing when the backup is from a newer version', async () => {
      const id = await fill(live, livePhotos);
      const backup = await exportData(live);
      await expect(importData(live, { ...backup, version: 2 as 1 })).rejects.toThrow('version 2');
      await expect(replaceAll({ store: live, photos: livePhotos, saved: livePhotos, backup: { ...backup, version: 2 as 1 } })).rejects.toThrow('version 2');
      expect((await live.getTrip(id))!.stops[0].photos).toHaveLength(1);
      expect(await missingFiles(livePhotos, photoKeys(['p1']))).toEqual([]);
    });

    it('changes nothing when a restore fails partway', async () => {
      const id = await fill(live, livePhotos);
      const backup = await exportData(live);
      const broken = { ...backup, photos: [{ ...backup.photos[0], stopId: 'no-such-stop' }] };
      await expect(importData(live, broken)).rejects.toThrow();
      expect((await live.getTrip(id))!.stops[0].photos).toHaveLength(1);
    });

    it('restores a backup written by an earlier version', async () => {
      await importData(live, oldBackup);
      const trip = (await live.getTrip('seoul-2023'))!;
      expect(trip).toMatchObject({ title: 'Seoul', draft: false, coverPhotoId: 'old1', story: '', vlog: null, createdAt: '2023-05-01 10:00:00' });
      expect(trip.stops.map((s) => [s.id, s.position, s.notes, s.lat])).toEqual([['s1', 0, [], 37.56], ['s2', 1, ['Kimchi!'], 35.18]]);
      expect(trip.stops[0].photos.map((p) => [p.id, p.postcard, p.takenAt, p.createdAt])).toEqual([['old1', 2, null, '2023-05-02 10:00:00']]);
    });
  });
}

describe('the backup file', () => {
  it('keeps the version 1 layout, with columns in the order the SQL tables list them', async () => {
    const store = createSqliteTripStore(await openSqliteFile(':memory:'));
    await importData(store, oldBackup);
    const backup = JSON.parse(JSON.stringify(await exportData(store)));
    expect(Object.keys(backup)).toEqual(['version', 'createdAt', 'trips', 'stops', 'photos']);
    expect(backup.version).toBe(1);
    expect(Object.keys(backup.trips[0])).toEqual(['id', 'title', 'startDate', 'endDate', 'countries', 'summary', 'story', 'vlog', 'draft', 'coverPhotoId', 'createdAt', 'updatedAt']);
    expect(Object.keys(backup.stops[0])).toEqual(['id', 'tripId', 'position', 'name', 'code', 'lat', 'lng', 'date', 'story', 'notes', 'createdAt', 'updatedAt']);
    expect(Object.keys(backup.photos[0])).toEqual(['id', 'tripId', 'stopId', 'fileName', 'takenAt', 'width', 'height', 'postcard', 'createdAt']);
  });

  it('still reads the legacy notes of a stop', async () => {
    const store = createSqliteTripStore(await openSqliteFile(':memory:'));
    await importData(store, oldBackup);
    expect((await exportData(store)).stops.find((s) => s.id === 's2')!.notes).toEqual(['Kimchi!']);
  });
});

describe('moving between backends', () => {
  it('restores a backup made on SQL into Firestore and Firebase Storage', async (ctx) => {
    if (!emulatorsUp()) return ctx.skip();
    // The Cloudflare/self-hosted side: SQL rows and photo files, backed up to a folder.
    const sql = createSqliteTripStore(await openSqliteFile(':memory:'));
    const sqlPhotos = localFolderPhotoStore(path.join(dir, 'sql'));
    const id = await fill(sql, sqlPhotos);
    await sql.createTrip({ ...jeju, title: 'Busan' });
    const folder = localFolderPhotoStore(path.join(dir, 'saved'));
    await copyPhotos(sqlPhotos, folder, photoKeys(['p1']));
    const backup: BackupData = JSON.parse(JSON.stringify(await exportData(sql)));
    expect(backup.stops).toHaveLength(1);

    // The Firebase side, with something else on it first.
    await clearFirestore();
    const trips = createFirestoreTripStore(emulatorFirestore());
    const bucket = emulatorBucket();
    await bucket.deleteFiles({ force: true });
    const photos = firebaseStoragePhotoStore(bucket);
    await addOldTrip(trips, photos, 'Old');

    await replaceAll({ store: trips, photos, saved: folder, backup });
    expect(await allTrips(trips)).toEqual(await allTrips(sql));
    const trip = (await trips.getTrip(id))!;
    expect(trip).toMatchObject({ draft: false, coverPhotoId: 'p1', story: 'The long story.' });
    expect(trip.stops[0]).toMatchObject({ name: 'Seogwipo', position: 0 });
    expect(trip.stops[0].photos[0]).toMatchObject({ id: 'p1', postcard: 0, takenAt: '2025-04-07 09:00:00' });
    expect(await missingFiles(photos, photoKeys(['p1']))).toEqual([]);
    expect(await bytes(photos, photoKey('p1', 'thumb'))).toEqual(await bytes(sqlPhotos, photoKey('p1', 'thumb')));
    expect(await photos.get(photoKey('old', 'full'))).toBeNull();

    // and back again: Firebase's own backup restores into SQL
    const again = createSqliteTripStore(await openSqliteFile(':memory:'));
    await importData(again, JSON.parse(JSON.stringify(await exportData(trips))));
    expect(await allTrips(again)).toEqual(await allTrips(sql));
  });
});

describe('photo backups', () => {
  it('copies files with their type, skips what it has, and reports what is gone', async () => {
    const live = localFolderPhotoStore(path.join(dir, 'live'));
    const saved = localFolderPhotoStore(path.join(dir, 'saved'));
    await live.put(photoKey('p1', 'thumb'), new Uint8Array([1, 2, 3]), 'image/webp');
    await live.put(photoKey('p1', 'full'), new Uint8Array([4, 5]), 'image/jpeg');
    const keys = photoKeys(['p1']);

    const { missing, ...counts } = await copyPhotos(live, saved, keys, { skipExisting: true });
    expect(counts).toEqual({ copied: 2, skipped: 0 });
    // files are copied several at a time, so they can finish in any order
    expect(missing.sort()).toEqual([photoKey('p1', 'card'), photoKey('p1', 'tile')]);
    const file = await saved.get(photoKey('p1', 'full'));
    expect(file!.contentType).toBe('image/jpeg');
    expect(new Uint8Array(await new Response(file!.body).arrayBuffer())).toEqual(new Uint8Array([4, 5]));

    await live.put(photoKey('p1', 'tile'), new Uint8Array([6]), 'image/webp');
    expect(await copyPhotos(live, saved, [photoKey('p1', 'thumb'), photoKey('p1', 'tile')], { skipExisting: true })).toEqual({ copied: 1, skipped: 1, missing: [] });
  });

  it('notices missing files', async () => {
    const saved = localFolderPhotoStore(path.join(dir, 'saved'));
    for (const key of photoKeys(['p1'])) await saved.put(key, new Uint8Array([1]), 'image/webp');
    await saved.delete([photoKey('p1', 'card')]);
    expect(await missingFiles(saved, photoKeys(['p1']))).toEqual([photoKey('p1', 'card')]);
  });
});

// A backup as an early version wrote it, without the columns later versions added (story, vlog,
// notes, takenAt). Written by hand, not by the code under test.
const oldBackup = {
  version: 1,
  createdAt: '2023-06-01T08:00:00.000Z',
  trips: [
    { id: 'seoul-2023', title: 'Seoul', startDate: '2023-05-01', endDate: '2023-05-09', countries: ['KR'], summary: 'Food.', draft: false, coverPhotoId: 'old1', createdAt: '2023-05-01 10:00:00', updatedAt: '2023-05-01 10:00:00' },
  ],
  stops: [
    { id: 's1', tripId: 'seoul-2023', position: 0, name: 'Seoul', code: 'SEL', lat: 37.56, lng: 126.97, date: '2023-05-01', story: 'Palaces.', createdAt: '2023-05-01 10:00:00', updatedAt: '2023-05-01 10:00:00' },
    { id: 's2', tripId: 'seoul-2023', position: 1, name: 'Busan', code: 'PUS', lat: 35.18, lng: 129.07, date: '2023-05-05', story: 'Beaches.', notes: ['Kimchi!'], createdAt: '2023-05-01 10:00:00', updatedAt: '2023-05-01 10:00:00' },
  ],
  photos: [
    { id: 'old1', tripId: 'seoul-2023', stopId: 's1', fileName: 'IMG_1.jpg', width: 1600, height: 1200, postcard: 2, createdAt: '2023-05-02 10:00:00' },
  ],
} as unknown as BackupData;
