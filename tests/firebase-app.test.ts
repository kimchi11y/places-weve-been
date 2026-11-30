import { describe, expect, it } from 'vitest';
import { firebaseSiteConfig } from '../src/server/backend';
import { EMULATOR_HOSTS, firebaseTarget } from '../src/server/firebase-app';

const config = { projectId: 'trips-123', storageBucket: 'trips-123.firebasestorage.app' };

describe('the Firebase project the site uses', () => {
  it('reads the project and bucket from backend.json', () => {
    const record = JSON.stringify({ backend: 'firebase', firebase: { ...config, apiKey: 'k', authDomain: 'a', appId: 'i' } });
    expect(firebaseSiteConfig(record)).toEqual(config);
    expect(firebaseSiteConfig(JSON.stringify({ backend: 'cloudflare' }))).toBeNull();
    expect(firebaseSiteConfig(undefined)).toBeNull();
    expect(() => firebaseSiteConfig(JSON.stringify({ backend: 'firebase' }))).toThrow(/npm run setup/);
  });

  it('uses the emulators in dev, whatever project backend.json names', () => {
    const env: Record<string, string> = {};
    expect(firebaseTarget(config, true, env)).toEqual({ projectId: 'demo-places', storageBucket: 'demo-places.appspot.com', emulated: true });
    expect(env).toEqual(EMULATOR_HOSTS);
  });

  it('keeps emulator addresses someone already set', () => {
    const env = { FIRESTORE_EMULATOR_HOST: 'localhost:9999' };
    firebaseTarget(config, true, env);
    expect(env.FIRESTORE_EMULATOR_HOST).toBe('localhost:9999');
  });

  it('uses the real project outside dev and never touches the emulator settings', () => {
    const env: Record<string, string> = {};
    expect(firebaseTarget(config, false, env)).toEqual({ ...config, emulated: false });
    expect(env).toEqual({});
  });
});
