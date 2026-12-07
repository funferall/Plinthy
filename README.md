# Plinthy

Guided exhibitions of posts and records from Bluesky and the wider ATProto network.
Live at **https://plinthy.funferall.party** (Cloudflare Worker `plinthy`).

## Layout

- `dist/` — the static site, served as free Workers static assets. No build step.
  - `atproto.js` reads identity from plc.directory / did:web and records from each owner's PDS.
  - `examples/*.json` — bundled example tours, stored as full `party.funferall.plinthy.exhibition` records.
  - `lexicons/party.funferall.plinthy.exhibition.json` — the record schema.
- `worker/` — the only server code:
  - `index.js` routes `/api/*`, `/og/*`, and the page shell (`/`), where it rewrites share tags for `?e=did~rkey` and `?x=example` links.
  - `indexer.js` — Plinthy's own backlink index in D1 (`plinthy-index`): which exhibitions show which records.
  - `og.js` — 1200×630 share cards (satori + resvg via `@cf-wasm/og`).
- `migrations/` — D1 schema.

## How the index stays current

Every path re-reads the record from its owner's PDS before indexing it.
1. `/api/notify` is called by the page right after a curator publishes.
2. A cron every 5 minutes replays Jetstream from the saved cursor (`*/5 * * * *`), which picks up creates, updates and deletes from any app.
3. A daily cron (`17 4 * * *`) lists repos holding the collections from the relay and reconciles each curator's repo.

`/api/status` shows the Jetstream cursor, the last reconcile, and the number of indexed editions.

Nothing from source posts is stored. If an author deletes a post, the exhibition shows "no longer available" and keeps only the curator's label and commentary.

## Moderation

What Plinthy shows is filtered in three ways:
- **Bluesky labels:** posts or accounts labelled porn, sexual, nudity, graphic-media, `!hide`, `!warn` or `!no-unauthenticated` are not displayed, and neither are quoted posts with those labels. Curators whose accounts Bluesky has taken down or hidden have their exhibitions hidden.
- **Only Bluesky-hosted media is shown inline.** Images and video from arbitrary web addresses, link-preview images from web pages, and exhibition covers outside `cdn.bsky.app` / `video.bsky.app` are shown as links instead.
- **The site blocklist** (D1 `blocks`, edited with `ADMIN_TOKEN`). Blocking takes effect within about a minute: it removes the item from pages, share tags, share cards and "Also exhibited in" links.

```sh
node scripts/moderate.mjs block <link> [reason…]   # a Plinthy ?e= link, a #/open/ draft link, a bsky.app post or profile, at://, DID or handle
node scripts/moderate.mjs unblock <link>
node scripts/moderate.mjs list
```

`ADMIN_TOKEN` lives in `.env` (gitignored), and in `.dev.vars` for `wrangler dev`. To rotate it, change both and run `wrangler secret put ADMIN_TOKEN`.

## Develop and deploy

```sh
npm install
npx wrangler d1 migrations apply plinthy-index --local
npx wrangler dev --test-scheduled      # curl "http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*"
npx wrangler deploy
```

Bluesky sign-in on localhost uses the loopback OAuth client. The production client metadata is `dist/oauth-client-metadata.json`.

The `plinthy.funferall.party/*` route in `wrangler.jsonc` is required. agent-harness owns `*.funferall.party/*`, and routes take precedence over custom domains.

Exhibitions published under the old names (`site.chatgpt.funferall.plinthy.exhibition`, `site.chatgpt.funferall.vitrine-simcluster.exhibition`) are still read and indexed.
