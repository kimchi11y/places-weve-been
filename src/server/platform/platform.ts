/** What differs between backends: the Trip store, Photo store and sign-in of each, and the platform they run on. astro.config.mjs points `#platform` at one of them. */
import type { Settings } from '../auth/choose';
import type { Auth } from '../auth/viewer';
import type { PhotoStore } from '../photos/photo-store';
import type { TripStore } from '../stores/trip-store';

export interface Platform {
  tripStore: () => TripStore;
  photoStore: () => PhotoStore;
  /** How visitors sign in; null when it isn't set up (or not safely), so everything stays closed. */
  auth: () => Auth | null;
  settings: Settings;
}
