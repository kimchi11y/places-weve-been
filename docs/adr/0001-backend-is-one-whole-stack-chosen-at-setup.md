---
status: accepted
---
# A backend is one whole stack, chosen once at setup

The site supports three backends: Cloudflare (D1, R2, Access), Firebase (Firestore, Storage, Auth) and self-hosted (SQLite file, photo folder, Tailscale). A site uses exactly one, never a mix, and the choice is made at build time by `npm run setup` and recorded in `backend.json`, so unused SDKs aren't bundled. A missing `backend.json` means Cloudflare, so existing sites update without action. Mixing services (e.g. D1 with Firebase Auth) was rejected: it multiplies the combinations to test and document for little gain on a family site. Switching backends later is a backup and restore, not a setting.

## Consequences

- Firebase runs on the existing Node build (documented path: the `Dockerfile` on Cloud Run), because Astro isn't a first-class App Hosting framework.
- Firebase needs the paid Blaze plan; Cloudflare doesn't. The README says so plainly.
- `backup.json` (version 1) stays the one backend-neutral format, so restoring a Cloudflare backup into Firebase is the migration path.
