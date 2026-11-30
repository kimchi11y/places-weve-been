/** Photos in a Firebase Storage bucket (a Google Cloud Storage bucket), for Firebase sites. */
import type { Bucket } from '@google-cloud/storage';
import { Readable } from 'node:stream';
import { safeKey, type PhotoStore } from './photo-store';

export function firebaseStoragePhotoStore(bucket: Bucket): PhotoStore {
  return {
    async put(key, bytes, contentType) {
      // One request, so a half-uploaded photo is never served.
      await bucket.file(safeKey(key)).save(bytes, { contentType, resumable: false });
    },
    async get(key) {
      const file = bucket.file(safeKey(key));
      const metadata = await file.getMetadata().then(([m]) => m, (e) => (e?.code === 404 ? null : Promise.reject(e)));
      if (!metadata) return null;
      return {
        body: Readable.toWeb(file.createReadStream()) as ReadableStream<Uint8Array>,
        contentType: String(metadata.contentType),
        size: Number(metadata.size),
      };
    },
    async delete(keys) {
      const files = keys.map((key) => bucket.file(safeKey(key)));
      await Promise.all(files.map((file) => file.delete({ ignoreNotFound: true })));
    },
  };
}
