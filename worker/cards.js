// Curator- or sharer-designed share cards. The design travels in the link as ?c=<base64url JSON>,
// and refers to the exhibition by position only, so a card can show nothing that isn't in the
// exhibition: images are [stop, work, image] indexes resolved from Bluesky here, and a quote must
// be a passage of a text that is in the exhibition (a post, the description, a stop note or the
// curator's commentary).
//
// {f: 'side'|'full'|'grid'|'quote'|'text',   layout
//  i: [[s, w, k], ...],                       images (1 for side/full, 2–4 for grid, 0–1 for quote)
//  m: 'fill'|'fit',  p: 'top'|'center'|'bottom',   framing of a single image
//  q: ['p', s, w] | ['c', s, w] | ['n', s] | ['d'],   quote source: post text, commentary, stop note, description
//  x: 'passage'}                              optional excerpt of the quote source
import {APPVIEW, getJSON} from './atproto.js';
import {refBlocked} from './moderation.js';

const LAYOUTS = ['side', 'full', 'grid', 'quote', 'text'];
const RESTRICTED = new Set(['porn','sexual','nudity','graphic-media','!hide','!warn','!no-unauthenticated']);
const restricted = labels => Array.isArray(labels) && labels.some(l => RESTRICTED.has(l?.val));
const int = (v, max) => Number.isInteger(v) && v >= 0 && v < max;
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();

export function parseSpec(c) {
  if (!c || c.length > 1500) return null;
  let d;
  try { d = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(c.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0)))); }
  catch { return null; }
  if (!d || !LAYOUTS.includes(d.f)) return null;
  const max = {side:1, full:1, grid:4, quote:1, text:0}[d.f];
  const images = (Array.isArray(d.i) ? d.i : []).filter(r => Array.isArray(r) && r.length === 3 && r.every(n => int(n, 80))).slice(0, max);
  const quote = Array.isArray(d.q) && ['p', 'c', 'n', 'd'].includes(d.q[0]) && d.q.slice(1).every(n => int(n, 80)) ? d.q.slice(0, 3) : null;
  return {layout:d.f, images, fit:d.m === 'fit' ? 'fit' : 'fill', focus:['top', 'bottom'].includes(d.p) ? d.p : 'center',
    quote:d.f === 'quote' ? quote : null, excerpt:typeof d.x === 'string' ? d.x.slice(0, 600) : ''};
}

// A post's images as the gallery shows them: its own images, else its video's poster, else the
// media of the post it quotes. Index k in a card spec counts into this list.
export function postMedia(post, full) {
  if (!post || restricted(post.labels) || restricted(post.author?.labels)) return [];
  const pick = embed => {
    const images = (embed?.images || []).map(i => (full ? i.fullsize || i.thumb : i.thumb || i.fullsize)).filter(Boolean);
    if (images.length) return images;
    return /^app\.bsky\.embed\.video#view/.test(embed?.$type || '') && embed.thumbnail ? [embed.thumbnail] : [];
  };
  let list = pick(post.embed?.media || post.embed);
  if (!list.length) {
    const type = post.embed?.$type || '';
    const q = /recordWithMedia#view/.test(type) ? post.embed.record?.record : /record#view/.test(type) ? post.embed.record : null;
    if (q && /#viewRecord$/.test(q.$type || '') && !restricted(q.labels) && !restricted(q.author?.labels)) {
      const inner = (q.embeds || [])[0];
      list = pick(inner?.media || inner);
    }
  }
  return list.filter(u => /^https:\/\/(cdn|video)\.bsky\.app\//.test(u))
    .map(u => (/^https:\/\/cdn\.bsky\.app\/img\//.test(u) && !/@(jpeg|png)$/.test(u) ? u + '@jpeg' : u));
}

const refAt = (edition, s, w) => {
  const ref = edition.stops?.[s]?.items?.[w]?.sourceRef;
  return typeof ref === 'string' && ref.includes('/app.bsky.feed.post/') ? ref : '';
};

// Resolve a spec against the edition record: image URLs (Bluesky-hosted only) and quote text.
export async function resolveSpec(edition, spec, blocked) {
  const refs = [...spec.images.map(([s, w]) => refAt(edition, s, w)), spec.quote?.[0] === 'p' ? refAt(edition, spec.quote[1], spec.quote[2]) : '']
    .filter(r => r && !(blocked && refBlocked(blocked, r)));
  const posts = new Map();
  if (refs.length) {
    const params = new URLSearchParams();
    for (const uri of new Set(refs)) params.append('uris', uri);
    try { for (const p of (await getJSON(APPVIEW + 'app.bsky.feed.getPosts?' + params)).posts || []) posts.set(p.uri, p); } catch {}
  }
  const full = spec.layout === 'side' || spec.layout === 'full';
  const images = spec.images.map(([s, w, k]) => postMedia(posts.get(refAt(edition, s, w)), full)[k]).filter(Boolean);

  let quote;
  if (spec.quote) {
    const [kind, s, w] = spec.quote;
    const curator = norm(edition.curator);
    let text = '', by = '';
    if (kind === 'd') { text = edition.description; by = curator; }
    else if (kind === 'n') { text = edition.stops?.[s]?.note; by = curator; }
    else if (kind === 'c') { text = edition.stops?.[s]?.items?.[w]?.commentary; by = curator; }
    else {
      const post = posts.get(refAt(edition, s, w));
      if (post && !restricted(post.labels) && !restricted(post.author?.labels)) {
        text = post.record?.text;
        by = norm(post.author?.displayName) ? `${norm(post.author.displayName)} · @${post.author.handle}` : '@' + post.author?.handle;
      }
    }
    text = norm(text);
    // Only a passage that is really in the source can be quoted.
    const excerpt = norm(spec.excerpt);
    if (excerpt && text.includes(excerpt)) text = excerpt;
    if (text) quote = {text, by};
  }
  return {images, quote};
}
