import { describe, expect, it } from 'vitest';
import { selectBackend } from '../src/server/backend';

const record = (backend: string) => JSON.stringify({ backend });

describe('choosing the backend for a build', () => {
  it('is Cloudflare when there is no record', () => {
    expect(selectBackend(undefined)).toEqual({ backend: 'cloudflare', platform: 'cloudflare' });
  });

  it('follows the committed record', () => {
    expect(selectBackend(record('cloudflare'))).toEqual({ backend: 'cloudflare', platform: 'cloudflare' });
    expect(selectBackend(record('self-hosted'))).toEqual({ backend: 'self-hosted', platform: 'node' });
    expect(selectBackend(record('firebase'))).toEqual({ backend: 'firebase', platform: 'node' });
  });

  it('keeps TARGET=node meaning self-hosted when nothing else is recorded', () => {
    expect(selectBackend(undefined, 'node')).toEqual({ backend: 'self-hosted', platform: 'node' });
    expect(selectBackend(record('cloudflare'), 'node')).toEqual({ backend: 'self-hosted', platform: 'node' });
    expect(selectBackend(record('firebase'), 'node')).toEqual({ backend: 'firebase', platform: 'node' });
  });

  it('refuses a record it cannot understand rather than guessing', () => {
    for (const bad of ['', 'not json', '{}', record('aws'), record('constructor'), '[]', 'null']) {
      expect(() => selectBackend(bad)).toThrow(/backend\.json/);
    }
  });
});
