/**
 * The TripStore for Firebase: a trip is one document in `trips` with its stops embedded
 * (in order), and every photo is a document of its own in `photos`, pointing at its trip
 * and stop. Photos live apart so that adding several at once never rewrites the trip
 * document and can't lose one. Everything that touches more than one document runs in a
 * transaction, so a save either fully happens or not at all.
 *
 * The documents hold exactly the columns of the SQL tables (tables.ts), so backups can move
 * trips between backends.
 */
import type { DocumentReference, Firestore, Transaction, WriteBatch } from 'firebase-admin/firestore';
import { slugify } from '../../lib/slug';
import { newTripInput, parseOrThrow, ValidationError, type PhotoRow, type StopRow, type TripRecord, type TripRow } from '../../schema/trip';
import { byTaken, planSave } from './save-plan';
import { NotFoundError, type TripRows, type TripStore } from './trip-store';

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/** A trip as stored: its own fields, and its stops without their photos. */
type TripDoc = TripRow & { stops: StopRow[] };

// The columns of each table in the order Drizzle lists them, so exported rows read like a SQL backend's.
const TRIP_COLUMNS = ['id', 'title', 'startDate', 'endDate', 'countries', 'summary', 'story', 'vlog', 'draft', 'coverPhotoId', 'createdAt', 'updatedAt'] as const;
const STOP_COLUMNS = ['id', 'tripId', 'position', 'name', 'code', 'lat', 'lng', 'date', 'story', 'notes', 'createdAt', 'updatedAt'] as const;
const PHOTO_COLUMNS = ['id', 'tripId', 'stopId', 'fileName', 'takenAt', 'width', 'height', 'postcard', 'createdAt'] as const;
const columns = <T>(row: T, names: readonly string[]) => Object.fromEntries(names.map((n) => [n, (row as Record<string, unknown>)[n] ?? null])) as T;

/** Complains about rows that don't fit together, as a SQL database would with its foreign keys. */
function checkRows({ trips, stops, photos }: TripRows) {
  const tripIds = new Set(trips.map((t) => t.id));
  if (tripIds.size !== trips.length) throw new Error('The backup lists a trip twice.');
  const stopTrip = new Map(stops.map((s) => [s.id, s.tripId]));
  if (stopTrip.size !== stops.length) throw new Error('The backup lists a stop twice.');
  if (new Set(photos.map((p) => p.id)).size !== photos.length) throw new Error('The backup lists a photo twice.');
  for (const s of stops) if (!tripIds.has(s.tripId)) throw new Error(`Stop ${s.id} belongs to a trip that isn't in the backup.`);
  for (const p of photos) if (stopTrip.get(p.stopId) !== p.tripId) throw new Error(`Photo ${p.id} belongs to a stop that isn't in the backup.`);
}

export function createFirestoreTripStore(db: Firestore): TripStore {
  const tripRef = (id: string) => db.collection('trips').doc(id);
  const photoRef = (id: string) => db.collection('photos').doc(id);
  const photosOf = (tripId: string) => db.collection('photos').where('tripId', '==', tripId);

  const assemble = ({ stops, ...trip }: TripDoc, photos: PhotoRow[]): TripRecord => {
    const sorted = photos.sort(byTaken);
    return {
      ...trip,
      stops: [...stops].sort((a, b) => a.position - b.position).map((s) => ({ ...s, photos: sorted.filter((p) => p.stopId === s.id) })),
    };
  };

  async function readIn(tx: Transaction, id: string): Promise<TripRecord> {
    // Reads must come before writes in a transaction.
    const [trip, photos] = await Promise.all([tx.get(tripRef(id)), tx.get(photosOf(id))]);
    if (!trip.exists) throw new NotFoundError(`No trip called ${id}`);
    return assemble(trip.data() as TripDoc, photos.docs.map((d) => d.data() as PhotoRow));
  }

  async function getTrip(id: string): Promise<TripRecord | undefined> {
    const [trip, photos] = await Promise.all([tripRef(id).get(), photosOf(id).get()]);
    return trip.exists ? assemble(trip.data() as TripDoc, photos.docs.map((d) => d.data() as PhotoRow)) : undefined;
  }

  /**
   * Saves of the same trip wait for each other here. Transactions would also keep them apart,
   * but by making the loser back off and retry, which is slow when the editor saves quickly.
   */
  const saving = new Map<string, Promise<unknown>>();
  function oneSaveAtATime<T>(id: string, save: () => Promise<T>): Promise<T> {
    const turn = (saving.get(id) ?? Promise.resolve()).then(save, save);
    const tail = turn.catch(() => {}).finally(() => saving.get(id) === tail && saving.delete(id));
    saving.set(id, tail);
    return turn;
  }

  const newestFirst = (drafts: boolean) => {
    const trips = db.collection('trips');
    // Needs the (draft, startDate) index in firestore.indexes.json
    return (drafts ? trips : trips.where('draft', '==', false)).orderBy('startDate', 'desc');
  };

  /**
   * Batches of at most 500 writes, one after the other. Firestore no longer limits how many writes
   * a commit or transaction may hold (only the request size, 10 MiB), so a trip with hundreds of
   * photos is deleted or saved in one transaction (see the contract's 600-photo tests). A restore
   * is different: its documents carry content, so it goes in small requests rather than one big one.
   */
  async function commitInChunks(writes: ((batch: WriteBatch) => void)[]) {
    for (let i = 0; i < writes.length; i += 500) {
      const batch = db.batch();
      for (const write of writes.slice(i, i + 500)) write(batch);
      await batch.commit();
    }
  }

  return {
    getTrip,

    async getTrips({ drafts = false } = {}) {
      const { docs } = await newestFirst(drafts).get();
      // One query per 30 trips (the most an `in` filter takes), not one per trip.
      const ids = docs.map((d) => d.id);
      const batches = Array.from({ length: Math.ceil(ids.length / 30) }, (_, i) => ids.slice(i * 30, i * 30 + 30));
      const found = await Promise.all(batches.map((batch) => db.collection('photos').where('tripId', 'in', batch).get()));
      const byTrip = new Map<string, PhotoRow[]>();
      for (const photo of found.flatMap((snap) => snap.docs.map((d) => d.data() as PhotoRow))) {
        byTrip.set(photo.tripId, [...(byTrip.get(photo.tripId) ?? []), photo]);
      }
      return docs.map((d) => assemble(d.data() as TripDoc, byTrip.get(d.id) ?? []));
    },

    async listTrips({ drafts = false } = {}) {
      const { docs } = await newestFirst(drafts).select('title', 'startDate', 'draft').get();
      return docs.map((d) => ({ id: d.id, title: d.get('title'), startDate: d.get('startDate'), draft: d.get('draft') }));
    },

    async createTrip(raw) {
      const input = parseOrThrow(newTripInput, raw);
      const id = slugify(`${input.title} ${input.startDate.slice(0, 4)}`);
      const stamp = now();
      const doc: TripDoc = { ...input, id, story: '', vlog: null, draft: true, coverPhotoId: null, createdAt: stamp, updatedAt: stamp, stops: [] };
      await db.runTransaction(async (tx) => {
        if ((await tx.get(tripRef(id))).exists) throw new ValidationError([`There's already a trip called ${id}.`]);
        tx.create(tripRef(id), doc);
      });
      return { ...doc, stops: [] };
    },

    async saveTrip(id, raw) {
      const removedPhotoIds = await oneSaveAtATime(id, () => db.runTransaction(async (tx) => {
        const current = await readIn(tx, id);
        const plan = planSave(current, raw);
        const stamp = now();

        // Fields the editor left out stay as they were.
        const details = Object.fromEntries(Object.entries(plan.details).filter(([, v]) => v !== undefined));
        const stops: StopRow[] = plan.stops.map((s) => ({
          notes: [],
          createdAt: stamp,
          ...(s.existing && { notes: s.existing.notes, createdAt: s.existing.createdAt }),
          ...s.fields,
          id: s.id,
          tripId: id,
          position: s.position,
          updatedAt: stamp,
        }));

        const postcards = new Map(plan.stops.flatMap((s) => s.postcard.map((photoId, i) => [photoId, i] as const)));
        const removed = new Set(plan.removedPhotoIds);

        tx.update(tripRef(id), { ...details, stops, updatedAt: stamp });
        for (const photoId of removed) tx.delete(photoRef(photoId));
        for (const p of current.stops.flatMap((s) => s.photos)) {
          const postcard = postcards.get(p.id) ?? null;
          if (!removed.has(p.id) && postcard !== p.postcard) tx.update(photoRef(p.id), { postcard });
        }
        return plan.removedPhotoIds;
      }));
      return { trip: (await getTrip(id))!, removedPhotoIds };
    },

    async deleteTrip(id) {
      return db.runTransaction(async (tx) => {
        const trip = await readIn(tx, id);
        const ids = trip.stops.flatMap((s) => s.photos.map((p) => p.id));
        for (const photoId of ids) tx.delete(photoRef(photoId));
        tx.delete(tripRef(id));
        return ids;
      });
    },

    async addPhoto(tripId, stopId, photo) {
      return db.runTransaction(async (tx) => {
        const trip = await tx.get(tripRef(tripId));
        if (!trip.exists || !(trip.data() as TripDoc).stops.some((s) => s.id === stopId)) {
          throw new NotFoundError(`Trip ${tripId} has no such stop`);
        }
        const row: PhotoRow = { ...photo, takenAt: photo.takenAt ?? null, tripId, stopId, postcard: null, createdAt: now() };
        tx.create(photoRef(photo.id), row);
        return row;
      });
    },

    async isPhotoPublished(id) {
      const photo = await photoRef(id).get();
      if (!photo.exists) return false;
      const trip = await tripRef((photo.data() as PhotoRow).tripId).get();
      return trip.exists && !(trip.data() as TripDoc).draft;
    },

    async exportAll() {
      const [tripDocs, photoDocs] = await Promise.all([db.collection('trips').get(), db.collection('photos').get()]);
      const docs = tripDocs.docs.map((d) => d.data() as TripDoc).sort((a, b) => (a.id < b.id ? -1 : 1));
      return {
        trips: docs.map((t) => columns(t as TripRow, TRIP_COLUMNS)),
        stops: docs.flatMap((t) => [...t.stops].sort((a, b) => a.position - b.position).map((s) => ({ ...columns(s, STOP_COLUMNS), notes: s.notes ?? [] }))),
        photos: photoDocs.docs.map((d) => columns(d.data() as PhotoRow, PHOTO_COLUMNS)).sort((a, b) => (a.id < b.id ? -1 : 1)),
      };
    },

    /**
     * Not one transaction (a big restore could pass the request size limit): everything new is written first,
     * then what's no longer wanted is deleted. An interrupted restore leaves a mix, but running
     * it again finishes the job.
     */
    async replaceAll(rows) {
      checkRows(rows);
      const writes: ((batch: WriteBatch) => void)[] = [];
      for (const t of rows.trips) {
        const stops = rows.stops.filter((s) => s.tripId === t.id).sort((a, b) => a.position - b.position).map((s) => columns(s, STOP_COLUMNS));
        writes.push((batch) => batch.set(tripRef(t.id), { ...columns(t, TRIP_COLUMNS), stops }));
      }
      for (const p of rows.photos) writes.push((batch) => batch.set(photoRef(p.id), columns(p, PHOTO_COLUMNS)));
      await commitInChunks(writes);

      const stale: DocumentReference[] = [];
      for (const [collection, keep] of [['trips', new Set(rows.trips.map((t) => t.id))], ['photos', new Set(rows.photos.map((p) => p.id))]] as const) {
        stale.push(...(await db.collection(collection).listDocuments()).filter((ref) => !keep.has(ref.id)));
      }
      await commitInChunks(stale.map((ref) => (batch: WriteBatch) => batch.delete(ref)));
    },

    async removePhoto(id) {
      await db.runTransaction(async (tx) => {
        const photo = await tx.get(photoRef(id));
        if (!photo.exists) return;
        const trip = tripRef((photo.data() as PhotoRow).tripId);
        const cover = (await tx.get(trip)).data()?.coverPhotoId === id;
        if (cover) tx.update(trip, { coverPhotoId: null });
        tx.delete(photoRef(id));
      });
    },
  };
}
