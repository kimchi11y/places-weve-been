# Security

This site holds families' private photos, so a way for a stranger to see them, or to edit trips without being allowed to (listed in `EDITORS`, or marked an editor on a Firebase site's People screen), is the most serious kind of bug it can have. So is a photo that keeps its GPS location.

## Reporting a problem

Please don't open a public issue. Use **Report a vulnerability** on this repository's **Security** tab instead, which only the maintainer can see. Include what you did and what you could see or change.

You'll get a reply within a week. Once it's fixed, the fix and a short note go out together, with credit to you if you'd like it.

## What counts

- Seeing a trip or photo without passing Cloudflare Access, Tailscale or the Firebase sign-in (whichever a deployment uses), or passing as someone else, including getting a session when your email isn't on a Firebase site's Allowlist
- Using `/admin` or its API (including the People screen's) without being an editor: listed in `EDITORS`, or marked an editor on a Firebase site
- A photo reaching storage or the site with its location or other camera details still in it
- Anything that lets one person's site read another's data

Problems in Cloudflare itself go to [Cloudflare](https://www.cloudflare.com/disclosure/), in Tailscale itself to [Tailscale](https://tailscale.com/security), and in Firebase or Google Cloud themselves to [Google](https://about.google/appsecurity/).

An email link being sent to an address that isn't invited is known and expected: Firebase sends it before the site can check the list. It isn't a way in, because the list is checked when the link is opened.
