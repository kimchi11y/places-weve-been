/** `npm run setup`: asks which backend to use, then only what that backend needs, and writes its config. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { planSetup, SetupError, type Answers, type Plan } from './plan';

const root = fileURLToPath(new URL('../../', import.meta.url));
const rl = createInterface({ input: process.stdin, output: process.stdout });

async function ask(question: string, fallback?: string): Promise<string> {
  const answer = (await rl.question(fallback ? `${question} [${fallback}]: ` : `${question}: `)).trim();
  return answer || fallback || '';
}

async function yes(question: string, fallback = false): Promise<boolean> {
  const answer = (await ask(`${question} (y/n)`, fallback ? 'y' : 'n')).toLowerCase();
  return answer.startsWith('y');
}

async function collect(): Promise<Answers> {
  console.log('Which backend will hold the site’s trips, photos and sign-in?');
  console.log('  1) Cloudflare   (D1, R2, Access)');
  console.log('  2) Firebase     (Firestore, Storage, Auth; needs the paid Blaze plan)');
  console.log('  3) Self-hosted  (SQLite file, photo folder, Tailscale)');
  for (;;) {
    const choice = await ask('Choose 1, 2 or 3');
    if (choice === '1') return { backend: 'cloudflare' };
    if (choice === '3') {
      const editors = (await ask('Who may use /admin? Their Tailscale logins, comma-separated')).split(',').filter((e) => e.trim());
      return { backend: 'self-hosted', editors, tailscaleHostname: await ask('Tailscale hostname for the site', 'trips') };
    }
    if (choice === '2') {
      console.log('\nFirebase console → Project settings → Your apps → Web app → SDK setup and configuration.');
      console.log('These values are public (every browser gets them), so they are safe to commit.');
      const projectId = await ask('projectId');
      return {
        backend: 'firebase',
        web: {
          apiKey: await ask('apiKey'),
          authDomain: await ask('authDomain', projectId && `${projectId}.firebaseapp.com`),
          projectId,
          storageBucket: await ask('storageBucket', projectId && `${projectId}.firebasestorage.app`),
          appId: await ask('appId'),
        },
        firstEditor: await ask('Email of the first editor (the first person allowed in)'),
      };
    }
  }
}

async function write(plan: Plan): Promise<void> {
  for (const file of plan.files) {
    const target = new URL(file.path, `file://${root}`);
    if (existsSync(target)) {
      if (readFileSync(target, 'utf8') === file.content) {
        console.log(`  ${file.path}: already up to date`);
        continue;
      }
      if (!(await yes(`${file.path} already exists. Overwrite it with the new settings?`))) {
        console.log(`  ${file.path}: left as it was`);
        continue;
      }
    }
    writeFileSync(target, file.content);
    console.log(`  ${file.path}: written`);
  }
}

function firebaseCliInstalled(): boolean {
  return spawnSync('firebase', ['--version'], { stdio: 'ignore' }).status === 0;
}

try {
  const answers = await collect();
  const existing: Record<string, string> = {};
  for (const path of ['.env', 'firebase.json', 'firestore.rules', 'storage.rules', '.firebaserc']) {
    if (existsSync(root + path)) existing[path] = readFileSync(root + path, 'utf8');
  }
  const plan = planSetup(answers, { envExample: readFileSync(`${root}.env.example`, 'utf8'), existing });

  console.log('');
  await write(plan);
  console.log(`\n${plan.notes.join('\n')}`);
  if (plan.checklist.length > 0) console.log(`\n${plan.checklist.join('\n')}`);

  if (plan.deployCommand) {
    if (!firebaseCliInstalled()) {
      console.log('\nTo deploy the rules and index later, install the Firebase CLI (npm i -g firebase-tools) and run:');
      console.log(`  ${plan.deployCommand.join(' ')}`);
    } else if (await yes('\nDeploy the Firestore rules and index and the Storage rules now? Do the console steps above first', false)) {
      const [command, ...args] = plan.deployCommand;
      spawnSync(command, args, { stdio: 'inherit', cwd: root });
    }
  }
} catch (error) {
  if (!(error instanceof SetupError)) throw error;
  console.error(`\n${error.message} Nothing was written; run npm run setup again.`);
  process.exitCode = 1;
} finally {
  rl.close();
}
