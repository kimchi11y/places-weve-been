// The Worker's bindings from wrangler.jsonc and its settings. (`wrangler types` can generate
// these, but its file also redefines fetch, Response, etc. for the whole project, which
// breaks browser code.)
declare module 'cloudflare:workers' {
  export const env: {
    DB: import('@cloudflare/workers-types').D1Database;
    PHOTOS: import('@cloudflare/workers-types').R2Bucket;
    /** "yourteam.cloudflareaccess.com" */
    ACCESS_TEAM_DOMAIN?: string;
    /** the Access application's audience tag */
    ACCESS_AUD?: string;
    /** emails allowed to use the editor, comma-separated */
    EDITORS?: string;
  };
}

/** The Firebase project and bucket from backend.json, filled in by astro.config.mjs (Firebase sites only). */
declare const __FIREBASE_SITE__: import('./server/backend').FirebaseSiteConfig;

/** The Firebase project's public web config from backend.json, for the login page (Firebase sites only). */
declare const __FIREBASE_WEB__: import('./server/backend').FirebaseWebConfig;

declare namespace App {
  /** Why the middleware turned a request away */
  interface Refusal {
    reason: 'setup' | 'sign-in' | 'editors';
    status: 403 | 503;
    message: string;
  }
  interface Locals {
    viewer: import('./server/auth/viewer').Viewer | null;
    refusal?: Refusal;
  }
}
