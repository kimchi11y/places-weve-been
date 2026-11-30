/**
 * `npm run seed`: loads the example trips in seed/trips/ into what `npm run dev` uses, and loading
 * again replaces them (and only them).
 *
 *   npm run seed                 Cloudflare: the local simulation (.wrangler/)
 *                                Firebase: the emulators (start them first with `npm run emulators`)
 *   npm run seed -- --remote     Firebase only: your REAL project, after asking
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs, promisify } from 'node:util';
import { getPlatformProxy } from 'wrangler';
import { r2PhotoStore } from '../src/server/photos/r2';
import { d1TripStore } from '../src/server/stores/d1';
import { seedExamples } from './seed-examples';
import { emulatorsReachable, planSeed, SeedRefused } from './seed-target';

const { values } = parseArgs({ options: { remote: { type: 'boolean', default: false } } });
const SEED = path.resolve('seed/trips');

let plan;
try {
  plan = planSeed({
    record: existsSync('backend.json') ? readFileSync('backend.json', 'utf8') : undefined,
    remote: values.remote!,
    interactive: Boolean(process.stdin.isTTY),
    env: process.env,
  });
} catch (error) {
  if (!(error instanceof SeedRefused)) throw error;
  console.error(error.message);
  process.exit(1);
}

if (plan.backend === 'cloudflare') {
  await promisify(execFile)(path.resolve('node_modules/.bin/wrangler'), ['d1', 'migrations', 'apply', 'DB', '--local'], { env: { ...process.env, CI: 'true' } });
  const { env, dispose } = await getPlatformProxy<{ DB: any; PHOTOS: any }>();
  try {
    await seedExamples(d1TripStore(env.DB), r2PhotoStore(env.PHOTOS), SEED);
  } finally {
    await dispose();
  }
} else {
  if (plan.emulated) {
    const problem = await emulatorsReachable(process.env);
    if (problem) {
      console.error(problem);
      process.exit(1);
    }
  } else {
    console.log(`This loads the example trips into your REAL Firebase project, ${plan.projectId} (bucket ${plan.storageBucket}).`);
    console.log('Examples loaded before are replaced; your other trips are left alone.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question('Type "seed" to go ahead: ');
    prompt.close();
    if (answer.trim() !== 'seed') {
      console.log('Stopped. Nothing was changed.');
      process.exit(0);
    }
  }
  // Loaded only now, so seeding Cloudflare never needs the Firebase SDK.
  const { getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const { getStorage } = await import('firebase-admin/storage');
  const { createFirestoreTripStore } = await import('../src/server/stores/firestore');
  const { firebaseStoragePhotoStore } = await import('../src/server/photos/firebase-storage');
  const app = getApps()[0] ?? initializeApp({ projectId: plan.projectId, storageBucket: plan.storageBucket });
  console.log(plan.emulated ? 'Seeding the Firebase emulators.' : `Seeding ${plan.projectId}.`);
  await seedExamples(createFirestoreTripStore(getFirestore(app)), firebaseStoragePhotoStore(getStorage(app).bucket()), SEED);
}
