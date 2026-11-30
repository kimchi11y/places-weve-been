import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError, type TripInput, type TripRecord } from '../../src/schema/trip';
import { NotFoundError, type TripStore } from '../../src/server/stores/trip-store';

/**
 * What a backend gives the Trip store contract. `store` is the only thing every backend
 * must provide; the optional hooks reach inside a backend to set up situations that the
 * public interface can't, and the tests that need one are skipped without it.
 */
export interface TripStoreHarness {
  store: TripStore;
  /** Cleans up (close connections, delete the test data). Runs after every test. */
  close?(): Promise<void> | void;
  /** Makes saving a stop with this name fail part-way through a save. */
  failStopInsert?(stopName: string): Promise<void>;
  /** Puts handwritten notes (the old format) on a stop, behind the store's back. */
  setLegacyNotes?(stopId: string, notes: string[]): Promise<void>;
}

export interface TripStoreContract {
  name: string;
  /** Called before every test, so each test gets an empty store. May be async. */
  create: () => Promise<TripStoreHarness> | TripStoreHarness;
  /** For backends that need something external (an emulator): the suite skips when false. */
  available?: () => Promise<boolean> | boolean;
}

const jeju = { title: 'Jeju Island', startDate: '2025-04-03', endDate: '2025-04-08', countries: ['kr'], summary: 'Slow island days.' };
const stop = (name: string, extra: Partial<NonNullable<TripInput['stops']>[number]> = {}) => ({
  name, code: 'cju', lat: 33.5, lng: 126.53, date: '2025-04-03', story: 'Black pork barbecue.', ...extra,
});
/** The trip as the editor would send it back, with the given stops. */
const edit = (trip: TripRecord, stops: TripInput['stops'], extra: Partial<TripInput> = {}): TripInput => ({
  title: trip.title, startDate: trip.startDate, endDate: trip.endDate, countries: trip.countries,
  summary: trip.summary, draft: trip.draft, stops, ...extra,
});
const photo = (id: string, fileName: string, takenAt: string | null = null) => ({ id, fileName, takenAt, width: 2000, height: 1500 });

async function errorsOf(promise: Promise<unknown>) {
  const error = await promise.then(() => undefined, (e) => e);
  expect(error).toBeInstanceOf(ValidationError);
  return (error as ValidationError).errors;
}

export function tripStoreContract({ name, create, available }: TripStoreContract) {
  describe(`${name} trip store`, () => {
    // A cold emulator can take longer than vitest's 5 seconds to answer the first time
    if (available) vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
    let harness: TripStoreHarness | undefined;
    let store: TripStore;
    let up: Promise<boolean> | undefined;
    beforeEach(async (ctx) => {
      up ??= Promise.resolve(available ? available() : true);
      if (!(await up)) return ctx.skip();
      harness = await create();
      store = harness!.store;
    });
    afterEach(async () => {
      await harness?.close?.();
      harness = undefined;
    });

  describe('trips', () => {
    it('starts a trip as a draft, with an id from its title and year', async () => {
      const trip = await store.createTrip(jeju);
      expect(trip).toMatchObject({ id: 'jeju-island-2025', draft: true, countries: ['KR'], stops: [] });
      expect(await store.listTrips()).toEqual([]);
      expect(await store.listTrips({ drafts: true })).toHaveLength(1);
    });

    it('takes names in any script', async () => {
      const tokyo = await store.createTrip({ ...jeju, title: '東京' });
      expect([tokyo.id, (await store.createTrip({ ...jeju, title: '大阪' })).id]).toEqual(['東京-2025', '大阪-2025']);
      const { trip } = await store.saveTrip(tokyo.id, edit(tokyo, [stop('浅草'), stop('渋谷')]));
      expect(trip.stops.map((s) => s.name)).toEqual(['浅草', '渋谷']);
      expect(await errorsOf(store.saveTrip(tokyo.id, edit(tokyo, [stop('🏝️')])))).toEqual(['Stop 1 needs a name.']);
    });

    it('explains what is wrong in plain words', async () => {
      const errors = await errorsOf(store.createTrip({ ...jeju, title: ' ', endDate: '2025-04-01', countries: ['XX'] }));
      expect(errors).toEqual(['The trip needs a title.', 'Unknown country code XX.', 'The trip ends before it starts.']);
      expect(await errorsOf(store.createTrip({ ...jeju, endDate: '2025-04-01' }))).toEqual(['The trip ends before it starts.']);
      await store.createTrip(jeju);
      expect(await errorsOf(store.createTrip(jeju))).toEqual(["There's already a trip called jeju-island-2025."]);
    });

    it('saves stops in order and tidies what was typed', async () => {
      const trip = await store.createTrip(jeju);
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [
        stop('Jeju City', { story: '  Tangerines! ' }),
        stop('Seogwipo', { code: 'SGP', date: '2025-04-07' }),
      ], { vlog: '' }));
      expect(saved.stops.map((s) => [s.position, s.name, s.code, s.story])).toEqual([
        [0, 'Jeju City', 'CJU', 'Tangerines!'],
        [1, 'Seogwipo', 'SGP', 'Black pork barbecue.'],
      ]);
      expect(saved.vlog).toBeNull();
    });

    it('leaves old handwritten notes as they were', async (ctx) => {
      const setLegacyNotes = harness!.setLegacyNotes;
      if (!setLegacyNotes) return ctx.skip();
      const trip = await store.createTrip(jeju);
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City')]));
      const id = saved.stops[0].id;
      await setLegacyNotes(id, ['Tangerines!']);
      const { trip: again } = await store.saveTrip(trip.id, edit(trip, [{ ...stop('Jeju-si'), id }, stop('Seogwipo')]));
      expect(again.stops.map((s) => [s.name, s.notes])).toEqual([['Jeju-si', ['Tangerines!']], ['Seogwipo', []]]);
    });

    it('rejects stops with the same name', async () => {
      const trip = await store.createTrip(jeju);
      expect(await errorsOf(store.saveTrip(trip.id, edit(trip, [stop('Jeju City'), stop('jeju city')])))).toEqual([
        'Two stops are called "jeju city".',
      ]);
    });

    it('rejects the same stop sent twice, instead of losing one', async () => {
      const trip = await store.createTrip(jeju);
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City')]));
      const id = saved.stops[0].id;
      expect(await errorsOf(store.saveTrip(trip.id, edit(trip, [{ ...stop('Jeju City'), id }, { ...stop('Seogwipo'), id }])))).toEqual([
        'Seogwipo: this stop is in the trip twice. Reload and try again.',
      ]);
      expect((await store.getTrip(trip.id))!.stops.map((s) => s.name)).toEqual(['Jeju City']);
    });

    it('only publishes trips whose stops all have photos', async () => {
      const trip = await store.createTrip(jeju);
      expect(await errorsOf(store.saveTrip(trip.id, edit(trip, [], { draft: false })))).toEqual([
        'Add at least one stop before publishing, or keep it as a draft.',
      ]);
      const { trip: withStop } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City')]));
      const city = withStop.stops[0];
      expect(await errorsOf(store.saveTrip(trip.id, edit(withStop, [{ ...stop('Jeju City'), id: city.id }], { draft: false })))).toEqual([
        'Jeju City has no photos yet. Add some, or keep the trip as a draft.',
      ]);
      await store.addPhoto(trip.id, city.id, photo('p1', 'a.jpg'));
      const { trip: published } = await store.saveTrip(trip.id, edit(withStop, [{ ...stop('Jeju City'), id: city.id }], { draft: false }));
      expect(published.draft).toBe(false);
      expect(await store.listTrips()).toEqual([{ id: trip.id, title: 'Jeju Island', startDate: '2025-04-03', draft: false }]);
    });
  });

  describe('photos', () => {
    async function tripWithPhotos() {
      const trip = await store.createTrip(jeju);
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City'), stop('Seogwipo')]));
      const [city, seogwipo] = saved.stops;
      await store.addPhoto(trip.id, city.id, photo('undated', 'IMG_2.jpg'));
      await store.addPhoto(trip.id, city.id, photo('later', 'IMG_9.jpg', '2025-04-03 18:00:00'));
      await store.addPhoto(trip.id, city.id, photo('earlier', 'IMG_10.jpg', '2025-04-03 09:00:00'));
      await store.addPhoto(trip.id, seogwipo.id, photo('falls', 'IMG_1.jpg'));
      return (await store.getTrip(trip.id))!;
    }

    it('lists them in the order they were taken, undated ones last', async () => {
      const trip = await tripWithPhotos();
      expect(trip.stops[0].photos.map((p) => p.id)).toEqual(['earlier', 'later', 'undated']);
    });

    it('keeps photos when a stop is renamed, and remembers postcard picks', async () => {
      const trip = await tripWithPhotos();
      const [city, seogwipo] = trip.stops;
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [
        { ...stop('Jeju-si'), id: city.id, postcard: ['undated', 'earlier'] },
        { ...stop('Seogwipo'), id: seogwipo.id },
      ], { coverPhotoId: 'falls' }));
      expect(saved.stops[0].name).toBe('Jeju-si');
      expect(saved.stops[0].photos.map((p) => [p.id, p.postcard])).toEqual([['earlier', 1], ['later', null], ['undated', 0]]);
      expect(saved.coverPhotoId).toBe('falls');
    });

    it("won't use another stop's photo on a postcard", async () => {
      const trip = await tripWithPhotos();
      const [city, seogwipo] = trip.stops;
      const errors = await errorsOf(store.saveTrip(trip.id, edit(trip, [
        { ...stop('Jeju City'), id: city.id, postcard: ['falls'] },
        { ...stop('Seogwipo'), id: seogwipo.id },
      ])));
      expect(errors).toEqual(["Jeju City: a postcard photo isn't in this stop any more."]);
    });

    it('removing a stop removes its photos and says which, so their files can go too', async () => {
      const trip = await tripWithPhotos();
      const { trip: saved, removedPhotoIds } = await store.saveTrip(trip.id, edit(trip, [{ ...stop('Seogwipo'), id: trip.stops[1].id }]));
      expect(saved.stops.map((s) => s.name)).toEqual(['Seogwipo']);
      expect(removedPhotoIds.sort()).toEqual(['earlier', 'later', 'undated']);
    });

    it('a removed cover photo stops being the cover', async () => {
      const trip = await tripWithPhotos();
      await store.saveTrip(trip.id, edit(trip, trip.stops.map((s) => ({ ...stop(s.name), id: s.id })), { coverPhotoId: 'falls' }));
      await store.removePhoto('falls');
      expect((await store.getTrip(trip.id))!.coverPhotoId).toBeNull();
    });

    it('loads whole trips at once, published ones unless drafts are asked for', async () => {
      const trip = await tripWithPhotos();
      await store.saveTrip(trip.id, edit(trip, trip.stops.map((s) => ({ ...stop(s.name), id: s.id })), { draft: false }));
      await store.createTrip({ ...jeju, title: 'Seoul', startDate: '2023-05-01', endDate: '2023-05-05' });
      expect((await store.getTrips()).map((t) => [t.id, t.stops.map((s) => s.photos.length)])).toEqual([['jeju-island-2025', [3, 1]]]);
      expect((await store.getTrips({ drafts: true })).map((t) => t.id)).toEqual(['jeju-island-2025', 'seoul-2023']);
    });

    it('reorders stops without touching their photos', async () => {
      const trip = await tripWithPhotos();
      const { trip: saved, removedPhotoIds } = await store.saveTrip(trip.id, edit(trip, [...trip.stops].reverse().map((s) => ({ ...stop(s.name), id: s.id }))));
      expect(saved.stops.map((s) => [s.name, s.photos.length])).toEqual([['Seogwipo', 1], ['Jeju City', 3]]);
      expect(removedPhotoIds).toEqual([]);
    });

    it('changes nothing when a save is refused', async () => {
      const trip = await tripWithPhotos();
      expect(await errorsOf(store.saveTrip(trip.id, edit(trip, [{ ...stop('New name'), id: 'deleted-elsewhere' }], { title: 'Changed' })))).toEqual([
        'New name: this stop was deleted elsewhere. Reload and try again.',
      ]);
      expect(await errorsOf(store.saveTrip(trip.id, edit(trip, [], { coverPhotoId: 'falls' })))).toEqual(["The cover photo isn't in this trip any more."]);
      expect(await store.getTrip(trip.id)).toEqual(trip);
    });

    it('keeps every photo when several are added at the same moment', async () => {
      const trip = await store.createTrip(jeju);
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City'), stop('Seogwipo')]));
      const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
      await Promise.all(ids.map((id, i) => store.addPhoto(trip.id, saved.stops[i % 2].id, photo(id, `${id}.jpg`))));
      const found = (await store.getTrip(trip.id))!.stops.flatMap((s) => s.photos.map((p) => p.id));
      expect(found.sort()).toEqual([...ids].sort());
    });

    it('refuses a photo for a stop the trip does not have', async () => {
      const trip = await store.createTrip(jeju);
      await expect(store.addPhoto(trip.id, 'no-such-stop', photo('p1', 'a.jpg'))).rejects.toBeInstanceOf(NotFoundError);
      await expect(store.addPhoto('no-such-trip', 'no-such-stop', photo('p1', 'a.jpg'))).rejects.toBeInstanceOf(NotFoundError);
    });

    it('deleting a trip returns all its photo ids', async () => {
      const trip = await tripWithPhotos();
      expect((await store.deleteTrip(trip.id)).sort()).toEqual(['earlier', 'falls', 'later', 'undated']);
      expect(await store.getTrip(trip.id)).toBeUndefined();
    });

    it('lists more trips than one batch with each trip keeping only its own photos', async () => {
      const made = [];
      for (let i = 0; i < 65; i++) {
        const trip = await store.createTrip({ ...jeju, title: `Trip ${i}`, startDate: `2025-01-${String(i % 28 + 1).padStart(2, '0')}` });
        const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('A'), stop('B')]));
        await store.addPhoto(trip.id, saved.stops[0].id, photo(`t${i}-a`, 'a.jpg'));
        await store.addPhoto(trip.id, saved.stops[1].id, photo(`t${i}-b`, 'b.jpg'));
        await store.saveTrip(trip.id, edit(saved, saved.stops.map((s) => ({ ...stop(s.name), id: s.id })), { draft: false }));
        made.push({ id: trip.id, photos: 2 });
      }
      const listed = await store.getTrips();
      expect(listed.length).toBe(65);
      for (const { id, photos } of made) {
        const found = listed.find((t) => t.id === id)!;
        expect(found.stops.flatMap((s) => s.photos).length, id).toBe(photos);
        expect(found.stops.flatMap((s) => s.photos).every((p) => p.tripId === id)).toBe(true);
      }
    });

    describe('a trip with hundreds of photos', () => {
      const count = 600;
      async function bigTrip() {
        const trip = await store.createTrip(jeju);
        const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City'), stop('Seogwipo')]));
        const ids = Array.from({ length: count }, (_, i) => `big${String(i).padStart(3, '0')}`);
        for (let i = 0; i < ids.length; i += 50) {
          await Promise.all(ids.slice(i, i + 50).map((id, j) => store.addPhoto(trip.id, saved.stops[(i + j) % 2].id, photo(id, `${id}.jpg`))));
        }
        return { trip: saved, ids };
      }

      it('deletes it with every photo id returned and nothing left behind', async () => {
        const { trip, ids } = await bigTrip();
        expect((await store.deleteTrip(trip.id)).sort()).toEqual(ids);
        expect(await store.getTrip(trip.id)).toBeUndefined();
        expect((await store.exportAll()).photos).toEqual([]);
      });

      it('saves it after the stop holding most photos is removed', async () => {
        const { trip, ids } = await bigTrip();
        const { trip: after, removedPhotoIds } = await store.saveTrip(trip.id, edit(trip, [{ ...stop('Jeju City'), id: trip.stops[0].id }]));
        expect(removedPhotoIds.length).toBe(count / 2);
        expect(after.stops.flatMap((s) => s.photos).length).toBe(count / 2);
        expect(ids.length).toBe(count);
      });
    });
  });

  describe('saving is all or nothing', () => {
    it('undoes a whole save when part of it fails', async (ctx) => {
      const failStopInsert = harness!.failStopInsert;
      if (!failStopInsert) return ctx.skip();
      const trip = await store.createTrip(jeju);
      const { trip: saved } = await store.saveTrip(trip.id, edit(trip, [stop('A')]));
      await failStopInsert('B');
      await expect(store.saveTrip(trip.id, edit(trip, [stop('B')], { title: 'Changed' }))).rejects.toThrow();
      expect(await store.getTrip(trip.id)).toEqual(saved);
    });

    it('copes with people reading while someone saves', async () => {
      const trip = await store.createTrip(jeju);
      const work = Array.from({ length: 30 }, (_, i) => (i % 3 ? store.getTrips({ drafts: true }) : store.saveTrip(trip.id, edit(trip, [stop(`S${i}`)]))));
      expect((await Promise.allSettled(work)).filter((r) => r.status === 'rejected')).toEqual([]);
    });
  });

  describe('published photos', () => {
    it('are only the photos of trips that are on the site', async () => {
      const trip = await store.createTrip(jeju);
      const { trip: withStop } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City')]));
      const city = withStop.stops[0];
      await store.addPhoto(trip.id, city.id, photo('p1', 'a.jpg'));
      expect(await store.isPhotoPublished('p1')).toBe(false);
      expect(await store.isPhotoPublished('nope')).toBe(false);
      await store.saveTrip(trip.id, edit(withStop, [{ ...stop('Jeju City'), id: city.id }], { draft: false }));
      expect(await store.isPhotoPublished('p1')).toBe(true);
      await store.saveTrip(trip.id, edit(withStop, [{ ...stop('Jeju City'), id: city.id }], { draft: true }));
      expect(await store.isPhotoPublished('p1')).toBe(false);
      await store.saveTrip(trip.id, edit(withStop, [{ ...stop('Jeju City'), id: city.id }], { draft: false }));
      await store.removePhoto('p1');
      expect(await store.isPhotoPublished('p1')).toBe(false);
    });
  });

  describe('backup rows', () => {
    /** A trip with a postcard pick, a cover and a draft flag, plus a second, empty trip. */
    async function filled() {
      const trip = await store.createTrip(jeju);
      const { trip: withStops } = await store.saveTrip(trip.id, edit(trip, [stop('Jeju City'), stop('Seogwipo', { code: 'SGP' })]));
      const [city, falls] = withStops.stops;
      await store.addPhoto(trip.id, city.id, photo('a', 'a.jpg', '2025-04-03 09:00:00'));
      await store.addPhoto(trip.id, falls.id, photo('b', 'b.jpg'));
      await store.addPhoto(trip.id, falls.id, photo('c', 'c.jpg', '2025-04-07 10:00:00'));
      await store.saveTrip(trip.id, edit(withStops, [
        { ...stop('Jeju City'), id: city.id, postcard: ['a'] },
        { ...stop('Seogwipo', { code: 'SGP' }), id: falls.id, postcard: ['c', 'b'] },
      ], { draft: false, story: 'The long story.', coverPhotoId: 'a' }));
      await store.createTrip({ ...jeju, title: 'Busan' });
      return trip.id;
    }

    it('lists every trip, stop and photo as plain rows', async () => {
      const id = await filled();
      const rows = await store.exportAll();
      expect(rows.trips.map((t) => t.id).sort()).toEqual(['busan-2025', id]);
      expect(rows.trips.find((t) => t.id === id)).toMatchObject({ draft: false, coverPhotoId: 'a', story: 'The long story.', countries: ['KR'] });
      expect(rows.stops.map((s) => [s.name, s.position, s.tripId]).sort()).toEqual([['Jeju City', 0, id], ['Seogwipo', 1, id]]);
      expect(rows.photos.map((p) => [p.id, p.postcard]).sort()).toEqual([['a', 0], ['b', 1], ['c', 0]]);
      expect(rows.photos.find((p) => p.id === 'b')).toMatchObject({ fileName: 'b.jpg', takenAt: null, width: 2000, height: 1500 });
      expect(Object.keys(rows.photos[0]).sort()).toEqual(['createdAt', 'fileName', 'height', 'id', 'postcard', 'stopId', 'takenAt', 'tripId', 'width']);
    });

    it('puts rows back into an empty store exactly as they were', async () => {
      const id = await filled();
      const rows = JSON.parse(JSON.stringify(await store.exportAll()));
      const before = await store.getTrips({ drafts: true });
      await store.replaceAll({ trips: [], stops: [], photos: [] });
      expect(await store.getTrips({ drafts: true })).toEqual([]);
      await store.replaceAll(rows);
      expect(await store.getTrips({ drafts: true })).toEqual(before);
      expect((await store.getTrip(id))!.stops[1].photos.map((p) => [p.id, p.postcard])).toEqual([['c', 0], ['b', 1]]);
    });

    it('replaces what was there, and can be run again', async () => {
      const id = await filled();
      const rows = await store.exportAll();
      await store.deleteTrip(id);
      const other = await store.createTrip({ ...jeju, title: 'Added later' });
      await store.replaceAll(rows);
      await store.replaceAll(rows);
      expect(await store.getTrip(other.id)).toBeUndefined();
      expect(await store.exportAll()).toEqual(rows);
    });

    it('changes nothing when the rows are inconsistent', async () => {
      const id = await filled();
      const before = await store.exportAll();
      const broken = { ...before, photos: [{ ...before.photos[0], stopId: 'no-such-stop' }] };
      await expect(store.replaceAll(broken)).rejects.toThrow();
      expect(await store.exportAll()).toEqual(before);
      expect(await store.getTrip(id)).toBeDefined();
    });
  });
  });
}
