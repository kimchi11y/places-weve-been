import { describe, expect, it } from 'vitest';
import { planSetup } from '../scripts/setup/plan';

const envExample = `# who
EDITORS=you@example.com

# secret
TS_AUTHKEY=

TS_HOSTNAME=trips
`;

const file = (plan: ReturnType<typeof planSetup>, path: string) => plan.files.find((f) => f.path === path);

describe('setup plan: Cloudflare', () => {
  it('records the backend and says what wrangler still needs', () => {
    const plan = planSetup({ backend: 'cloudflare' }, { envExample, existing: {} });
    expect(JSON.parse(file(plan, 'backend.json')!.content)).toEqual({ backend: 'cloudflare' });
    expect(plan.files.map((f) => f.path)).toEqual(['backend.json']);
    expect(plan.notes.join('\n')).toMatch(/wrangler d1 create/);
    expect(plan.notes.join('\n')).toMatch(/wrangler secret put EDITORS/);
  });
});

describe('setup plan: self-hosted', () => {
  it('fills .env from the example, keeping its comments and the secret empty', () => {
    const plan = planSetup({ backend: 'self-hosted', editors: ['a@x.com', 'b@x.com'], tailscaleHostname: 'family' }, { envExample, existing: {} });
    expect(JSON.parse(file(plan, 'backend.json')!.content)).toEqual({ backend: 'self-hosted' });
    expect(file(plan, '.env')!.content).toBe(`# who
EDITORS=a@x.com,b@x.com

# secret
TS_AUTHKEY=

TS_HOSTNAME=family
`);
  });

  it('changes only the answered values in an existing .env, keeping its secret', () => {
    const existing = { '.env': 'EDITORS=old@x.com\nTS_AUTHKEY=tskey-abc\nOTHER=1\n' };
    const plan = planSetup({ backend: 'self-hosted', editors: ['new@x.com'], tailscaleHostname: 'trips' }, { envExample, existing });
    expect(file(plan, '.env')!.content).toBe('EDITORS=new@x.com\nTS_AUTHKEY=tskey-abc\nOTHER=1\nTS_HOSTNAME=trips\n');
  });

  it('rejects an invalid editor email', () => {
    expect(() => planSetup({ backend: 'self-hosted', editors: ['nope'], tailscaleHostname: 'trips' }, { envExample, existing: {} })).toThrow(/email/);
  });
});

const web = { apiKey: 'AIza123', authDomain: 'my-app.firebaseapp.com', projectId: 'my-app', storageBucket: 'my-app.firebasestorage.app', appId: '1:123:web:abc' };

describe('setup plan: Firebase', () => {
  const answers = { backend: 'firebase' as const, web, firstEditor: 'Me@Example.com ' };

  it('puts the public web config in backend.json and the editor email in the private .env', () => {
    const plan = planSetup(answers, { envExample, existing: {} });
    expect(JSON.parse(file(plan, 'backend.json')!.content)).toEqual({ backend: 'firebase', firebase: web });
    expect(file(plan, '.env')!.content).toContain('FIREBASE_FIRST_EDITOR=me@example.com\n');
    expect(file(plan, 'backend.json')!.content).not.toContain('me@example.com');
  });

  it('wires deny-all rules and the project when no firebase files exist', () => {
    const plan = planSetup(answers, { envExample, existing: {} });
    expect(JSON.parse(file(plan, 'firebase.json')!.content)).toEqual({ firestore: { rules: 'firestore.rules', indexes: 'firestore.indexes.json' }, storage: { rules: 'storage.rules' } });
    expect(file(plan, 'firestore.rules')!.content).toMatch(/allow read, write: if false/);
    expect(file(plan, 'storage.rules')!.content).toMatch(/allow read, write: if false/);
    expect(JSON.parse(file(plan, '.firebaserc')!.content)).toEqual({ projects: { default: 'my-app' } });
  });

  it('leaves existing rules and project alone, and only adds missing wiring to firebase.json', () => {
    const existing = {
      'firebase.json': JSON.stringify({ firestore: { rules: 'my.rules' }, emulators: { auth: { port: 9099 } } }),
      'firestore.rules': 'custom',
      '.firebaserc': '{"projects":{"default":"other"}}',
    };
    const plan = planSetup(answers, { envExample, existing });
    expect(file(plan, 'firestore.rules')).toBeUndefined();
    expect(file(plan, '.firebaserc')).toBeUndefined();
    expect(JSON.parse(file(plan, 'firebase.json')!.content)).toEqual({ firestore: { rules: 'my.rules', indexes: 'firestore.indexes.json' }, storage: { rules: 'storage.rules' }, emulators: { auth: { port: 9099 } } });
  });

  it('does not touch firebase.json when the wiring is already there', () => {
    const existing = { 'firebase.json': JSON.stringify({ firestore: { rules: 'a', indexes: 'c' }, storage: { rules: 'b' } }) };
    expect(file(planSetup(answers, { envExample, existing }), 'firebase.json')).toBeUndefined();
  });

  it('adds the index to a firebase.json that only has rules', () => {
    const existing = { 'firebase.json': JSON.stringify({ firestore: { rules: 'a' }, storage: { rules: 'b' } }) };
    expect(JSON.parse(file(planSetup(answers, { envExample, existing }), 'firebase.json')!.content)).toEqual({ firestore: { rules: 'a', indexes: 'firestore.indexes.json' }, storage: { rules: 'b' } });
  });

  it('prints the manual console checklist', () => {
    const text = planSetup(answers, { envExample, existing: {} }).checklist.join('\n');
    for (const word of ['Blaze', 'Firestore', 'Storage', 'Google', 'Email link', 'Authorized domains']) expect(text).toContain(word);
  });

  it('requires a valid editor email and complete web config', () => {
    expect(() => planSetup({ ...answers, firstEditor: 'bad' }, { envExample, existing: {} })).toThrow(/email/);
    expect(() => planSetup({ ...answers, web: { ...web, apiKey: '' } }, { envExample, existing: {} })).toThrow(/apiKey/);
  });

  it('offers a deploy of the rules, the index and Storage for the project', () => {
    expect(planSetup(answers, { envExample, existing: {} }).deployCommand).toEqual(['firebase', 'deploy', '--only', 'firestore:rules,firestore:indexes,storage', '--project', 'my-app']);
    expect(planSetup({ backend: 'cloudflare' }, { envExample, existing: {} }).deployCommand).toBeUndefined();
  });
});
