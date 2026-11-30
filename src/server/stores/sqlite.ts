/**
 * The TripStore for any SQLite database Drizzle can talk to. d1.ts and sqlite-file.ts only
 * open the connection and hand it here. Writes go through `batch`, which both D1 and libSQL
 * run as one transaction, so a save either fully happens or not at all.
 */
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { slugify } from '../../lib/slug';
import * as schema from '../../schema/tables';
import { photos, stops, trips } from '../../schema/tables';
import {
  newTripInput,
  parseOrThrow,
  ValidationError,
  type TripRecord,
  type TripRow,
} from '../../schema/trip';
import { byTaken, planSave } from './save-plan';
import { NotFoundError, type TripStore } from './trip-store';

export type AtlasDb = BaseSQLiteDatabase<'async', any, typeof schema> & Pick<LibSQLDatabase<typeof schema>, 'batch'>;
type Query = Parameters<AtlasDb['batch']>[0][number];

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

export function createSqliteTripStore(db: AtlasDb): TripStore {
  const run = (queries: Query[]) => (queries.length ? db.batch(queries as [Query, ...Query[]]) : Promise.resolve());

  /** Three queries however many trips there are, instead of a few per trip. */
  async function withStops(rows: TripRow[]): Promise<TripRecord[]> {
    if (!rows.length) return [];
    const ids = rows.map((t) => t.id);
    const allStops = await db.select().from(stops).where(inArray(stops.tripId, ids)).orderBy(stops.position);
    const allPhotos = (await db.select().from(photos).where(inArray(photos.tripId, ids))).sort(byTaken);
    return rows.map((trip) => ({
      ...trip,
      stops: allStops.filter((s) => s.tripId === trip.id).map((s) => ({ ...s, photos: allPhotos.filter((p) => p.stopId === s.id) })),
    }));
  }

  async function getTrip(id: string): Promise<TripRecord | undefined> {
    const [trip] = await withStops(await db.select().from(trips).where(eq(trips.id, id)));
    return trip;
  }

  async function mustGet(id: string) {
    const trip = await getTrip(id);
    if (!trip) throw new NotFoundError(`No trip called ${id}`);
    return trip;
  }

  return {
    getTrip,

    async getTrips({ drafts = false } = {}) {
      return withStops(await db.select().from(trips).where(drafts ? undefined : eq(trips.draft, false)).orderBy(desc(trips.startDate)));
    },

    async listTrips({ drafts = false } = {}) {
      const rows = await db
        .select({ id: trips.id, title: trips.title, startDate: trips.startDate, draft: trips.draft })
        .from(trips)
        .where(drafts ? undefined : eq(trips.draft, false))
        .orderBy(desc(trips.startDate));
      return rows;
    },

    async createTrip(raw) {
      const input = parseOrThrow(newTripInput, raw);
      const id = slugify(`${input.title} ${input.startDate.slice(0, 4)}`);
      if (await getTrip(id)) throw new ValidationError([`There's already a trip called ${id}.`]);
      await db.insert(trips).values({ ...input, id, draft: true });
      return mustGet(id);
    },

    async saveTrip(id, raw) {
      const current = await mustGet(id);
      const plan = planSave(current, raw);

      const queries: Query[] = [db.update(trips).set({ ...plan.details, updatedAt: now() }).where(eq(trips.id, id))];
      if (plan.removedStopIds.length) {
        queries.push(db.delete(photos).where(inArray(photos.stopId, plan.removedStopIds)), db.delete(stops).where(inArray(stops.id, plan.removedStopIds)));
      }
      for (const s of plan.stops) {
        queries.push(
          s.existing
            ? db.update(stops).set({ ...s.fields, position: s.position, updatedAt: now() }).where(eq(stops.id, s.id))
            : db.insert(stops).values({ ...s.fields, id: s.id, tripId: id, position: s.position }),
        );
      }
      queries.push(db.update(photos).set({ postcard: null }).where(eq(photos.tripId, id)));
      for (const s of plan.stops) {
        s.postcard.forEach((photoId, i) => queries.push(db.update(photos).set({ postcard: i }).where(eq(photos.id, photoId))));
      }
      await run(queries);

      return { trip: await mustGet(id), removedPhotoIds: plan.removedPhotoIds };
    },

    async deleteTrip(id) {
      const trip = await mustGet(id);
      await run([
        db.delete(photos).where(eq(photos.tripId, id)),
        db.delete(stops).where(eq(stops.tripId, id)),
        db.delete(trips).where(eq(trips.id, id)),
      ]);
      return trip.stops.flatMap((s) => s.photos.map((p) => p.id));
    },

    async addPhoto(tripId, stopId, photo) {
      const [stop] = await db.select({ id: stops.id }).from(stops).where(and(eq(stops.id, stopId), eq(stops.tripId, tripId)));
      if (!stop) throw new NotFoundError(`Trip ${tripId} has no such stop`);
      const [row] = await db.insert(photos).values({ ...photo, tripId, stopId }).returning();
      return row;
    },

    async isPhotoPublished(id) {
      const rows = await db
        .select({ id: photos.id })
        .from(photos)
        .innerJoin(trips, eq(trips.id, photos.tripId))
        .where(and(eq(photos.id, id), eq(trips.draft, false)));
      return rows.length > 0;
    },

    async exportAll() {
      return { trips: await db.select().from(trips), stops: await db.select().from(stops), photos: await db.select().from(photos) };
    },

    async replaceAll(rows) {
      await run([
        db.delete(photos),
        db.delete(stops),
        db.delete(trips),
        ...rows.trips.map((row) => db.insert(trips).values(row)),
        ...rows.stops.map((row) => db.insert(stops).values(row)),
        ...rows.photos.map((row) => db.insert(photos).values(row)),
      ]);
    },

    async removePhoto(id) {
      await run([
        db.update(trips).set({ coverPhotoId: null }).where(eq(trips.coverPhotoId, id)),
        db.delete(photos).where(eq(photos.id, id)),
      ]);
    },
  };
}
