// @ts-check
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, passthroughImageService } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import node from '@astrojs/node';
import react from '@astrojs/react';
import { firebaseSiteConfig, firebaseWebConfig, selectBackend } from './src/server/backend.ts';

// backend.json says which backend the site uses; without it the site is Cloudflare's.
// `npm run build:node` still makes the site for your own server (self-hosted) when nothing else is recorded.
const recordFile = fileURLToPath(new URL('./backend.json', import.meta.url));
const record = existsSync(recordFile) ? readFileSync(recordFile, 'utf8') : undefined;
const { backend, platform } = selectBackend(record, process.env.TARGET);
const selfHosted = platform === 'node';
// Only the chosen backend's module is bundled; it brings in just its own stores and sign-in.
const backendModule = { cloudflare: 'cloudflare', 'self-hosted': 'node', firebase: 'firebase' }[backend];

export default defineConfig({
  // Pages are made on each visit, from the trips in the database and the photos in the photo store.
  output: 'server',
  // Photos are resized once, when they're added, so nothing is resized on the fly.
  adapter: selfHosted ? node({ mode: 'standalone', bodySizeLimit: 100 * 1024 * 1024 }) : cloudflare({ imageService: 'passthrough' }),
  image: { service: passthroughImageService() },
  outDir: selfHosted ? './dist-node' : './dist',
  // Behind a proxy the server can't see the address people use, so Astro's check would refuse
  // every upload. The editor's own header (src/middleware.ts) already stops other websites.
  security: { checkOrigin: !selfHosted },
  // Nothing is kept per visitor, so no KV namespace for sessions is needed.
  session: false,
  integrations: [react()],
  devToolbar: { enabled: false },
  vite: {
    resolve: { alias: { '#platform': fileURLToPath(new URL(`./src/server/platform/${backendModule}.ts`, import.meta.url)) } },
    // The Firebase project and bucket, for platform/firebase.ts (null for other backends)
    define: {
      __FIREBASE_SITE__: JSON.stringify(firebaseSiteConfig(record)),
      // and the public web config its login page signs in with
      __FIREBASE_WEB__: JSON.stringify(firebaseWebConfig(record)),
    },
  },
});
