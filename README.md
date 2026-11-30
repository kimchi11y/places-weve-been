# Places We've Been

A private travel scrapbook for your family: a paper globe of every trip, with journals, stories and vlogs. You host it yourself, on Cloudflare's free plan, on [Firebase](docs/firebase.md) (a paid plan: see [the billing note](#firebase-needs-a-paid-plan)) or on [your own server](docs/self-hosting.md), and only the people you let in can see it.

![The globe on the home page, with a sticker for each trip](docs/screenshots/home-desktop.png)

<p align="center">
  <img src="docs/screenshots/home-phone.png" alt="The globe on a phone" width="280">
  &nbsp;&nbsp;
  <img src="docs/screenshots/trip-phone.png" alt="A trip's journal on a phone" width="280">
</p>

<sub>Screenshots show the example trips from <code>npm run seed</code>.</sub>

```sh
npm install
npm run seed     # load the example trips
npm run dev      # http://localhost:4321
npm test
```

That is for Cloudflare (or before you've chosen a backend), and needs no account. On Firebase, `npm run seed` and `npm run dev` use the Firebase emulators instead: start `npm run emulators` first (it needs Java). See [Firebase](#firebase).

## How it works

A site uses one **backend**, chosen once when you set it up (`npm run setup`) and recorded in `backend.json`. Each page is made when someone visits:

| Backend | Trips | Photos | Who gets in | Runs as |
|---|---|---|---|---|
| **Cloudflare** | D1 (Cloudflare's SQLite database) | R2 (Cloudflare's file storage) | Cloudflare Access | A Cloudflare Worker |
| **Firebase** | Firestore | Firebase Storage | The site's own sign-in (Google, or an emailed link) and a list of people | A container on Google Cloud Run |
| **Self-hosted** | A SQLite file | A folder | Tailscale | [Docker on your own server](docs/self-hosting.md) |

Photos are resized, and their GPS location removed, in your browser before they're sent, and they only ever go out through the site, never straight from storage. Services are never mixed: a Firebase site doesn't use D1, for example.

Nothing personal lives in this repository. `npm run dev` simulates your backend on your computer (Cloudflare: in `.wrangler/`, which git ignores; Firebase: the emulators), so you don't need a Cloudflare or Google account to work on the site.

## The trip editor

Choose **Edit** on the home page, or open **/admin** on your site (http://localhost:4321/admin while `npm run dev` runs). From there you can:

- start a trip (it begins as a **draft**, hidden from the site until you tick *Show on the site*)
- add, reorder and remove stops, with their story, date and map position
- drag photos onto a stop, from a phone or a computer. Each is turned upright, resized and re-drawn in your browser before it's sent, which leaves its GPS location and other hidden details behind. iPhone and Android photos work, including HEIC in every browser
- star a stop's postcard photos (otherwise its first three are used) and pick the cover

Saved changes show on the site straight away. Only editors can open the editor; everyone else who can see the site just sees the trips. On Cloudflare and Docker, editors are the people listed in `EDITORS`. On Firebase they are set on the [People screen](#signing-in-and-the-people-screen).

## Example trips

`npm run seed` loads every folder in `seed/trips/` into your computer's test copy of the site (Cloudflare's simulation, or the Firebase emulators), replacing what it loaded last time. It finds last time's trips by title and start date, so a trip of your own with the same title and start date as an example would be replaced. To load them into a real Firebase project, see [Seeding](docs/firebase.md#seeding). The photos are public domain (see `seed/CREDITS.md`). A trip's page URL comes from its title and year: `Jeju Island` in 2025 → `/trips/jeju-island-2025`.

```
seed/trips/
  jeju-2025/
    index.md                ← the trip details + story
    photos/
      jeju-city/            ← one folder per stop, named after the stop
        IMG_4821.jpg        ← drop in as many photos as you like, any names
      seongsan-ilchulbong/
      seogwipo/
```

1. Copy an existing trip folder and rename it, e.g. `vietnam-2026`.
2. In its `photos/` folder, make one folder per stop and drag that stop's photos in. Normal phone photos are fine; `npm run seed` resizes and compresses them.
3. Edit `index.md`, then run `npm run seed` (from a checkout of this repository, after `npm install`):

```yaml
---
title: Vietnam                    # shown on the globe and the postcard
startDate: 2026-06-01
endDate: 2026-06-12
countries: [VN]                   # two-letter country codes: https://en.wikipedia.org/wiki/ISO_3166-1_alpha-2
summary: One or two sentences about the trip.
cover: ./photos/ha-long/IMG_0042.jpg  # big photo at the top of the trip page
vlog: https://youtu.be/xxxxxxxxxxx  # optional
stops:                            # in the order you travelled
  - name: Hanoi
    code: HAN                     # short code for the postcard stamp (max 4 letters)
    lat: 21.03                    # in Google Maps: right-click a place → click the numbers to copy them
    lng: 105.85                   #   (Google gives "lat, lng" — the first number is lat)
    date: 2026-06-01
    story: A few sentences for the postcard.
    photos: [./photos/hanoi/IMG_0001.jpg, ./photos/hanoi/IMG_0007.jpg]  # 2–3 favourites for the globe postcard
---

The long story goes here, below the dashes. Write as much as you like.
```

### Photos on the trip page

The postcard on the globe only shows the few photos listed under `photos:`. The trip page ("Open the journal") shows **every** photo in the stop's folder as a photo wall, plus a full-screen viewer that steps through the whole trip in order.

- **Folder names** are the stop name in lowercase, with spaces turned into dashes and accents removed: `Seongsan Ilchulbong` → `seongsan-ilchulbong`, `Reykjavík` → `reykjavik`. A folder that doesn't match any stop is skipped.
- **Order** comes from the date the camera saved in each photo, so photos from different phones mix correctly. If a stop spans several days, the page adds "Day 2 · Fri 19" labels. Photos without a date (screenshots, photos sent over WhatsApp) go at the end of the stop, sorted by filename.
- **iPhone HEIC photos** need to be JPEG. AirDrop to a Mac usually converts them, or set the iPhone to Settings → Camera → Formats → Most Compatible.

If something is missing or mistyped (a wrong country code, an end date before the start), `npm run seed` stops with a message saying what's wrong.

**Visiting the same country more than once** is fine: make a separate trip for each visit (e.g. `seoul-busan-2023` and `jeju-2025`). Each one gets its own route on the globe. When their labels would overlap, they merge into one label ("South Korea · 2 trips") that lets you choose.

## Deploying

`npm run setup` is a short wizard that asks which backend you want (Cloudflare, Firebase or self-hosted), records the choice in `backend.json` and writes the settings that backend needs. It never overwrites a file without asking, and keeps secrets out of anything committed. For Firebase it also prints the console steps to do by hand and, if the Firebase CLI is installed, offers to deploy the Firestore and Storage rules.

Run `npm run setup` first and choose one. The choice is made once: moving a site to another backend is a backup and a restore, not a setting (see [Moving from Cloudflare to Firebase](#moving-from-cloudflare-to-firebase)). With no `backend.json` the site is a Cloudflare one, so sites made before it existed keep working.

| | Cost | Good for |
|---|---|---|
| **[Cloudflare](#cloudflare)** | Free plan | Most families. Family sign in with a one-time code by email |
| **[Firebase](#firebase)** | [Paid Blaze plan](#firebase-needs-a-paid-plan) | Signing in with Google or an emailed link, and managing who's allowed from inside the site |
| **[Self-hosted](docs/self-hosting.md)** | Your own server | Very private, behind Tailscale |

## Cloudflare

This path runs on Cloudflare's free plan. You'll need a Cloudflare account and your own fork of this repository on GitHub.

### 1. Create the database and photo storage

First turn on R2 once for your account: in the Cloudflare dashboard, open **R2 Object Storage** and follow the prompts. Cloudflare may ask for a payment method even for the free tier (10 GB). Then:

```sh
npx wrangler login
npx wrangler d1 create places-weve-been
npx wrangler r2 bucket create places-weve-been-photos
```

`d1 create` prints a `database_id`. Add it to the `d1_databases` entry in `wrangler.jsonc`:

```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "places-weve-been", "database_id": "<the id it printed>", "migrations_dir": "migrations" }]
```

The bucket stays private: photos only ever go out through the site, which checks who's asking.

### 2. Put the site online

In the Cloudflare dashboard: **Workers & Pages → Create → Import a repository**, pick your repository, and set:

- Build command: `npm run build`
- Deploy command: `npm run deploy`

`npm run deploy` brings the database up to date (`migrations/`) and then publishes the site. From then on, every push to `main` deploys by itself.

Until you finish step 3 the site answers *"isn't set up for signing in yet"*. That's on purpose: nothing is shown until it knows who's looking.

### 3. Let only your family in (Cloudflare Access)

1. **Zero Trust** (left menu) → pick a team name → choose the **Free** plan (up to 50 people).
2. **Access → Applications → Add an application → Self-hosted.** Add your site's address (your own domain, or the `….workers.dev` one). Apply it to the whole site.
3. Add a policy: **Action: Allow**, **Include → Emails**, and list everyone who may see the site. (Use *Emails*, not *Emails ending in*: `@gmail.com` would let in every Gmail user.)
4. Login method: **One-time PIN**. Family get a code by email; no accounts or passwords.
5. Note two things: your **team domain** (Zero Trust → Settings, e.g. `yourfamily.cloudflareaccess.com`) and the application's **Application Audience (AUD) Tag** (on the application's overview).

Then tell the site, from this folder:

```sh
npx wrangler secret put ACCESS_TEAM_DOMAIN   # yourfamily.cloudflareaccess.com
npx wrangler secret put ACCESS_AUD           # the AUD tag
npx wrangler secret put EDITORS              # who may use /admin, e.g. you@example.com,partner@example.com
```

The site checks the signed token Access attaches to every visit, so someone who finds a way around Access (for example the `workers.dev` address, if you only protected your own domain) still gets nothing. To be tidy, you can also turn that address off: the Worker → **Settings → Domains & Routes**.

**Check it:** open the site in a private window. You should get Cloudflare's sign-in page, not the globe. Sign in, then open `/admin`.

**Adding someone later:** edit the Access policy's email list. To let them edit too, run `npx wrangler secret put EDITORS` again with the longer list.

### Other ways to keep it private

| | Cost | What family do | Notes |
|---|---|---|---|
| **Cloudflare Access** (above) | Free up to 50 people | Type their email, get a code | Recommended |
| **[Firebase sign-in](#firebase)** | Blaze plan (paid) | Use Google, or an emailed link | You manage the list of people inside the site |
| **[Docker and Tailscale](docs/self-hosting.md)** | Your server | Install an app | Very private, more setup for each person, and the backups are up to you |

Places We've Been is made for sharing privately with family and friends. Want a public site? Fork it and make it yours.

## Firebase

The Firebase backend keeps trips in Firestore and photos in Firebase Storage, signs people in itself, and runs the site on Google Cloud Run. The long version, with what each step does and the usual problems, is in [docs/firebase.md](docs/firebase.md).

### Firebase needs a paid plan

Firebase Storage and Cloud Run need the **Blaze** (pay as you go) plan, which asks for a card. Cloudflare's free plan doesn't. Blaze still has a free allowance each month and a family site is small, so the bill is often little or nothing, but nobody promises it will be zero. Set a budget alert in the Google Cloud console so a surprise reaches you by email. If you'd rather pay nothing and keep it simple, choose Cloudflare.

### Setting it up

1. **In the [Firebase console](https://console.firebase.google.com):**
   1. Create a project, and add a **web app** to it.
   2. Upgrade the project to the **Blaze** plan.
   3. **Build → Firestore Database → Create database**, in a region near you, in production mode.
   4. **Build → Storage → Get started**, in the same region.
   5. **Build → Authentication → Sign-in method:** turn on **Google**, and turn on **Email/Password** with **Email link (passwordless sign-in)** switched on.
2. **On your computer**, run `npm run setup` and choose **2) Firebase**. Paste the five values from the web app's config (Project settings → Your apps), and the email of the first editor (probably yours). It writes `backend.json` (public values, safe to commit), keeps the first editor in `.env` (git ignores it), and adds locked-down `firestore.rules` and `storage.rules`, `firebase.json` and `.firebaserc` if you don't have them. The Firebase part of this wizard has not been tried by hand yet, so if it stumbles, please say so.
3. **Deploy the rules and the index.** Nothing may reach your data from a browser, only the site itself. The wizard offers to deploy the rules, but the index the trip list needs is a separate step, so run:
   ```sh
   npx firebase login
   npx firebase deploy --only firestore:rules,firestore:indexes,storage --project <your project id>
   ```
4. **Put the site online** on Cloud Run. Install the [gcloud CLI](https://cloud.google.com/sdk/docs/install), run `gcloud auth login`, and from this folder:
   ```sh
   PROJECT=<your project id> FIRST_EDITOR=you@example.com scripts/deploy-cloud-run.sh
   ```
   It makes a service account for the site, lets it use only Firestore, the photo bucket and signing people in, and runs `gcloud run deploy --source .`. The site checks who's signed in itself, so Cloud Run is set to let everyone reach it. No key files are stored anywhere. Run the same command again to update the site. (`REGION` and `SERVICE` can be set too; the defaults are `europe-west1` and `places-weve-been`.)
5. **Allow the site's address.** Authentication → Settings → **Authorized domains**: add the host of the address Cloud Run printed (like `places-weve-been-abc123-ew.a.run.app`), or your own domain if you map one. Signing in fails without this.
6. **Sign in** at that address as the first editor, open **Edit**, then **People** to add everyone else.

**App Hosting isn't supported.** It's the other Firebase way to run a site, but this one isn't built for it (Astro isn't one of its built-in frameworks). Use Cloud Run.

The deploy script, real Google sign-in, email links and the `--remote` commands have **not** been run against a real Google account yet. After setting up, [try them yourself](docs/firebase.md#checklist-for-the-real-thing).

### Signing in and the People screen

Someone who isn't signed in lands on a sign-in page with **Continue with Google** and **Email me a link**. There's no sign-up: only emails on the list get in. A sign-in lasts 14 days. **Sign out** is in the bar on the home page (and in the editor's sidebar).

Editors manage the list under **/admin → People**: add an email (tick *Editor* to let them edit too), make someone an editor or a viewer, or remove them. No redeploy needed. A removed person is cut off within about a minute. The last editor can't be removed or made a viewer. `FIREBASE_FIRST_EDITOR` only puts the first editor on the list while it has no editor at all. The People screen doesn't show under `npm run dev`, where everyone is signed in as an editor.

Email links come with a catch. Firebase sends the email from the browser, before the site can look at the list, so someone who isn't invited can type an address and have a link sent to it. That link gets no one in: the list is checked when the link is opened, so an address that isn't on it never gets a session (Firebase may still note the address in its own Authentication users). The email is Firebase's standard one (editable under Authentication → Templates), and Firebase limits how many it will send. Opening the link on another device asks for the email address again. If you don't want that, leave **Email link** off in the console and have people use Google.

## Backups

Your trips and photos live only on your backend (Cloudflare or Firebase), not in this repository, so keep your own copy. (With Docker, see [its own backups](docs/self-hosting.md#backups).)

```sh
npm run backup                           # into ./backups (git ignores it)
npm run backup -- --to ~/Dropbox/atlas   # or somewhere safer: a synced folder or external drive
```

Run it after adding trips. It only reads from your live site and only downloads photos it doesn't have yet. On Cloudflare it needs `npx wrangler login`; on Firebase, your own Google login for the command line: `gcloud auth application-default login`. Each run adds a dated folder with `backup.json` (and on Cloudflare `database.sql`, plain SQL any SQLite tool can read); the `photos` folder next to them is shared. These are the resized photos the site uses, so keep your originals too.

On Firebase a backup holds trips and photos but **not the list of people**, so write down who's on the People screen. (`--local` backs up your computer's test copy instead of the live site.)

To look at a backup, restore it into the local simulation (on Firebase, the emulators: start `npm run emulators` first) and run `npm run dev`. This doesn't touch your live site:

```sh
npm run restore -- backups/2026-11-06-1430
```

If you ever need to put a backup back online, add `--remote`. It **replaces everything on your live site**, shows you what's there now and asks you to type `replace` first. Try the backup locally before you do. On Firebase, `--remote` also needs `gcloud auth application-default login`, and it isn't all-or-nothing: if it stops half way, run it again.

### Moving from Cloudflare to Firebase

Backups are the same format on every backend, so a Cloudflare backup restores into Firebase. Keep this order, because the commands follow whatever `backend.json` says:

1. While the site is still on Cloudflare, run `npm run backup` and keep the folder.
2. Do [Firebase setup](#setting-it-up) steps 1 to 3 (`npm run setup` switches `backend.json` to Firebase).
3. Look at the backup first: `npm run restore -- backups/<folder>` into the emulators, then `npm run dev`.
4. `npm run restore -- backups/<folder> --remote` puts it into your Firebase project. Type `replace` when asked.
5. Do steps 4 to 6 (Cloud Run, the authorized domain, People). Add the people who were in your Cloudflare Access policy.

Your Cloudflare site keeps running until you turn it off. This hasn't been tried on a real project yet.

## Updating

Your site keeps running the version you installed until you update it. To hear about new versions, choose **Watch → Custom → Releases** on this repository. Read the release's notes and make a backup first.

- **Cloudflare:** if your copy is a fork, press **Sync fork** on its GitHub page. If Cloudflare deploys from it (step 2 above), your site updates by itself. If it isn't a fork, add this repository as a second remote and merge its `main`.
- **Firebase:** sync the same way, then run `scripts/deploy-cloud-run.sh` again (and the `firebase deploy` from setup step 3 if a release says the rules or index changed).
- **Docker:** see [Update](docs/self-hosting.md#update).

`main` holds released work and `develop` what's coming next, so run your site from `main`. An update can change the database, and going back to older code doesn't undo that. The backup does.

## Project layout

| Path | What it is |
|---|---|
| `src/schema/tables.ts` | The database tables: the one place the shape of a trip is defined |
| `src/schema/trip.ts` | What the editor may save, and the messages it shows when something's wrong (Zod) |
| `src/server/stores/` | Where trips are kept: D1 on Cloudflare, Firestore on Firebase, or a SQLite file (Docker, tests) |
| `src/server/photos/` | Where photo files are kept: R2 on Cloudflare, Firebase Storage, or a folder (Docker, tests) |
| `src/server/auth/` | Who is looking at the site: Cloudflare Access, Tailscale, the Firebase sign-in with its list of people, or a local stand-in for `npm run dev` |
| `src/server/platform/` | Where the site runs and which services it uses: Cloudflare, Firebase (on Node), or Node for Docker |
| `src/server/backend.ts` | Reads `backend.json`: which backend this site uses |
| `src/server/runtime.ts` | Which stores and sign-in this deployment uses |
| `src/middleware.ts` | Who may see the site and who may edit, checked on every request |
| `src/pages/` | The globe and journals (`index.astro`), the trip pages, the sign-in page (`login.astro`) and the photo files (`photos/`) |
| `src/components/` | Home page (`GlobeExplorer.tsx`, `TripSheet.tsx`, `Journals.tsx`, `SearchPalette.tsx`), the trip page's parts (`journal/`) and the stickers (`StickerSprite.astro`) |
| `src/lib/globe/engine.ts` | The globe itself (d3-geo, SVG) |
| `src/lib/journal/` | The trip page's photo walls, route map, viewer and scroll progress |
| `src/lib/ink.ts` | The colour each trip writes in |
| `src/admin/` | The trip editor at `/admin` (`People.tsx` is the Firebase People screen); `prepare-photo.ts` resizes photos in the browser |
| `src/pages/admin/api/` | What the editor saves through (trips, photos, people) |
| `src/styles/` | Colours, fonts and shared pieces (`tokens.css`), the home page (`home.css`), the trip page (`journal.css`) |
| `migrations/` | Database changes. After changing `tables.ts`, run `npm run db:generate <name>` |
| `scripts/` | `npm run setup` (`setup/`), `npm run seed`, `npm run backup`, `npm run restore`, `deploy-cloud-run.sh`, and what Docker's backups run (`self-hosted/`) |
| `backend.json`, `firebase.json`, `firestore.rules`, `storage.rules`, `firestore.indexes.json` | Which backend this site uses and, for Firebase, its public web config, emulator ports, locked-down rules and index |
| `Dockerfile`, `compose.yaml`, `docker/` | [Self-hosting](docs/self-hosting.md), and the image Cloud Run builds for Firebase |
| `seed/trips/` | The example trips, loaded by `npm run seed` |
| `tests/` | `npm test` (`npm run test:emulators` for the Firebase ones) |

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Pull requests go into `develop`.

## Licence

MIT: see [`LICENSE`](LICENSE). The example photos are public domain ([`seed/CREDITS.md`](seed/CREDITS.md)). Found a way past the sign-in, or a photo that keeps its location? Please see [`SECURITY.md`](SECURITY.md) rather than opening an issue.
