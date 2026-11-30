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
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { slugify } from '../../lib/slug';
import { newTripInput, parseOrThrow, ValidationError, type PhotoRow, type StopRow, type TripRecord, type TripRow } from '../../schema/trip';
import { byTaken, planSave } from './save-plan';
import { NotFoundError, type TripStore } from './trip-store';

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

/** A trip as stored: its own fields, and its stops without their photos. */
type TripDoc = TripRow & { stops: StopRow[] };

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

  return {
    getTrip,

    async getTrips({ drafts = false } = {}) {
      const { docs } = await newestFirst(drafts).get();
      return Promise.all(
        docs.map(async (d) => assemble(d.data() as TripDoc, (await photosOf(d.id).get()).docs.map((p) => p.data() as PhotoRow))),
      );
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
