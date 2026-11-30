/** Where `npm run seed` puts the example trips, and when it refuses. No SDKs here, so it is easy to test. */
import { connect } from 'node:net';
import { firebaseSiteConfig } from '../src/server/backend';
import { EMULATOR_HOSTS, firebaseTarget } from '../src/server/firebase-app';

/** A refusal, with the message to show. Nothing was changed. */
export class SeedRefused extends Error {}

export type SeedPlan =
  | { backend: 'cloudflare' }
  | { backend: 'firebase'; projectId: string; storageBucket: string; emulated: boolean; confirm: boolean };

interface Options {
  /** backend.json's text, or undefined when there is none */
  record: string | undefined;
  remote: boolean;
  interactive: boolean;
  /** Filled in with the emulator addresses when seeding the emulators */
  env: Record<string, string | undefined>;
}

/** Why a run against the real project must not go ahead while emulator variables are set, or undefined. */
export function emulatorVariablesRefusal(projectId: string, env: Record<string, string | undefined>): string | undefined {
  // The Admin SDK would quietly use the emulators instead of the real project.
  const set = Object.keys(EMULATOR_HOSTS).filter((name) => env[name]);
  if (!set.length) return undefined;
  return `${set.join(', ')} ${set.length > 1 ? 'are' : 'is'} set, so the emulator would be used instead of ${projectId}. Unset ${set.length > 1 ? 'them' : 'it'} and run again.`;
}

export function planSeed({ record, remote, interactive, env }: Options): SeedPlan {
  const site = firebaseSiteConfig(record);
  if (!site) {
    if (remote) throw new SeedRefused('--remote is for a Firebase backend. Seeding on Cloudflare always goes to the local simulation.');
    return { backend: 'cloudflare' };
  }
  if (!remote) return { backend: 'firebase', ...firebaseTarget(site, true, env), confirm: false };

  // Checked before anything connects, so without someone at the keyboard the real project is never reached.
  if (!interactive) throw new SeedRefused('Seeding your real Firebase project needs someone at the keyboard. Run this in a terminal.');
  const refusal = emulatorVariablesRefusal(site.projectId, env);
  if (refusal) throw new SeedRefused(refusal);
  return { backend: 'firebase', ...firebaseTarget(site, false, env), confirm: true };
}

const reachableAt = (address: string) =>
  new Promise<boolean>((resolve) => {
    const cut = address.lastIndexOf(':');
    const socket = connect({ host: address.slice(0, cut), port: Number(address.slice(cut + 1)), timeout: 1500 });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('timeout', () => (socket.destroy(), resolve(false)));
    socket.once('error', () => resolve(false));
  });

/** null when the Firestore and Storage emulators answer, otherwise what to tell the person. */
export async function emulatorsReachable(env: Record<string, string | undefined>, probe: (address: string) => Promise<boolean> = reachableAt) {
  const wanted = { Firestore: env.FIRESTORE_EMULATOR_HOST!, Storage: env.FIREBASE_STORAGE_EMULATOR_HOST! };
  const down: string[] = [];
  for (const [name, address] of Object.entries(wanted)) if (!(await probe(address))) down.push(`${name} (${address})`);
  if (!down.length) return null;
  return `The Firebase emulators aren't running: nothing answers for ${down.join(' and ')}.\nStart them in another terminal with \`npm run emulators\` (needs Java), then run this again.`;
}
