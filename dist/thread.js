// Post a published exhibition to Bluesky as a thread from the curator's account.
//
// Shape: an opening post (title, introduction, link to the edition) followed by works and their optional originals,
// in exhibition order, each replying to the previous post. The first work of a stop carries the
// curator’s note, without a heading. Works are never re-uploaded:
//  - Bluesky posts are quoted (their images, video and author stay theirs, and a deleted post
//    disappears from the thread too). If the author has turned off quoting, the post is linked.
//  - Web pages get a link card with their preview image, as Bluesky's composer would make.
//  - A direct image link (a picture hosted elsewhere) is posted as an image with alt text, and its
//    source URL is linked in the text.
//  - The opening post's card uses Plinthy's text-only card, so no artwork is uploaded for it.
import {pdsFor,getRecord} from './atproto.js';
import {quoteOf, restricted} from './resolver.js';

const APPVIEW = 'https://public.api.bsky.app/xrpc/';
const POST = 'app.bsky.feed.post';
export const MAX_POSTS = 150;
const LIMIT = 300;
const segmenter = new Intl.Segmenter(undefined, {granularity:'grapheme'});
const encoder = new TextEncoder();

const graphemes = s => [...segmenter.segment(s)].map(g => g.segment);
const length = s => graphemes(s).length;
function fit(text, max) {
  const g = graphemes(String(text || '').trim());
  return g.length <= max ? g.join('') : g.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…';
}
// head is kept whole (it is short); body is trimmed so head + body fits in a post.
function compose(head, body, tail = '') {
  const reserved = length(head) + length(tail) + (head && body ? 2 : 0);
  const fitted = body ? fit(body, LIMIT - reserved) : '';
  return fit([head, fitted].filter(Boolean).join('\n\n') + tail, LIMIT);
}

// Link facets for every http(s) URL in the text, and a mention facet for @handle.
function facetsFor(text, mention) {
  const facets = [];
  const bytes = s => encoder.encode(s).length;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g)) {
    facets.push({index:{byteStart:bytes(text.slice(0, m.index)), byteEnd:bytes(text.slice(0, m.index + m[0].length))},
      features:[{$type:'app.bsky.richtext.facet#link', uri:m[0]}]});
  }
  if (mention) {
    const at = text.indexOf('@' + mention.handle);
    if (at >= 0) facets.push({index:{byteStart:bytes(text.slice(0, at)), byteEnd:bytes(text.slice(0, at + 1 + mention.handle.length))},
      features:[{$type:'app.bsky.richtext.facet#mention', did:mention.did}]});
  }
  return facets.sort((a, b) => a.index.byteStart - b.index.byteStart);
}

async function postViews(uris, readPosts) {
  const views = new Map();
  for (let i = 0; i < uris.length; i += 25) {
    const params = new URLSearchParams();
    uris.slice(i, i + 25).forEach(u => params.append('uris', u));
    if (readPosts) {
      for (const p of await readPosts(params)) views.set(p.uri,p);
      continue;
    }
    const res = await fetch(APPVIEW + 'app.bsky.feed.getPosts?' + params, {credentials:'omit'});
    if (!res.ok) throw Error('Bluesky could not look up the exhibited posts. Try again.');
    for (const p of (await res.json()).posts || []) views.set(p.uri, p);
  }
  return views;
}

// A postgate with a disableRule means the author does not allow quotes of that post.
async function quotingDisabled(uri, conservative = false) {
  const [, , did, , rkey] = uri.split('/');
  try {
    const pds = await pdsFor(did);
    const res = await fetch(pds + '/xrpc/com.atproto.repo.getRecord?' + new URLSearchParams({repo:did, collection:'app.bsky.feed.postgate', rkey}), {credentials:'omit'});
    // A missing gate is normal. On a lookup failure, link added context instead.
    if (!res.ok) return conservative && (await res.json()).error !== 'RecordNotFound';
    return ((await res.json()).value?.embeddingRules || []).some(r => /#disableRule$/.test(r?.$type || ''));
  } catch { return conservative; }
}

const isPost = a => String(a.atUri || '').startsWith('at://did:') && a.atUri.split('/')[3] === POST;
const https = v => /^https:\/\//.test(v || '');
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Link-card details the way Bluesky's composer gets them: from its cardyb proxy, whose image URLs
// can be fetched from the browser.
async function linkCard(a) {
  const card = {kind:'external', uri:a.url, title:a.title || '', description:a.text || '', thumb:https(a.image) ? a.image : ''};
  try {
    const res = await fetch('https://cardyb.bsky.app/v1/extract?' + new URLSearchParams({url:a.url}), {credentials:'omit', signal:AbortSignal.timeout(6000)});
    const meta = res.ok ? await res.json() : {};
    if (!meta.error) {
      card.title = meta.title || card.title;
      card.description = meta.description || card.description;
      card.thumb = card.thumb || (https(meta.image) ? meta.image : '');
    }
  } catch { /* A card without a preview image still works. */ }
  card.title = fit(card.title || hostOf(a.url) || a.url, 300);
  card.description = fit(card.description, 1000);
  return card;
}

// Expand just the immediate original. Only use a visible AppView embed, never
// reconstruct detached or blocked records from raw post references.
function visible(view, signedIn = false) {
  return view?.cid && !restricted(view.labels,signedIn) && !restricted(view.author?.labels,signedIn)
    && !restricted(view.record?.labels,signedIn) && !view.author?.viewer?.blockedBy && !view.author?.viewer?.blocking;
}

function contextFor(view,signedIn) {
  if (!visible(view,signedIn)) return;
  const q = quoteOf(view.embed,signedIn);
  if (q?.status === 'ok' && q.cid && isPost({atUri:q.uri}) && q.uri !== view.uri) return q;
}

// Save choices by position AND source. Resuming by post count alone could
// otherwise skip a response if an earlier quote disappeared between attempts.
export function selectContexts(plan, selected, omitOpening = false) {
  const wanted = selected && new Set(selected);
  const posts = [], contexts = [];
  for (const work of omitOpening ? plan.works.slice(1) : plan.works) {
    const pair = work.pair;
    if (!pair || (wanted && !wanted.has(pair.key))) {
      posts.push(work);
      continue;
    }
    contexts.push(pair.key);
    posts.push(pair.original, pair.response);
  }
  const changed = selected && JSON.stringify(selected) !== JSON.stringify(contexts);
  return {...plan, posts, contexts, omitOpening, changed:!!changed, tooLong:posts.length > MAX_POSTS};
}

// Build the whole thread without posting anything, so the poster can review it first.
// target: {url, thumb, curator:{did?, name}} for the exhibition; account: the signed-in poster,
// whose account the thread is posted to.
export async function planThread(t, target, account, readPosts) {
  const editionUrl = target.url;
  const works = t.stops.map(s => {
    const order = s.items.map((_, k) => k);
    if (s.lead && order.includes(s.lead)) order.unshift(...order.splice(s.lead, 1));
    return order.map(k => s.items[k]).filter(a => a.sourceStatus !== 'removed');
  });
  const postUris = [...new Set(works.flat().filter(isPost).map(a => a.atUri))];
  const views = await postViews(postUris,readPosts);
  // Only this private preview can override a cached signed-out result.
  const signedIn = !!readPosts;
  const canSee = uri => visible(views.get(uri),signedIn);
  const unavailable = a => a.sourceStatus === 'removed' ||
    (isPost(a) && signedIn ? !canSee(a.atUri) : ['gone','withheld'].includes(a.sourceStatus));
  const originals = new Map();
  const unavailableUris = new Set(t.stops.flatMap(s => s.items)
    .filter(unavailable).map(a => a.atUri));
  for (const view of views.values()) {
    if (unavailableUris.has(view.uri)) continue;
    const q = contextFor(view,signedIn);
    if (q && !unavailableUris.has(q.uri) && (!views.has(q.uri) || canSee(q.uri))) originals.set(view.uri, q);
  }
  const extra = new Set([...originals.values()].map(q => q.uri));
  const gateUris = new Set([...postUris.filter(canSee), ...extra]);
  const gated = new Set((await Promise.all([...gateUris].map(async u =>
    (await quotingDisabled(u, true)) ? u : ''))).filter(Boolean));

  // Credit the curator: the poster themselves, or a mention of the edition's author when known.
  const own = target.curator?.did === account.did;
  const named = String(target.curator?.name || '').trim();
  const curatorHandle = own ? account.handle : (target.curator?.did && /^@[a-z0-9.-]+\.[a-z]+$/i.test(named) ? named.slice(1) : '');
  const mention = curatorHandle ? {handle:curatorHandle, did:own ? account.did : target.curator.did} : undefined;
  const credit = curatorHandle ? '@' + curatorHandle : fit(named, 60);
  const tail = '\n\n' + (credit ? 'Curated by ' + credit + '\n' : '') + editionUrl;
  const opening = compose(t.title || 'Untitled exhibition', t.description || '', tail);
  const posts = [{
    text:opening, facets:facetsFor(opening, mention),
    embed:{kind:'card', uri:editionUrl, title:fit(t.title, 300), description:fit(t.description || 'An exhibition on Plinthy.', 1000),
      thumb:target.thumb},
    label:'Opening post · link card to the exhibition',
  }];

  const cards = new Map(await Promise.all(works.flat()
    .filter(a => !isPost(a) && a.kind !== 'Image' && https(a.url) && !['gone', 'withheld'].includes(a.sourceStatus))
    .map(async a => [a, await linkCard(a)])));

  works.forEach((items, n) => {
    const stop = t.stops[n];
    if (!items.length) {
      const text = fit(stop.note, LIMIT);
      posts.push({text, facets:facetsFor(text), disabled:!text, label:'No works available'});
      return;
    }
    items.forEach((a, idx) => {
      const noteText = idx === 0 ? stop.note : '';
      const commentary = [a.displayTitle, a.commentary].filter(Boolean).join('\n\n');
      let embed, label, link = '';
      const hidden = unavailable(a);
      if (isPost(a)) {
        const view = views.get(a.atUri);
        const author = view?.author?.handle ? '@' + view.author.handle : 'its author';
        if (hidden || !canSee(a.atUri)) label = 'Unavailable to this account or restricted · skipped';
        else if (gated.has(a.atUri)) { link = threadUrl([{uri:a.atUri}]); label = `Links to ${author}’s post (quoting disabled or unverified)`; }
        else { embed = {kind:'quote', uri:view.uri, cid:view.cid}; label = `Quotes ${author}’s post`; }
      } else if (hidden || !https(a.url)) {
        label = 'Work unavailable · skipped';
      } else if (a.kind === 'Image') {
        // A picture from elsewhere on the web: posted as an image, with its source linked.
        link = a.url;
        embed = {kind:'image', src:a.url, alt:fit(a.alt || a.displayTitle || a.title || 'Image from ' + hostOf(a.url), 2000)};
        label = `Image from ${hostOf(a.url)}, uploaded to your post with its source linked`;
      } else {
        embed = cards.get(a);
        label = `Link card: ${hostOf(a.url)}` + (embed.thumb ? ' (with its preview image)' : '');
      }
      const disabled = !embed && !link;
      const text = compose('', [noteText, commentary].filter(Boolean).join('\n\n'), link ? '\n' + link : '');
      const preview = hidden ? '' : isPost(a)
        ? (canSee(a.atUri) ? views.get(a.atUri).record?.text : '')
        : a.title;
      const work = {disabled, text, facets:facetsFor(text), embed, label, preview:fit(preview, 140)};
      const q = originals.get(a.atUri);
      if (q && (embed?.kind === 'quote' || link) && posts.at(-1).source !== q.uri) {
        const credit = q.author.handle ? '@' + q.author.handle : 'the author';
        const linked = gated.has(q.uri);
        const originalText = compose('', noteText, linked ? '\n' + q.url : '');
        const responseText = compose('', commentary, link ? '\n' + link : '');
        work.pair = {
          key:posts.length + '|' + a.atUri + '|' + q.uri,
          original:{preview:fit(q.text, 140), text:originalText, facets:facetsFor(originalText),
            embed:linked ? undefined : {kind:'quote', uri:q.uri, cid:q.cid},
            label:(linked ? 'Links to ' : 'Quotes ') + credit + '’s original post'},
          response:{preview:work.preview, text:responseText, facets:facetsFor(responseText), embed, label},
        };
      }
      if (isPost(a) && (embed || link)) work.source = a.atUri;
      posts.push(work);
    });
  });
  // Immutable edition order, including unavailable works. Detect removed or reordered sources.
  const layout = works.map(items => items.map(a => a.atUri || a.url));
  return selectContexts({works:posts, editionUrl, layout});
}

// Bluesky accepts images up to 1,000,000 bytes. Re-encode bigger ones as JPEG, scaling down until
// they fit; smaller JPEG/PNG/GIF/WebP files are uploaded unchanged.
const MAX_BYTES = 950000;
// Only hosts that allow cross-origin reads can be fetched from the browser; for the rest the post
// gets a link card for the image instead.
async function fetchImage(src) {
  const res = await fetch(src, {credentials:'omit', referrerPolicy:'no-referrer'}).catch(() => null);
  if (res?.ok && /^image\//.test(res.headers.get('content-type') || '')) return res.blob();
  throw Error(`Couldn’t fetch the image from ${hostOf(src)}.`);
}
export async function prepareImage(blob) {
  const bitmap = await createImageBitmap(blob);
  const size = {width:bitmap.width, height:bitmap.height};
  if (blob.size <= MAX_BYTES && /^image\/(jpeg|png|gif|webp)$/.test(blob.type)) { bitmap.close(); return {blob, ...size}; }
  let scale = Math.min(1, 2000 / Math.max(size.width, size.height));
  for (let attempt = 0; attempt < 8; attempt++, scale *= 0.8) {
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale)));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const out = await canvas.convertToBlob({type:'image/jpeg', quality:0.86});
    if (out.size <= MAX_BYTES) { bitmap.close(); return {blob:out, ...size}; }
  }
  bitmap.close();
  throw Error('The image is too large to post.');
}

async function buildEmbed(embed, api) {
  if (!embed) return undefined;
  if (embed.kind === 'quote') return {$type:'app.bsky.embed.record', record:{uri:embed.uri, cid:embed.cid}};
  if (embed.kind === 'image') {
    let prepared;
    // Some hosts refuse to hand their images over. Fall back to a link card for the image rather
    // than stopping the thread; the post text already links the source.
    try { prepared = await prepareImage(await fetchImage(embed.src)); }
    catch { return {$type:'app.bsky.embed.external', external:{uri:embed.src, title:fit(embed.alt || hostOf(embed.src), 300), description:'Image from ' + hostOf(embed.src)}}; }
    const {blob, width, height} = prepared;
    return {$type:'app.bsky.embed.images', images:[{image:await api.uploadBlob(blob), alt:embed.alt || '', aspectRatio:{width, height}}]};
  }
  const external = {uri:embed.uri, title:embed.title || '', description:embed.description || ''};
  if (embed.thumbBlob || embed.thumb) {
    try {
      // thumbBlob: a card drawn in the browser (card.js); thumb: a preview image URL.
      let blob = embed.thumbBlob && await embed.thumbBlob();
      if (!blob) {
        const res = await fetch(embed.thumb, {credentials:'omit', referrerPolicy:'no-referrer'});
        if (res.ok) blob = await res.blob();
      }
      if (blob) external.thumb = await api.uploadBlob((await prepareImage(blob)).blob);
    } catch { /* The card still works without a preview image. */ }
  }
  return {$type:'app.bsky.embed.external', external};
}

// References stay in publication order. Indices refer to the frozen preview,
// so skipping a row doesn't change the next reply's parent.
export function resumeThread(base, saved) {
  const done = [...(saved?.posts || [])];
  const plan = done.length ? selectContexts(base, saved.contexts || [], saved.omitOpening === true) : base;
  // Before manual selection every saved run was a contiguous prefix.
  const sent = saved?.indices ? [...saved.indices] : done.map((_, i) => i);
  if (done.length && (saved.total && saved.total !== plan.posts.length ||
      saved.layout && JSON.stringify(saved.layout) !== JSON.stringify(plan.layout) ||
      sent.length !== done.length || (!plan.omitOpening && sent[0] !== 0) || new Set(sent).size !== sent.length ||
      sent.some(i => !Number.isInteger(i) || !plan.posts[i]))) plan.changed = true;
  return {plan, done, sent};
}

export function batchIndices(plan, sent, selected) {
  const skip = new Set(sent);
  const wanted = new Set(selected);
  return plan.posts.map((_, i) => i).filter(i => !plan.posts[i].disabled && !skip.has(i) && ((!plan.omitOpening && i === 0) || wanted.has(i)));
}

// Read the poster's own records newest first, through the last confirmed Plinthy
// post. A reply to another author has no reachable parent in this collection.
// Match both CIDs and URIs: sharing the root alone never qualifies a reply.
const sameRef = (a,b) => !!a?.cid && a.cid === b?.cid && a.uri === b.uri;
export async function continuationTails(did, done, signal = AbortSignal.timeout(20000)) {
  const root = done[0], anchor = done.at(-1);
  const own = p => p?.uri?.startsWith(`at://${did}/${POST}/`) && p.cid;
  const missing = 'Could not verify the saved thread on Bluesky. Reopen the preview before posting.';
  if (!own(root) || !own(anchor)) throw Error(missing);
  const pds = await pdsFor(did, signal);
  if (!sameRef(root,anchor) && !sameRef(root,await getRecord(root.uri,signal))) throw Error(missing);
  const children = new Map();
  let cursor;
  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({repo:did, collection:POST, limit:'100'});
    if (cursor) params.set('cursor',cursor);
    const res = await fetch(pds + '/xrpc/com.atproto.repo.listRecords?' + params,
      {credentials:'omit', cache:'no-store', signal});
    if (!res.ok) throw Error(missing);
    const data = await res.json();
    for (const post of data.records || []) {
      if (!own(post)) continue;
      const reply = post.value?.reply;
      if (sameRef(post,anchor)) {
        if (!sameRef(anchor,root) && !sameRef(reply?.root,root)) throw Error(missing);
        const pending = [post], seen = new Set(), tails = [];
        while (pending.length) {
          const current = pending.pop();
          if (seen.has(current.uri)) throw Error(missing);
          seen.add(current.uri);
          const next = (children.get(current.uri) || []).filter(p => sameRef(p.value.reply.parent,current));
          if (next.length) pending.push(...next);
          else tails.push({uri:current.uri, cid:current.cid, text:fit(current.value.text,120), createdAt:current.value.createdAt});
        }
        return tails;
      }
      if (!sameRef(reply?.root,root) || !own(reply.parent)) continue;
      if (!children.has(reply.parent.uri)) children.set(reply.parent.uri,[]);
      children.get(reply.parent.uri).push(post);
    }
    if (!data.cursor || data.cursor === cursor) throw Error(missing);
    cursor = data.cursor;
  }
  throw Error('The saved post was outside the last 5,000 posts. Posting paused to avoid forking the thread.');
}

export async function confirmTail(did, done, chosen, expectedCount = undefined) {
  const tails = await continuationTails(did,done);
  if ((expectedCount !== undefined && tails.length !== expectedCount) || !tails.some(t => sameRef(t,chosen))) throw Error('The thread changed. Review the latest replies before posting.');
  return {uri:chosen.uri,cid:chosen.cid};
}

export async function postThread(plan, api, done, onProgress,
    sent = done.map((_, i) => i), selected = plan.posts.keys(), parent = done.at(-1)) {
  if (plan.changed || plan.posts.length > MAX_POSTS || sent.length !== done.length)
    throw Error('Review the thread before posting.');
  const batch = batchIndices(plan, sent, selected);
  for (const i of batch) {
    const p = plan.posts[i];
    const record = {$type:POST, text:p.text, createdAt:new Date().toISOString()};
    if (p.facets?.length) record.facets = p.facets;
    const embed = await buildEmbed(p.embed, api);
    if (embed) record.embed = embed;
    if (done.length) record.reply = {root:done[0], parent};
    const made = await api.createRecord(record);
    done.push({uri:made.uri, cid:made.cid});
    parent = done.at(-1);
    sent.push(i);
    onProgress(done.length, done);
    if (i !== batch.at(-1)) await new Promise(r => setTimeout(r, 400));
  }
  return done;
}

export function threadUrl(done) {
  const [, , did, , rkey] = (done[0]?.uri || '').split('/');
  return did ? `https://bsky.app/profile/${did}/post/${rkey}` : '';
}
