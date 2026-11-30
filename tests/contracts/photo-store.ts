import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deletePhotoFiles, photoKey, type PhotoStore } from '../../src/server/photos/photo-store';

/** What a backend gives the Photo store contract. Only `store` is required. */
export interface PhotoStoreHarness {
  store: PhotoStore;
  /** Cleans up (delete the test folder or bucket contents). Runs after every test. */
  close?(): Promise<void> | void;
}

export interface PhotoStoreContract {
  name: string;
  /** Called before every test, so each test gets an empty store. May be async. */
  create: () => Promise<PhotoStoreHarness> | PhotoStoreHarness;
  /** For backends that need something external (an emulator): the suite skips when false. */
  available?: () => Promise<boolean> | boolean;
}

const read = async (file: { body: ReadableStream<Uint8Array> }) => new Uint8Array(await new Response(file.body).arrayBuffer());

export function photoStoreContract({ name, create, available }: PhotoStoreContract) {
  describe(`${name} photo store`, () => {
    // A cold emulator can take longer than vitest's 5 seconds to answer the first time
    if (available) vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
    let harness: PhotoStoreHarness | undefined;
    let store: PhotoStore;
    let up: Promise<boolean> | undefined;
    beforeEach(async (ctx) => {
      up ??= Promise.resolve(available ? available() : true);
      if (!(await up)) return ctx.skip();
      harness = await create();
      store = harness.store;
    });
    afterEach(async () => {
      await harness?.close?.();
      harness = undefined;
    });

    it('stores, serves and deletes photo files', async () => {
      const bytes = new Uint8Array([1, 2, 3]);
      await store.put(photoKey('p1', 'thumb'), bytes, 'image/webp');
      const file = await store.get(photoKey('p1', 'thumb'));
      expect(file).toMatchObject({ contentType: 'image/webp', size: 3 });
      expect(await read(file!)).toEqual(bytes);

      await deletePhotoFiles(store, ['p1']);
      expect(await store.get(photoKey('p1', 'thumb'))).toBeNull();
    });

    it('has no file for a key it was never given', async () => {
      expect(await store.get(photoKey('nothing', 'full'))).toBeNull();
    });

    it('replaces a file stored again under the same key', async () => {
      await store.put(photoKey('p1', 'full'), new Uint8Array([1]), 'image/jpeg');
      await store.put(photoKey('p1', 'full'), new Uint8Array([4, 5]), 'image/webp');
      const file = await store.get(photoKey('p1', 'full'));
      expect(file).toMatchObject({ contentType: 'image/webp', size: 2 });
      expect(await read(file!)).toEqual(new Uint8Array([4, 5]));
    });

    it('deletes only the photos asked for, and skips ones that are missing', async () => {
      await store.put(photoKey('keep', 'tile'), new Uint8Array([1]), 'image/webp');
      await store.put(photoKey('gone', 'tile'), new Uint8Array([2]), 'image/webp');
      await deletePhotoFiles(store, ['gone', 'never-existed']);
      expect(await store.get(photoKey('gone', 'tile'))).toBeNull();
      expect(await store.get(photoKey('keep', 'tile'))).not.toBeNull();
    });

    it('never reads or writes outside its folder', async () => {
      for (const key of ['../secret.webp', '/etc/passwd', 'photos/../../x', 'photos//x', '.hidden']) {
        await expect(store.get(key)).rejects.toThrow('Not a valid photo key');
        await expect(store.put(key, new Uint8Array([1]), 'image/webp')).rejects.toThrow('Not a valid photo key');
        await expect(store.delete([key])).rejects.toThrow('Not a valid photo key');
      }
    });
  });
}
