/**
 * What `npm run backup` and `npm run restore` do, whichever backend they talk to. A backup is
 * every trip, stop and photo record as JSON (the rows of the SQL tables, whatever the backend
 * keeps them in), plus the photo files. Rows are copied as they are, so ids, dates and postcard
 * picks come back exactly, and a backup from one backend restores into another.
 */
import type { PhotoRow, StopRow, TripRow } from '../schema/trip';
import { PHOTO_SIZES, photoKey, type PhotoSize, type PhotoStore } from './photos/photo-store';
import type { TripStore } from './stores/trip-store';

export interface BackupData {
  version: 1;
  createdAt: string;
  trips: TripRow[];
  stops: StopRow[];
  photos: PhotoRow[];
}

/** Every trip, stop and photo record in the Trip store. */
export async function exportData(store: TripStore): Promise<BackupData> {
  return { version: 1, createdAt: new Date().toISOString(), ...(await store.exportAll()) };
}

const withDefaults = <T>(defaults: Partial<T>, row: T): T => ({ ...defaults, ...row });

/**
 * Fills in what an older backup didn't record, so it reads like a current one. Everything else
 * is kept as it is: ids, dates, postcard picks and the cover.
 */
function upgrade(data: BackupData): Omit<BackupData, 'version' | 'createdAt'> {
  return {
    trips: data.trips.map((t) => withDefaults<TripRow>({ story: '', vlog: null, coverPhotoId: null, draft: true }, t)),
    stops: data.stops.map((s) => withDefaults<StopRow>({ notes: [] }, s)),
    photos: data.photos.map((p) => withDefaults<PhotoRow>({ takenAt: null, postcard: null }, p)),
  };
}

/** Replaces everything in the Trip store. Safe to run again if it's interrupted. */
export async function importData(store: TripStore, data: BackupData) {
  if (data.version !== 1) throw new Error(`This backup has version ${data.version}, which this copy of the site can't read.`);
  await store.replaceAll(upgrade(data));
}

/**
 * Copies the listed files and returns the ones `from` doesn't have. With `skipExisting`,
 * files already at the destination are left alone: a photo's files never change once
 * stored, so repeat backups only fetch what's new.
 */
export async function copyPhotos(from: PhotoStore, to: PhotoStore, keys: string[], { skipExisting = false, concurrency = 6, onFile }: { skipExisting?: boolean; concurrency?: number; onFile?: (done: number, total: number) => void } = {}) {
  const result = { copied: 0, skipped: 0, missing: [] as string[] };
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < keys.length) {
      const key = keys[next++];
      const existing = skipExisting ? await to.get(key) : null;
      if (existing) {
        await existing.body.cancel();
        result.skipped++;
      } else {
        const file = await from.get(key);
        if (!file) {
          result.missing.push(key);
        } else {
          await to.put(key, new Uint8Array(await new Response(file.body).arrayBuffer()), file.contentType);
          result.copied++;
        }
      }
      onFile?.(++done, keys.length);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return result;
}

/** Every stored file of these photos. */
export const photoKeys = (photoIds: string[]) =>
  photoIds.flatMap((id) => (Object.keys(PHOTO_SIZES) as PhotoSize[]).map((size) => photoKey(id, size)));

/** Which of a backup's files are missing from the photos saved next to it. */
export async function missingFiles(saved: PhotoStore, keys: string[]) {
  const missing: string[] = [];
  for (const key of keys) {
    const file = await saved.get(key);
    if (file) await file.body.cancel();
    else missing.push(key);
  }
  return missing;
}

/** Puts a backup in place of everything there now. Say what will be lost, and ask, before calling this. */
export async function replaceAll({ store, photos, saved, backup, concurrency, onFile }: {
  store: TripStore;
  photos: PhotoStore;
  /** where the backup's photo files are */
  saved: PhotoStore;
  backup: BackupData;
  concurrency?: number;
  onFile?: (done: number, total: number) => void;
}) {
  const current = await exportData(store);
  // New files first, then the database, then old files: a failure never leaves rows without photos.
  const { copied } = await copyPhotos(saved, photos, photoKeys(backup.photos.map((p) => p.id)), { concurrency, onFile });
  await importData(store, backup);
  const keep = new Set(backup.photos.map((p) => p.id));
  const stale = photoKeys(current.photos.map((p) => p.id).filter((id) => !keep.has(id)));
  await photos.delete(stale);
  return { copied, removed: stale.length };
}
