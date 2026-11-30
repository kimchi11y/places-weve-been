import { describe, expect, it } from 'vitest';
import { connect } from '../scripts/connect';

const record = JSON.stringify({
  backend: 'firebase',
  firebase: { projectId: 'trips-123', storageBucket: 'trips-123.firebasestorage.app', apiKey: 'k', authDomain: 'trips-123.firebaseapp.com', appId: '1:1:web:1' },
});

describe('backup and restore with --remote on a Firebase site', () => {
  it.each(['FIRESTORE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'])('refuses while %s is set, naming it and the project', async (name) => {
    await expect(connect({ remote: true, record, env: { [name]: '127.0.0.1:1' } })).rejects.toThrow(new RegExp(`${name} is set, so the emulator would be used instead of trips-123`));
  });

  it('names every variable that is set', async () => {
    await expect(connect({ remote: true, record, env: { FIRESTORE_EMULATOR_HOST: 'a:1', FIREBASE_AUTH_EMULATOR_HOST: 'b:2' } })).rejects.toThrow(/FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST are set/);
  });

  it('connects to the real project when none is set', async () => {
    const connection = await connect({ remote: true, record, env: {} });
    expect(connection.description).toBe('your Firebase project trips-123');
  });
});
