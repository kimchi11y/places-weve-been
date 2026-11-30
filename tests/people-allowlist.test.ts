/**
 * The last-editor guard on the Firestore Allowlist, against the Firestore emulator
 * (`npm run test:emulators`). Skipped when the emulators aren't running.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { firestoreAllowlist, LastEditorError, type Allowlist } from '../src/server/auth/allowlist';
import { clearFirestore, emulatorFirestore, emulatorsUp } from './firebase-emulator';

if (emulatorsUp()) vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 }); // a cold emulator is slow the first time

describe.skipIf(!emulatorsUp())('the Allowlist keeps an editor', () => {
  let allowlist: Allowlist;
  beforeEach(async () => {
    await clearFirestore();
    allowlist = firestoreAllowlist(emulatorFirestore());
  });

  it('refuses to remove the only editor', async () => {
    await allowlist.add('ana@example.com', true);
    await allowlist.add('bo@example.com', false);
    await expect(allowlist.remove('Ana@Example.com')).rejects.toBeInstanceOf(LastEditorError);
    expect(await allowlist.get('ana@example.com')).toEqual({ email: 'ana@example.com', editor: true });
  });

  it('refuses to demote the only editor', async () => {
    await allowlist.add('ana@example.com', true);
    await expect(allowlist.add('ana@example.com', false)).rejects.toBeInstanceOf(LastEditorError);
    expect((await allowlist.get('ana@example.com'))?.editor).toBe(true);
  });

  it('lets an editor go when another remains, themselves included', async () => {
    await allowlist.add('ana@example.com', true);
    await allowlist.add('bo@example.com', true);
    await allowlist.remove('ana@example.com');
    expect(await allowlist.get('ana@example.com')).toBeNull();
    await expect(allowlist.add('bo@example.com', false)).rejects.toBeInstanceOf(LastEditorError);
  });

  it('lets an editor be demoted when another remains', async () => {
    await allowlist.add('ana@example.com', true);
    await allowlist.add('bo@example.com', true);
    await allowlist.add('ana@example.com', false);
    expect((await allowlist.list()).map((p) => [p.email, p.editor])).toEqual([['ana@example.com', false], ['bo@example.com', true]]);
  });

  it('removes people who are not editors freely, and ignores people who are not listed', async () => {
    await allowlist.add('ana@example.com', true);
    await allowlist.add('bo@example.com', false);
    await allowlist.remove('bo@example.com');
    await allowlist.remove('nobody@example.com');
    expect((await allowlist.list()).map((p) => p.email)).toEqual(['ana@example.com']);
  });

  it('cannot lose both editors by removing them at the same time', async () => {
    await allowlist.add('ana@example.com', true);
    await allowlist.add('bo@example.com', true);
    const results = await Promise.allSettled([allowlist.remove('ana@example.com'), allowlist.remove('bo@example.com')]);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await allowlist.hasEditor()).toBe(true);
  });
});
