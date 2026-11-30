import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localFolderPhotoStore } from '../src/server/photos/local-folder';
import { photoKey } from '../src/server/photos/photo-store';
import { createSqliteTripStore } from '../src/server/stores/sqlite';
import { openSqliteFile } from '../src/server/stores/sqlite-file';
import { firebaseStoragePhotoStore } from '../src/server/photos/firebase-storage';
import { createFirestoreTripStore } from '../src/server/stores/firestore';
import { clearFirestore, emulatorBucket, emulatorFirestore, emulatorsUp } from './firebase-emulator';
import { seedExamples } from '../scripts/seed-examples';
import { emulatorsReachable, planSeed, SeedRefused } from '../scripts/seed-target';

const firebase = JSON.stringify({ backend: 'firebase', firebase: { projectId: 'trips-123', storageBucket: 'trips-123.firebasestorage.app' } });
const base = () => ({ record: firebase, remote: false, interactive: true, env: {} as Record<string, string | undefined> });

describe('where seeding goes', () => {
  it('goes to the emulators by default on a Firebase backend', () => {
    expect(planSeed(base())).toEqual({ backend: 'firebase', projectId: 'demo-places', storageBucket: 'demo-places.appspot.com', emulated: true, confirm: false });
  });

  it('goes to the local simulation on Cloudflare, with or without a backend.json', () => {
    expect(planSeed({ ...base(), record: undefined })).toEqual({ backend: 'cloudflare' });
    expect(planSeed({ ...base(), record: JSON.stringify({ backend: 'cloudflare' }) })).toEqual({ backend: 'cloudflare' });
  });

  it('only seeds the real project when asked with --remote, and then asks for confirmation', () => {
    expect(planSeed({ ...base(), remote: true })).toEqual({ backend: 'firebase', projectId: 'trips-123', storageBucket: 'trips-123.firebasestorage.app', emulated: false, confirm: true });
  });

  it('refuses --remote without someone at the keyboard', () => {
    expect(() => planSeed({ ...base(), remote: true, interactive: false })).toThrow(SeedRefused);
  });

  it('refuses --remote while emulator addresses are set, which would send it to the emulators', () => {
    expect(() => planSeed({ ...base(), remote: true, env: { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' } })).toThrow(/emulator/i);
  });

  it('refuses --remote where there is no real project to seed', () => {
    expect(() => planSeed({ ...base(), remote: true, record: JSON.stringify({ backend: 'cloudflare' }) })).toThrow(SeedRefused);
  });

  it('uses the emulator addresses already set', () => {
    const env = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:10080' };
    planSeed({ ...base(), env });
    expect(env.FIRESTORE_EMULATOR_HOST).toBe('127.0.0.1:10080');
  });
});

describe('finding the emulators', () => {
  it('says which are not running, and how to start them', async () => {
    const env = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:1', FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:1' };
    const result = await emulatorsReachable(env, async () => false);
    expect(result).toMatch(/npm run emulators/);
  });

  it('is happy when both answer', async () => {
    expect(await emulatorsReachable({ FIRESTORE_EMULATOR_HOST: 'a:1', FIREBASE_STORAGE_EMULATOR_HOST: 'b:2' }, async () => true)).toBeNull();
  });
});

describe('loading the example trips', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'seed-'));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function example(name: string, title: string) {
    const photos = path.join(dir, 'seed', name, 'photos', 'seogwipo');
    await mkdir(photos, { recursive: true });
    await sharp({ create: { width: 40, height: 30, channels: 3, background: '#789' } }).jpeg().toFile(path.join(photos, 'a.jpg'));
    await writeFile(
      path.join(dir, 'seed', name, 'index.md'),
      `---\ntitle: ${title}\nstartDate: 2025-04-03\nendDate: 2025-04-08\ncountries: [KR]\nsummary: Islands.\ncover: ./photos/seogwipo/a.jpg\nstops:\n  - name: Seogwipo\n    code: SGP\n    lat: 33.25\n    lng: 126.56\n    date: 2025-04-07\n    story: Waterfalls.\n    photos: [./photos/seogwipo/a.jpg]\n---\nThe long story.\n`,
    );
  }

  async function stores() {
    const trips = createSqliteTripStore(await openSqliteFile(':memory:'));
    const photos = localFolderPhotoStore(path.join(dir, 'photos'));
    return { trips, photos };
  }

  it('loads each example with its photos', async () => {
    await example('jeju', 'Jeju');
    const { trips, photos } = await stores();
    await seedExamples(trips, photos, path.join(dir, 'seed'), () => {});

    const [trip] = await trips.listTrips({ drafts: true });
    const full = (await trips.getTrip(trip.id))!;
    expect(full.title).toBe('Jeju');
    expect(full.stops[0].photos.map((p) => p.postcard)).toEqual([0]);
    expect(full.coverPhotoId).toBeTruthy();
    expect(await photos.get(photoKey(full.coverPhotoId!, 'thumb'))).not.toBeNull();
  });

  it('replaces only what it loaded before, leaving other trips and photos alone', async () => {
    await example('jeju', 'Jeju');
    const { trips, photos } = await stores();
    const mine = await trips.createTrip({ title: 'My own trip', startDate: '2025-01-01', endDate: '2025-01-02', countries: ['JP'], summary: 'Mine.' });
    await photos.put(photoKey('mine', 'thumb'), new Uint8Array([1]), 'image/webp');

    await seedExamples(trips, photos, path.join(dir, 'seed'), () => {});
    const first = (await trips.listTrips({ drafts: true })).find((t) => t.title === 'Jeju')!;
    const firstFull = (await trips.getTrip(first.id))!;
    const oldPhoto = firstFull.coverPhotoId!;

    await seedExamples(trips, photos, path.join(dir, 'seed'), () => {});
    const all = await trips.listTrips({ drafts: true });
    expect(all.map((t) => t.title).sort()).toEqual(['Jeju', 'My own trip']);
    expect((await trips.getTrip(mine.id))!.title).toBe('My own trip');
    expect(await photos.get(photoKey('mine', 'thumb'))).not.toBeNull();
    expect(await photos.get(photoKey(oldPhoto, 'thumb'))).toBeNull();
  });
});

describe.skipIf(!emulatorsUp())('loading the example trips into the Firebase emulators', () => {
  it('replaces only what it loaded before', async () => {
    await clearFirestore();
    await emulatorBucket().deleteFiles({ force: true });
    const trips = createFirestoreTripStore(emulatorFirestore());
    const photos = firebaseStoragePhotoStore(emulatorBucket());
    const seed = path.resolve('seed/trips');
    const mine = await trips.createTrip({ title: 'My own trip', startDate: '2025-01-01', endDate: '2025-01-02', countries: ['JP'], summary: 'Mine.' });

    await seedExamples(trips, photos, seed, () => {});
    const count = (await trips.listTrips({ drafts: true })).length;
    expect(count).toBeGreaterThan(1);
    await seedExamples(trips, photos, seed, () => {});
    expect((await trips.listTrips({ drafts: true })).length).toBe(count);
    expect((await trips.getTrip(mine.id))?.title).toBe('My own trip');
  }, 120_000);
});
