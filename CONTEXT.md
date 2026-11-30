# Places We've Been

A private travel scrapbook for a family: a globe of trips, each with a journal, photos and stories, visible only to people let in. You host it yourself.

## Language

**Trip**:
One journey, with dates, countries, a summary, a story and an ordered list of stops. Visible on the site only once it is no longer a draft.
_Avoid_: Journey, holiday

**Stop**:
A place visited during a trip, with a position on the globe, a date, a story and photos.
_Avoid_: Location, waypoint

**Draft**:
A trip kept off the site, and its photos kept unserved, until it is marked to show.
_Avoid_: Unpublished, hidden

**Postcard photo**:
One of up to three starred photos of a stop shown on the globe. The rest appear only on the trip page.

**Viewer**:
Someone the site has recognised as signed in.
_Avoid_: User, visitor (a visitor who isn't recognised is turned away)

**Editor**:
A viewer allowed to use the trip editor at `/admin`.
_Avoid_: Admin, owner

**Backend**:
The set of services that holds trips, holds photo files and recognises viewers, chosen once when the site is set up. One of Cloudflare (D1, R2, Access), Firebase (Firestore, Storage, Auth) or self-hosted (SQLite file, photo folder, Tailscale). A site uses exactly one; services are never mixed across backends.
_Avoid_: Provider, stack

**Platform**:
Where the site's code runs (a Cloudflare Worker, or a Node server). Separate from the backend: Firebase is a backend, and its site runs on a Node server.
_Avoid_: Host, target

**Trip store**:
The part of a backend that keeps trips, stops and photo records.

**Photo store**:
The part of a backend that keeps the resized photo files. Photos are only ever served through the site, never straight from the store.

**Allowlist**:
The emails permitted to sign in to a Firebase-backed site. Signing up is closed; being listed is the only way in.
