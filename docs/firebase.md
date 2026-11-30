# Running on Firebase

The short version is in the [README](../README.md#firebase). This page has the detail: what each step does, how signing in and the People screen work, running it on your own computer, and a checklist for trying the parts that need a real Google account.

Firebase is one of three [backends](../CONTEXT.md). A Firebase site keeps trips in **Firestore**, photos in **Firebase Storage**, and signs people in with **Firebase Authentication**. It runs as a container on **Google Cloud Run**. It never uses D1, R2 or Cloudflare Access.

## Before you start

- **Billing.** The Blaze (pay as you go) plan is required, and it needs a card. Storage and Cloud Run won't work without it. Cloudflare's free plan has no such requirement. There is a free monthly allowance, and a family site is small, but the bill isn't guaranteed to be zero. Cloud Build and Artifact Registry, which build and keep the site's image, may also add small charges. Set a budget alert in the Google Cloud console.
- **Node** 22.23.4 or newer (Astro's minimum; the project's CI uses 26).
- **The Firebase CLI**, for deploying the rules. The project already includes it: use `npx firebase …`.
- **The gcloud CLI**, for Cloud Run: <https://cloud.google.com/sdk/docs/install>.
- **Java**, only for the emulators (`npm run emulators`, `npm run test:emulators`).

**App Hosting isn't supported.** Firebase App Hosting is built around a short list of web frameworks, and Astro isn't on it. Use Cloud Run, as below.

## Setting it up, step by step

### 1. The Firebase console

Do this in <https://console.firebase.google.com> before anything else:

1. Create a project, and add a **web app** to it (the `</>` icon). Keep the config it shows: `npm run setup` asks for it.
2. Upgrade the project to the **Blaze** plan.
3. **Build → Firestore Database → Create database.** Pick a region near you and start in production mode.
4. **Build → Storage → Get started**, in the same region.
5. **Build → Authentication → Sign-in method:** enable **Google**, and enable **Email/Password** with **Email link (passwordless sign-in)** switched on. (Only turn on Google if you don't want email links.)
6. **Authentication → Settings → Authorized domains:** add the site's address once you have it (step 4 below). To try the real sign-in from your own computer too, add `localhost`. Newer Firebase projects don't list it by default.

### 2. `npm run setup`

Choose **2) Firebase**. It asks for the five values in the web app's config (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `appId`) and the email of the first editor. It writes:

| File | What it holds |
|---|---|
| `backend.json` | `{"backend": "firebase", "firebase": {…the five values…}}`. These values are public (every visitor's browser gets them), so this file is meant to be committed. Cloud Run builds from it |
| `.env` | `FIREBASE_FIRST_EDITOR=<email>`. Git ignores this file |
| `firestore.rules`, `storage.rules` | Deny everything. The site's server doesn't go through rules, and nothing else should reach your data |
| `firebase.json`, `.firebaserc` | Tell the Firebase CLI about the rules, the index file and the project. Written only if you don't have them already (an existing `firebase.json` is added to, not replaced) |

It never overwrites a file without asking. If the Firebase CLI is installed, it also offers to deploy the rules, the index and Storage (the default answer is no).

This wizard has been checked in tests, but nobody has run its Firebase questions by hand in a terminal yet. If it stumbles, please [open an issue](https://github.com/razmans/places-weve-been/issues).

### 3. Deploy the rules and the index

```sh
npx firebase login
npx firebase deploy --only firestore:rules,firestore:indexes,storage --project <your project id>
```

The wizard's own offer runs the same command. The trip list needs the Firestore index in `firestore.indexes.json` (`draft` ascending, `startDate` descending), which the emulator doesn't ask for but a real project does. Without it, listing the trips fails on a real project.

### 4. Put the site on Cloud Run

```sh
gcloud auth login
PROJECT=<your project id> FIRST_EDITOR=you@example.com scripts/deploy-cloud-run.sh
```

Optional: `REGION` (default `europe-west1`) and `SERVICE` (default `places-weve-been`). The script, from `backend.json` in this folder:

1. Turns on Cloud Run, Cloud Build and Artifact Registry.
2. Creates a service account for the site (`<service>-run@<project>.iam.gserviceaccount.com`) if it doesn't exist.
3. Gives that account only: `roles/datastore.user` (Firestore, on the project), `roles/firebaseauth.admin` (on the project; making a session cookie needs it) and `roles/storage.objectAdmin` (on the photo bucket only).
4. Runs `gcloud run deploy --source .`, which builds the `Dockerfile` in the cloud, with `--allow-unauthenticated`, and sets `HOST=0.0.0.0` and `FIREBASE_FIRST_EDITOR` with `--update-env-vars`, so any other environment variables you have added to the service are kept on a re-deploy.

Some things that follow from that:

- **No keys.** There's no service account key or `.env` in the image. The site uses the credentials Cloud Run gives its service account.
- **Cloud Run isn't the lock, the site is.** Cloud Run is told to let everyone reach the address, and the site itself sends anyone who isn't signed in to `/login` (and refuses photos and the editor's API to them).
- **`FIREBASE_FIRST_EDITOR` is a Cloud Run setting here**, not read from your `.env`. It's only used while no one on the list is an editor. Run the script again with the same `FIRST_EDITOR` to update; the list in Firestore decides after that.
- **Which backend it builds** comes from `backend.json` in the folder you deploy. For CI or a plain `docker build`, pass it instead: `docker build --build-arg BACKEND_RECORD='{"backend":"firebase","firebase":{…}}' -t places-weve-been .`
- **To check an image** the way Cloud Run starts it (no network, not root, nobody signed in): `scripts/check-docker-image.sh <image> firebase`. CI does this on every push.

### 5. Authorize the address and sign in

Add the Cloud Run address's host (for example `places-weve-been-abc123-ew.a.run.app`, without `https://`) to **Authorized domains**. If you map your own domain, add that too. Then open the site. Cookies are only marked `Secure` over `https`, which Cloud Run is.

### Updating

Pull in the new version, run the script again, and (if the release notes say the rules or index changed) the `firebase deploy` from step 3.

## Signing in

An address that isn't signed in is sent to `/login`, which has two ways in:

- **Continue with Google** opens Google's window. Use the Google account that was invited.
- **Email me a link** emails a link to the address typed in. Open it on the same device to come straight in.

Either way the browser ends up with Firebase's proof, hands it to the site, and the site checks the **Allowlist** (below). If the email is listed, the site gives the browser its own session cookie: `__session`, lasting 14 days (the longest Firebase allows), `HttpOnly`, `SameSite=Lax`, and `Secure` over `https`. Firebase's own sign-in in the browser is dropped right after, so the site's cookie is all that counts.

Sign-up is closed. Someone who signs in correctly but isn't on the Allowlist is told so and gets no cookie.

**Sign out** is in the bar on the home page (next to Edit) and at the bottom of the editor's sidebar. It ends the session (`/api/logout`) and goes to the sign-in page. It only shows on a site with its own sign-in, so not under `npm run dev`, where everyone is signed in as an editor.

### Email-link caveats

- Firebase sends these emails from the browser, before the site can check the Allowlist. So **someone who isn't invited can type an address, and a link is emailed to it.** The list is checked when the link is opened: an address that isn't on it never gets a session. Firebase may still record that address as a user in Authentication. If this bothers you, leave Email link switched off and use Google only.
- Firebase limits how many emails it sends. If it says "too many", people wait a bit.
- The sender, wording and layout are Firebase's defaults. You can change them under Authentication → Templates.
- The link comes back to `<your site>/login` over `https`. Opening it in the browser that asked for it signs in at once. On another device, or after clearing site data, it asks for the email again.
- A link works once, and it expires. After that, the page says so and offers a new one.

## The People screen

On a Firebase site, open **Edit** (or `/admin`), then **People** on the left. It lists everyone on the Allowlist, each marked **Editor** or **Viewer**.

- **Add** an email, with *Editor* ticked if they may also edit.
- **Make editor** / **Make viewer** changes what they may do.
- **Remove** takes them off the list.

No redeploy is needed. A change shows at once on the Cloud Run instance that handled it, and within about a minute on any other (each instance remembers a person for 60 seconds). A removed person's session stops working in that time.

The last editor can't be removed or made a viewer, so someone can always add people again.

The People screen exists only on Firebase. Cloudflare and Docker sites keep using `EDITORS`, and a Firebase site ignores `EDITORS`. Under `npm run dev` it isn't shown, because everyone is signed in as an editor.

### The Allowlist

It's a Firestore collection called `allowlist`. Each document is named after the person's email in lowercase and holds `{ email, editor }`. The rules deny browsers any access to it. The first start of a site with `FIREBASE_FIRST_EDITOR` set adds that email as an editor, but only if the list has no editor yet.

**The Allowlist isn't in backups.** `npm run backup` saves trips and photos only. Keep your own note of who is on the list.

## Where things are kept

- **Firestore:** `trips/{id}` (a trip with its stops inside it), `photos/{id}` (a photo's record, which trip and stop it belongs to, and whether it's a postcard photo), and `allowlist/{email}`.
- **Storage:** the resized files, `photos/<id>/<size>`. A photo's file is never changed once stored.
- **Photos only go through the site.** The site's photo route refuses photos of draft trips to everyone except editors, and the Storage and Firestore rules refuse direct access. The browser still strips the GPS location out of every photo before it's sent.

## On your own computer

`npm run dev` with a Firebase `backend.json` uses the **emulators**, never your real project:

1. Install Java, then in one terminal: `npm run emulators` (Auth on 9099, Firestore on 8080, Storage on 9199, all on 127.0.0.1; project `demo-places`).
2. In another: `npm run seed` (loads the example trips), then `npm run dev`.

Under `npm run dev` everyone is signed in as an editor (`you@localhost`), so there's no sign-in page (`/login` just sends you on to the site) and no People screen. That means the real sign-in can't be tried this way; use the [checklist](#checklist-for-the-real-thing) on a deployed site. The sign-in page's own code, the sign-in routes and the People screen are tested against the Auth emulator by `npm run test:emulators`.

`npm run dev` fills in the emulator addresses (`FIRESTORE_EMULATOR_HOST`, `FIREBASE_STORAGE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST`) unless you set them yourself.

### Seeding

| Command | Where it goes |
|---|---|
| `npm run seed` | The emulators. Start `npm run emulators` first. |
| `npm run seed -- --remote` | Your **real** project, from `backend.json`. Asks you to type `seed`. Uses your own Google login: `gcloud auth application-default login` |

`--remote` needs someone at the keyboard, and refuses to run if any `*_EMULATOR_HOST` variable is set (it would quietly use the emulator instead). Both replace earlier examples, found by title and start date, and leave your other trips alone. A trip of yours with the same title and start date as an example would be replaced too. On `--remote` the examples go live for everyone who can sign in (they're drafts only if their `index.md` says `draft: true`). Seeding needs the dev packages, so run it from a checkout, not from the Docker image.

## Backups and moving

```sh
npm run backup                     # the live Firebase project, into ./backups
npm run backup -- --local          # the emulators instead
npm run restore -- backups/<dated folder>            # into the emulators
npm run restore -- backups/<dated folder> --remote   # REPLACES your live site, after you type "replace"
```

- Live backups and `--remote` need your own Google login for command-line tools: `gcloud auth application-default login`, and a `backend.json` with `projectId` and `storageBucket`.
- `backup.json` is the same format on every backend, and old backups still restore. A Cloudflare backup restores into Firebase and the other way round. There's no `database.sql` from a Firebase backup (that is Cloudflare's).
- A restore to Firebase isn't all-or-nothing: if it's interrupted, run it again.
- Run these from a checkout. They need the project's dev packages, so the Docker image can't.
- A **self-hosted** site still uses `docker/backup.sh` and `docker/restore.sh`.

**Moving from Cloudflare to Firebase:** back up while `backend.json` still says Cloudflare (or doesn't exist), then set up Firebase (steps 1 to 3 above), then `npm run restore -- backups/<folder> --remote`, then steps 4 and 5. Add the people on the People screen.

## When something's wrong

| What you see | What to try |
|---|---|
| Signing in says the domain isn't authorized | Add the site's host to Authentication → Settings → Authorized domains |
| "That email isn't on the list" | Add it on the People screen (or, on a new site, check `FIREBASE_FIRST_EDITOR` on the Cloud Run service) |
| The home page fails with an index error | Deploy the index: step 3 above |
| Photos don't show | Check the service account has `roles/storage.objectAdmin` on the bucket, and that `storageBucket` in `backend.json` is right |
| The first Storage emulator call fails with "Internal error" | The emulator can do this on its first run after starting: try again |
| `npm run emulators` says a port is in use | Another Firebase emulator is running. Stop it, or set `TMPDIR` to a folder of its own if you run two at once (they share `/tmp/firebase/storage`). Port 10080 is blocked by Node's `fetch`, so don't use it |

## Checklist for the real thing

Automated tests cover the Firebase stores, sign-in, the People API and the Docker image against the **emulators**, but never a real Google project. These have not been run for real. Please go through them after setting up, and say what happens.

**Setup**

- [ ] `npm run setup`, choosing Firebase, in a terminal: the questions, the files it writes, and the console checklist it prints
- [ ] `npm run setup`, choosing Cloudflare: same
- [ ] `npx firebase deploy --only firestore:rules,firestore:indexes,storage --project <id>` succeeds, and the home page loads without an index error

**Cloud Run**

- [ ] `scripts/deploy-cloud-run.sh` finishes and prints an address
- [ ] The service account has the three roles in step 4, and no more
- [ ] Opening the address signed out shows the sign-in page, not trips or photos; `/photos/...` and `/admin/api/trips` are refused
- [ ] After a redeploy, people stay signed in

**Signing in**

- [ ] Continue with Google, with an invited account: you reach the globe
- [ ] Continue with Google, with an account that isn't invited: the page says it isn't on the list, and there's no session
- [ ] Email me a link, with an invited address: the email arrives, and its link, opened on the same device, signs you in
- [ ] Open a link on a different device: it asks for your email, and a wrong email is refused
- [ ] Email me a link with an address that isn't invited: the link arrives (see the caveats) but opening it gets no session
- [ ] An opened or expired link says so and offers a new one
- [ ] The cookie `__session` is `HttpOnly`, `Secure` and lasts about 14 days
- [ ] Opening a trip link while signed out, you land on that trip after signing in

**People**

- [ ] Add an email, and that person can sign in
- [ ] Make them an editor, and they see Edit; make them a viewer, and they don't
- [ ] Remove them, and within about a minute their next page is the sign-in page
- [ ] The last editor can't be removed or made a viewer

**Using it**

- [ ] The globe, a trip's journal and the photo viewer, in a browser
- [ ] Adding photos to a trip from a phone; the photos on the site have no GPS location
- [ ] A draft trip's photos give "Not found" to a viewer who isn't an editor

**Backups and seeding**

- [ ] `npm run backup` from the real project, with `gcloud auth application-default login`
- [ ] `npm run restore -- <folder> --remote` into a real project, typing `replace`
- [ ] Moving a real Cloudflare backup to Firebase (see above)
- [ ] `npm run seed -- --remote`, typing `seed`

**In CI**

- [ ] The `emulators` job passes on the pull request
