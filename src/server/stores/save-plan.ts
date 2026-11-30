/**
 * The rules every Trip store applies when saving a trip, so they can't differ between
 * backends: what the editor sent is checked against what's stored, and the result says which
 * stops are new, which were kept (and where), and which were removed with their photos.
 */
import { newId } from '../ids';
import { parseOrThrow, tripInput, ValidationError, type PhotoRow, type TripInput, type TripRecord } from '../../schema/trip';

/** The order they were taken; undated ones (screenshots, WhatsApp copies) go last, by file name. */
export function byTaken(a: PhotoRow, b: PhotoRow) {
  const byName = a.fileName.localeCompare(b.fileName, undefined, { numeric: true });
  if (a.takenAt && b.takenAt) return a.takenAt.localeCompare(b.takenAt) || byName;
  return a.takenAt ? -1 : b.takenAt ? 1 : byName;
}

type Parsed = ReturnType<typeof tripInput.parse>;
type StopInput = Parsed['stops'][number];

export interface SavePlan {
  /** The trip's own fields, without its stops. */
  details: Omit<Parsed, 'stops'>;
  /** Every stop in its new order; `existing` is what was stored, if it was already there. */
  stops: { id: string; position: number; existing: TripRecord['stops'][number] | undefined; fields: Omit<StopInput, 'id' | 'postcard'>; postcard: string[] }[];
  removedStopIds: string[];
  removedPhotoIds: string[];
}

/** Throws ValidationError with sentences for the editor when the save can't go ahead. */
export function planSave(current: TripRecord, raw: TripInput): SavePlan {
  const input = parseOrThrow(tripInput, raw);
  const known = new Map(current.stops.map((s) => [s.id, s]));
  const errors: string[] = [];
  const sent = new Set<string>();

  const stops = input.stops.map((s, position) => {
    if (s.id && !known.has(s.id)) errors.push(`${s.name}: this stop was deleted elsewhere. Reload and try again.`);
    if (s.id && sent.has(s.id)) errors.push(`${s.name}: this stop is in the trip twice. Reload and try again.`);
    if (s.id) sent.add(s.id);
    const existing = s.id ? known.get(s.id) : undefined;
    const own = new Set(existing?.photos.map((p) => p.id));
    for (const p of s.postcard) if (!own.has(p)) errors.push(`${s.name}: a postcard photo isn't in this stop any more.`);
    if (!input.draft && !own.size) errors.push(`${s.name} has no photos yet. Add some, or keep the trip as a draft.`);
    const { id: _, postcard, ...fields } = s;
    return { id: existing?.id ?? newId(), position, existing, fields, postcard };
  });

  const kept = new Set(stops.map((s) => s.id));
  const removed = current.stops.filter((s) => !kept.has(s.id));
  const keptPhotos = new Set(current.stops.filter((s) => kept.has(s.id)).flatMap((s) => s.photos.map((p) => p.id)));
  if (input.coverPhotoId && !keptPhotos.has(input.coverPhotoId)) errors.push("The cover photo isn't in this trip any more.");
  if (errors.length) throw new ValidationError(errors);

  const { stops: _, ...details } = input;
  return {
    details,
    stops,
    removedStopIds: removed.map((s) => s.id),
    removedPhotoIds: removed.flatMap((s) => s.photos.map((p) => p.id)),
  };
}
