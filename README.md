# Plinthy

Guided exhibitions of posts and records from Bluesky and the wider ATProto network.
Live at **https://plinthy.funferall.party**, a static site served as Cloudflare Workers static assets (Worker `plinthy`, assets only).

Plinthy has no server code and no database. Every page is a static file. Exhibitions live only in their curators' repositories, and the browser reads them from each curator's PDS.

## Layout

- `dist/`: the whole site. There's no build step.
  - `atproto.js` reads identity from plc.directory / did:web and records from each owner's PDS.
  - `editions.js` reads and caches published editions, by `did~rkey`.
  - `discovery.js` handles "Also exhibited in", the Gallery and My exhibits (see below).
  - `card.js` draws 1200×630 exhibition cards in the browser (satori, then a canvas). `cardmaker.js` is the card designer.
  - `vendor/satori.mjs` is satori bundled for the browser (`npm run vendor:satori` rebuilds it and `vendor/satori-NOTICES.txt`).
  - `examples/*.json` are bundled example tours, stored as full `party.funferall.plinthy.exhibition` records.
  - `lexicons/party.funferall.plinthy.exhibition.json` is the record schema.
  - `og/site.png` is the site's share image, and `directory.html` is the page the directory link points to.

Nothing from source posts is stored. If an author deletes a post, the exhibition shows "no longer available" and keeps only the curator's label and commentary.

## Discovery without a server

- **Shared edition links** (`?e=did~rkey`) resolve the curator's DID and read the record from their PDS. They don't depend on any index.
- **Also exhibited in:** Plinthy asks [Constellation](https://constellation.microcosm.blue) (microcosm.blue's public backlink index) which exhibition records link to the work through `.sourceRefs[]`. It then reads each one from its owner's PDS, confirms the work is still in it, and links to the stop that holds it.
- **Gallery** (formerly the Open Directory): an edition is listed when its record's `directory` field is `https://plinthy.funferall.party/directory`. The link is the consent: Constellation indexes it, and any app can write the same field. Plinthy asks Constellation for records linking there through `.directory`. It reads each record from its PDS and shows it only if it still carries the link, because a backlink index can lag behind an opt-out, an edit or a deletion.
- **Fallback:** if Constellation fails, Plinthy lists the repos that hold exhibition records from the relay (`com.atproto.sync.listReposByCollection` on `relay1.us-east.bsky.network`). It then reads them with `listRecords` from each PDS in the browser, for at most 300 repos, cached for five minutes.
- **My exhibits** (`#/mine`) lists the signed-in curator's editions from their own repo, in all three collections. From there they can list an edition in the Gallery, take it out, or delete it. Deleting uses `deleteRecord` with the CID the curator saw as `swapRecord`. It also clears bookmarks and drafts' "latest published edition" links that point to the deleted edition.

Exhibitions published under the old names (`site.chatgpt.funferall.plinthy.exhibition`, `site.chatgpt.funferall.vitrine-simcluster.exhibition`) are still read, found and deletable. Only `party.funferall.plinthy.exhibition` editions can be listed.

## Curator studio

Tours are built in **Stops and links** as a chain: each stop has a numbered marker and a title, and its works branch off a line that runs down to the next stop. Only the next step is offered: one blank link field under each stop, and one dashed "next stop" under the last. A link is added when the curator presses Enter, pastes or leaves the field; it is looked up straight away (enrich), and focus moves to the next blank field. Pasting several links (separated by spaces or line breaks) into a stop adds them all to that stop; into the next-stop field it makes one stop per link. Removing a stop's last work removes the stop. Notes, labels, layout and order are edited in the **Stop details** panel.

**From a Bluesky thread** (`dist/selfthread.js`) starts a tour from a thread's first post. It reads the thread from the public AppView (`getPostThread`, continuing where the depth limit cuts a branch off) and keeps the opening post plus its author's own replies whose whole reply chain is that author's. Posts are ordered as the thread reads: depth first, earlier replies first, so a normal self-thread is in posting order. Each post starts as its own stop; "Posts per stop" takes sizes like `3, 2, 1` (the last size repeats), and the list lets the curator split or join stops between any two posts. The tour is created as a new draft (reusing an empty one), with stop titles from each stop's first post. Up to 300 posts are read.

Tours in Curator studio are marked **Draft**, **Published**, or **Published · unpublished changes** (compared with the content saved when it was last published, `publishedFingerprint`).

## Exhibition cards

Whoever shares or posts an exhibition can design its card (`dist/cardmaker.js`). It appears in the share dialog under "Card image", with a download button, and at the top of the thread dialog.
- Layouts: automatic, picture beside the title, full picture, grid of 2–4, quote (with an optional picture), title only.
- Pictures are picked from the exhibition's Bluesky media. Single pictures can fill the frame (cropped, keeping the top, centre or bottom in view) or be shown whole.
- A quote comes from the exhibition: the introduction, a stop note, the curator's commentary or an exhibited post. The sharer can select a passage to quote only that part.

Cards are drawn in the browser. Bluesky's image CDN doesn't allow cross-origin reads, so `card.js` reads each picture's blob from the author's PDS (`com.atproto.sync.getBlob`, which does) and video posters from `video.bsky.app`. Designs are remembered per exhibition in localStorage.

Links pasted into other apps show the standard Plinthy card (`og/site.png`): a static site can't give each exhibition its own share tags. To share an exhibition with its own card, post it as a Bluesky thread from Plinthy, or download the card and attach it.

## Posting an exhibition as a Bluesky thread

Choose individual rows, **Next 5** (the first five unsent rows after any opening card), or **Select all remaining**. The optional opening card goes out once with the first batch. Uncheck **Include opening post** to start with the first selected work instead. This choice is saved when you post. Originals and responses have independent checkboxes. Each batch follows preview order. Skipped rows can be appended later, after the selected self-reply chain. Nothing is scheduled.

To continue, open the same edition with the same account in the same browser and choose **Post as a Bluesky thread** again. Plinthy reads your public post records back to its last confirmed post (up to 5,000 records in reverse key order). It follows only uninterrupted self-replies matching the exact parent and root. Choose a tip if there are several. The selected tip is checked again before sending. Manual replies never count against exhibition progress. Clearing site data or switching devices loses the saved thread references. Check Bluesky before retrying if a network error left the outcome uncertain.


Any signed-in user sees **Post as a Bluesky thread** on a published edition or built-in example (overview and walk views, and after publishing). The thread goes to the signed-in account and the optional opening post credits the exhibition's curator (an @-mention when the edition records their handle). `dist/thread.js` plans every post first and shows the whole thread for review; nothing is sent until the curator presses the button.

- The optional opening post contains the title, introduction, curator mention and edition link. Its link card carries the card designed in the thread dialog (automatic by default), drawn in the browser and uploaded as the card's image.
- Then a reply per work, in exhibition order, each replying to the previous post (`reply.root` is post 1). Curator notes, work labels and commentary are retained within 300 graphemes. Stop headings, counts and automatic numbering stay off the thread and its opening card.
- The preview expands one level of visible Bluesky quotes by default. The original and response can each be shared as a bare quote. The previous work counts if it already supplies the original. Uncheck individual originals before posting to shorten the thread. Expanded posts count toward the 150-post limit. Resume uses the saved choices (no expansion for legacy runs). Run `node --test test/thread.test.js` to test without posting.
- Bluesky posts are **quoted** (`app.bsky.embed.record`), never re-uploaded. If the author has a postgate that turns off quoting, the post is linked instead.
- Web pages get a link card with their preview image from Bluesky's cardyb proxy, as Bluesky's composer does.
- Direct image links are posted as images with alt text and aspect ratio, re-encoded under 1 MB, with the source URL in the text. Only hosts that allow cross-origin reads can be fetched; for others the post gets a link card to the image.
- The composer reads posts through the signed-in account. Signed-in-only quotes stay native references. Missing, blocked and otherwise restricted rows are disabled and skipped, with their positions preserved for resume.
- Progress is saved in localStorage after each confirmed post. Threads are capped at 150 posts.

OAuth: sign-in asks for everything at once (older sessions get one "Authorize" step): `atproto`, create and update for `party.funferall.plinthy.exhibition`, delete for it and both legacy collections, `repo:app.bsky.feed.post?action=create`, `blob:image/*` and `rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview`. Every requested scope must be declared in `dist/oauth-client-metadata.json`, or Bluesky rejects the request with `invalid_scope`.

## Moderation

Plinthy keeps no blocklist of its own.
- **Bluesky labels:** posts or accounts labelled porn, sexual, nudity, graphic-media, `!hide`, `!warn` or `!no-unauthenticated` are not displayed, and neither are quoted posts with those labels. Curators whose accounts Bluesky has taken down or hidden have their exhibitions hidden.
- **Only AT Protocol media is shown inline:** Bluesky posts' images and video (`cdn.bsky.app` / `video.bsky.app`) and image blobs of other records read from their author's PDS (`com.atproto.sync.getBlob`). Images and video from arbitrary web addresses, link-preview images from web pages, and exhibition covers outside `cdn.bsky.app` / `video.bsky.app` are shown as links instead.

## Develop and deploy

```sh
npm install
npx wrangler dev        # serves dist/ on http://127.0.0.1:8787
npx wrangler deploy
```

Bluesky sign-in on localhost uses the loopback OAuth client. The production client metadata is `dist/oauth-client-metadata.json`.

The `plinthy.funferall.party/*` route in `wrangler.jsonc` is required. agent-harness owns `*.funferall.party/*`, and routes take precedence over custom domains.

Any static host could serve `dist/` instead, as long as it is at `https://plinthy.funferall.party/`, because the OAuth `client_id` is that origin's `oauth-client-metadata.json`.
