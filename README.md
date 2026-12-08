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

## Curator studio

Tours are built in **Stops and links** as a chain: each stop has a numbered marker and a title, and its works branch off a line that runs down to the next stop. Only the next step is offered: one blank link field under each stop, and one dashed "next stop" under the last. A link is added when the curator presses Enter, pastes or leaves the field; it is looked up straight away (enrich), and focus moves to the next blank field. Pasting several links (separated by spaces or line breaks) into a stop adds them all to that stop; into the next-stop field it makes one stop per link. Removing a stop's last work removes the stop. Notes, labels, layout and order are edited in the **Stop details** panel.

## Designed share cards

Whoever shares or posts an exhibition can design its card (`dist/cardmaker.js`, in the share dialog under "Link preview card" and at the top of the thread dialog):
- Layouts: automatic, picture beside the title, full picture, grid of 2–4, quote (with an optional picture), title only.
- Pictures are picked from the exhibition's Bluesky media. Single pictures can fill the frame (cropped, keeping the top, centre or bottom in view) or be shown whole.
- A quote comes from the exhibition: the introduction, a stop note, the curator's commentary or an exhibited post. The sharer can select a passage to quote only that part.

The design travels in the link as `?c=<base64url JSON>` (spec in `worker/cards.js`). The page's share tags then point at `/og/e/<key>.png?c=…`, and the server draws the same card for anyone. A spec refers to the exhibition by position only (`[stop, work, image]`, quote source), and a quoted passage must be found in the source text. So a card can't show text or pictures that aren't in the exhibition, and blocked works are skipped. Designs are remembered per exhibition in localStorage. Stop links (`&s=`) keep the automatic card.

## Posting an exhibition as a Bluesky thread

Any signed-in user sees **Post as a Bluesky thread** on a published edition or built-in example (overview and walk views, and after publishing). The thread goes to the signed-in account and credits the exhibition's curator (an @-mention when the edition records their handle). `dist/thread.js` plans every post first and shows the whole thread for review; nothing is sent until the curator presses the button.

- Post 1 is the title, introduction, curator mention and edition link, with the card designed in the thread dialog (automatic by default) as the link-card image; the card's link carries the design.
- Then one reply per work, in exhibition order, each replying to the previous post (`reply.root` is post 1). The first work of a stop carries the `NN/NN · stop title` heading and stop note; curator titles and commentary follow, trimmed to 300 graphemes.
- Bluesky posts are **quoted** (`app.bsky.embed.record`), never re-uploaded. If the author has a postgate that turns off quoting, the post is linked instead.
- Web pages get a link card with their preview image from Bluesky's cardyb proxy, as Bluesky's composer does.
- Direct image links are posted as images with alt text and aspect ratio, re-encoded under 1 MB, with the source URL in the text. Hosts without CORS go through `/api/image` (same-origin, images only, nothing cached). A host that refuses gets a link card instead.
- Gone, withheld and blocked works are posted as text only, or left out; a stop with nothing shown keeps its heading.
- Progress is saved in localStorage, so a failed run continues without duplicates. Threads are capped at 150 posts.

OAuth: sign-in asks for everything at once (older sessions get one "Authorize" step); publishing and thread posting share one grant, `atproto repo:party.funferall.plinthy.exhibition?action=create repo:party.funferall.plinthy.exhibition?action=update repo:app.bsky.feed.post?action=create blob:image/*`. Every requested scope must be declared in `dist/oauth-client-metadata.json`, or Bluesky rejects the request with `invalid_scope`.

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

## Open Directory and owner moderation

Apply migration 0003 before deploying the directory Worker. Existing editions default to unlisted.
The owner’s public exhibition record carries the optional top-level boolean `directoryListed`.
Only literal true opts in. Changing this field uses an owner-authorized record update with a CID
precondition. The edition content, record key and share link stay stable. The OAuth client now
also declares `repo:party.funferall.plinthy.exhibition?action=update`. Older sign-ins may need
to authorize again to change directory visibility.

The owner can open `/admin.html` on the deployed site, enter the existing Worker ADMIN_TOKEN,
paste a published exhibition link, choose the entire exhibition or a numbered stop, and hide or
restore it. The form sends the token only to the same-origin moderation API and does not save it.
The CLI also accepts a stop link with `?e=…&s=2` for a stop-specific block. Use a link without a
stop parameter for an edition takedown. Cached clients and third-party previews can lag a change.
