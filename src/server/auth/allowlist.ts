/**
 * The Allowlist: the emails permitted to sign in to a Firebase site, each with a flag for whether
 * they may also use the editor. Stored in Firestore, one document per person in the `allowlist`
 * collection, whose id is the lowercased email: `{ email, editor }`.
 */
import type { DocumentData, Firestore } from 'firebase-admin/firestore';

export interface AllowlistEntry {
  /** lowercased */
  email: string;
  /** may use the trip editor, not only see the trips */
  editor: boolean;
}

export interface Allowlist {
  get(email: string): Promise<AllowlistEntry | null>;
  hasEditor(): Promise<boolean>;
  list(): Promise<AllowlistEntry[]>;
  /** Adds the email, or changes whether it may edit. */
  add(email: string, editor: boolean): Promise<void>;
  remove(email: string): Promise<void>;
}

export const ALLOWLIST_COLLECTION = 'allowlist';

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Document ids can't contain "/", and no real address does either. */
const idOf = (email: string) => {
  const id = normalizeEmail(email);
  if (!id || id.includes('/')) throw new Error(`“${email}” isn’t an email address.`);
  return id;
};

export function firestoreAllowlist(db: Firestore): Allowlist {
  const people = db.collection(ALLOWLIST_COLLECTION);
  const entry = (id: string, data: DocumentData): AllowlistEntry => ({ email: id, editor: data.editor === true });
  return {
    async get(email) {
      const id = idOf(email);
      const doc = await people.doc(id).get();
      return doc.exists ? entry(id, doc.data()!) : null;
    },
    async hasEditor() {
      return !(await people.where('editor', '==', true).limit(1).get()).empty;
    },
    async list() {
      return (await people.get()).docs.map((doc) => entry(doc.id, doc.data())).sort((a, b) => a.email.localeCompare(b.email));
    },
    async add(email, editor) {
      const id = idOf(email);
      await people.doc(id).set({ email: id, editor });
    },
    async remove(email) {
      await people.doc(idOf(email)).delete();
    },
  };
}

export const ALLOWLIST_CACHE_MS = 60_000;

/** What requests ask: Firestore at most once a minute per email, so someone removed is cut off within about a minute. */
export function cachedAllowlist(allowlist: Allowlist, { now = Date.now, ttl = ALLOWLIST_CACHE_MS } = {}) {
  const seen = new Map<string, { at: number; entry: Promise<AllowlistEntry | null> }>();
  return {
    /** `fresh` skips what is remembered (signing in always looks again). */
    get(email: string, { fresh = false } = {}) {
      const id = normalizeEmail(email);
      const known = seen.get(id);
      if (!fresh && known && now() - known.at < ttl) return known.entry;
      const looked = allowlist.get(id);
      seen.set(id, { at: now(), entry: looked });
      // a failed look-up isn't remembered
      looked.catch(() => seen.delete(id));
      return looked;
    },
  };
}

/**
 * First start: lists the editor `npm run setup` asked for, but only while nobody on the Allowlist can
 * edit. Once an editor exists this never writes (and the caller never calls it again).
 */
export async function seedAllowlist(allowlist: Allowlist, firstEditor: string | undefined) {
  if (!firstEditor?.trim()) return;
  if (!(await allowlist.hasEditor())) await allowlist.add(firstEditor, true);
}
