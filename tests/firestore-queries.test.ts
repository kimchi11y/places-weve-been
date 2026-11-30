import { beforeEach, describe, expect, it } from 'vitest';
import { createFirestoreTripStore } from '../src/server/stores/firestore';
import { clearFirestore, emulatorFirestore, emulatorsUp } from './firebase-emulator';

/** Counts the queries made against the `photos` collection. */
function countingPhotoQueries(db: ReturnType<typeof emulatorFirestore>) {
  const counter = { queries: 0 };
  const wrapped = new Proxy(db, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== 'collection') return typeof value === 'function' ? value.bind(target) : value;
      return (name: string) => {
        const collection = target.collection(name);
        if (name !== 'photos') return collection;
        return new Proxy(collection, {
          get(c, method) {
            const member = Reflect.get(c, method);
            if (method !== 'where') return typeof member === 'function' ? member.bind(c) : member;
            return (...args: Parameters<typeof c.where>) => {
              counter.queries++;
              return c.where(...args);
            };
          },
        });
      };
    },
  });
  return { db: wrapped, counter };
}

describe.skipIf(!emulatorsUp())('Firestore trip store: queries', () => {
  beforeEach(clearFirestore);

  it('loads the photos of all trips with a fixed number of queries, not one per trip', async () => {
    const { db, counter } = countingPhotoQueries(emulatorFirestore());
    const store = createFirestoreTripStore(db);
    for (let i = 0; i < 31; i++) {
      await store.createTrip({ title: `Trip ${i}`, startDate: '2025-04-03', endDate: '2025-04-08', countries: ['kr'], summary: 'Slow days.' });
    }
    counter.queries = 0;
    expect((await store.getTrips({ drafts: true })).length).toBe(31);
    expect(counter.queries).toBe(2); // 31 trips: batches of 30 and 1
  });
});
