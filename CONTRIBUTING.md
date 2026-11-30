# Contributing

Thank you for helping. This site is for sharing trips privately with family and friends, so ideas that keep it private and simple fit best. Want something different, like a public site? Fork it and make it yours.

Found a way past the sign-in, or a photo that keeps its location? Please follow [`SECURITY.md`](SECURITY.md) instead of opening an issue.

## Making a change

1. Fork the repository and branch from **`develop`**. `main` is what people's sites update from, so it only gets finished work.
2. Set up: `npm install`, `npm run seed`, `npm run dev` (no Cloudflare or Google account needed).
   Which backend you work on is `backend.json` (none means Cloudflare). With a Firebase one, start `npm run emulators` in another terminal first. It needs **Java**. `npm run dev` and `npm run seed` then use the Auth, Firestore and Storage emulators under the `demo-places` project, whatever project `backend.json` names, so nothing real is touched. They fill in `FIRESTORE_EMULATOR_HOST`, `FIREBASE_STORAGE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` (127.0.0.1, ports 8080, 9199, 9099) unless you set them yourself. Under `npm run dev` you're always signed in as an editor, so the sign-in page and People screen only show on a built site.
3. Make the change, with a test that fails without it.
4. Check it: `npm run check`, `npm test` and `npm run build`. If you touched anything Firebase, also `npm run test:emulators` (needs Java; CI runs it as the `emulators` job). If you changed how it runs in Docker, also `docker build -t places-weve-been .` and `scripts/check-docker-image.sh places-weve-been` (Firebase: build with `--build-arg BACKEND_RECORD='{"backend":"firebase",…}'`, then `scripts/check-docker-image.sh <image> firebase`).
5. Open a pull request **into `develop`**. For anything big, open an issue first so nobody's time is wasted.

Commits say what kind of change they are: `fix:`, `feat:`, `perf:`, `refactor:`, `test:`, `docs:` or `ci:`, with a `!` (`feat!:`) if people have to do something when they update.

## Other people's trips

Everyone who runs this has trips and photos that only exist on their site, and updates change their database by themselves. So:

- **Only ever add tables and columns.** Dropping or renaming one can delete people's trips.
- **Never edit a migration that's been released.** After changing `src/schema/tables.ts`, run `npm run db:generate <name>` to add one.
- Backups made by older versions must still restore.
- Keep all three backends working: Cloudflare, Firebase and self-hosted (Docker). A change to what a trip or photo is has to work in D1, Firestore and the SQLite file, and in all three photo stores. Changes to the data are additive on Firestore too: new fields get a default, and old documents still load.
- Every Trip store and Photo store runs the same contract suites (`tests/contracts/`). To add a store, add it to the list in `tests/store-contracts.test.ts` and nothing else. Each new rule about how stores behave goes into the contract, not into one store's own tests.
- Don't mix services: a Firebase site never uses D1 or R2, and the other way round. See [`docs/adr/0001`](docs/adr/0001-backend-is-one-whole-stack-chosen-at-setup.md).
- If sign-in isn't set up, everything stays closed.

## Testing with the Firebase emulators

`npm test` skips the Firebase tests when the emulators aren't running. `npm run test:emulators` starts them (Auth, Firestore and Storage, under `demo-places`), runs the Firebase tests with `--no-file-parallelism` (the files share one Firestore and clear it, so they can't run side by side) and stops them. Things that have tripped people up:

- **Java** must be installed, or the emulators won't start.
- The Storage emulator can answer "Internal error" the first time after it starts. Run it again.
- Two emulator runs at once share `/tmp/firebase/storage/blobs` and clash. Give each its own `TMPDIR`, and use different ports.
- **Don't use port 10080:** Node's `fetch` refuses to connect to it.
- The emulators don't check Firestore indexes. A query that needs one passes here and fails on a real project, so add it to `firestore.indexes.json`.
- Nothing here can test the real Google sign-in, email links, a real Cloud Run deploy or `--remote`. See the [checklist](docs/firebase.md#checklist-for-the-real-thing).

Astro needs Node 22.23.4 or newer. CI uses 26.

## Releasing (for maintainers)

1. On `develop`, set the new version with `npm version <patch|minor|major> --no-git-tag-version` and commit it. Fixes are a patch, new features a minor, and anything people must act on a major (before 1.0, a minor).
2. Open a pull request from `develop` into `main`. Try it on a real site, starting from a backup made by the last release.
3. Merge it with a **merge commit**, so `develop` and `main` don't drift apart.
4. Create a GitHub release tagged `v<version>` on `main`. Say what changed, and put anything people must do first.
