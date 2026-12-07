// 1200×630 share cards, rendered with satori/resvg from plain element objects (no JSX build).
import {ImageResponse, CustomFont, cache as ogCache} from '@cf-wasm/og/workerd';
import {APPVIEW, UA, getJSON} from './atproto.js';
import {refBlocked} from './moderation.js';

const RESTRICTED = new Set(['porn','sexual','nudity','graphic-media','!hide','!warn','!no-unauthenticated']);
const INK = '#151610', CREAM = '#faf7e9', PEACH = '#ed8460', MUTED = '#b9b8aa';
let fonts;

function h(type, style, ...children) {
  const kids = children.flat().filter(c => c !== null && c !== undefined && c !== false && c !== '');
  return {type, props:{style:{display:'flex', ...style}, children: kids.length === 1 ? kids[0] : kids}};
}

function loadFonts(env, origin) {
  if (!fonts) {
    const file = name => env.ASSETS.fetch(new Request(origin + '/type/' + name)).then(r => {
      if (!r.ok) throw new Error('font ' + name);
      return r.arrayBuffer();
    });
    fonts = [
      new CustomFont('Plinthy', () => file('roman.woff'), {weight:400, style:'normal'}),
      new CustomFont('Plinthy', () => file('italic.woff'), {weight:400, style:'italic'}),
    ];
  }
  return fonts;
}

function restricted(labels) {
  return Array.isArray(labels) && labels.some(l => RESTRICTED.has(l?.val));
}

function postImage(post) {
  if (!post || restricted(post.labels) || restricted(post.author?.labels)) return '';
  const embed = post.embed?.media || post.embed;
  const url = embed?.images?.[0]?.thumb || embed?.thumbnail || embed?.external?.thumb || '';
  // Bluesky's image CDN defaults to WebP, which resvg cannot decode; ask for JPEG.
  return /^https:\/\/cdn\.bsky\.app\/img\//.test(url) && !/@(jpeg|png)$/.test(url) ? url + '@jpeg' : url;
}

// The image for a card: the curator's chosen cover, else the lead work of the stop
// (or of the first stops that have one). Only Bluesky post media is looked up.
export async function leadImage(edition, stopIndex, blocked) {
  // Covers are only trusted from Bluesky's own media hosts, where moderation labels apply.
  const cover = String(edition.cover || '');
  if (stopIndex === undefined && /^https:\/\/(cdn|video)\.bsky\.app\//.test(cover)) {
    return /^https:\/\/cdn\.bsky\.app\/img\//.test(cover) && !/@(jpeg|png)$/.test(cover) ? cover + '@jpeg' : cover;
  }
  const stops = stopIndex === undefined ? edition.stops.slice(0, 12) : [edition.stops[stopIndex]];
  const candidates = [];
  for (const stop of stops) {
    const items = Array.isArray(stop?.items) ? stop.items : [];
    const lead = items[Number.isInteger(stop.lead) ? stop.lead : 0];
    for (const item of [lead, ...items]) {
      const ref = item?.sourceRef;
      if (typeof ref === 'string' && ref.includes('/app.bsky.feed.post/') && !candidates.includes(ref)
        && !(blocked && refBlocked(blocked, ref))) candidates.push(ref);
    }
  }
  if (!candidates.length) return '';
  const params = new URLSearchParams();
  for (const uri of candidates.slice(0, 25)) params.append('uris', uri);
  try {
    const data = await getJSON(APPVIEW + 'app.bsky.feed.getPosts?' + params);
    const byUri = new Map((data.posts || []).map(p => [p.uri, p]));
    for (const uri of candidates) {
      const image = postImage(byUri.get(uri));
      if (image) return image;
    }
  } catch {}
  return '';
}

async function dataUrl(src) {
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:') return '';
    const res = await fetch(url, {headers:{'user-agent':UA}, signal:AbortSignal.timeout(6000)});
    const type = (res.headers.get('content-type') || '').split(';')[0];
    if (!res.ok || !['image/jpeg','image/png'].includes(type)) return '';
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 4_000_000) return '';
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(binary)}`;
  } catch { return ''; }
}

function clip(text, max) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : chars.join('');
}

// dist/mark.svg
const mark = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzNiIgaGVpZ2h0PSIzNiIgdmlld0JveD0iMCAwIDM2IDM2Ij48ZyBmaWxsPSJub25lIiBzdHJva2U9IiNlZDg0NjAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJtMyAxMCAxMy02IDE3IDUtMTMgN3pNMyAxMHYxNmwxNyA2VjE2bTAgMTYgMTMtOFY5Ii8+PHBhdGggZD0ibTggOCAxNyA2djE1TTEzIDUuNmwxNyA1LjJ2MTUuMyIvPjwvZz48L3N2Zz4=';

const brand = h('div', {alignItems:'center', gap:14},
  {type:'img', props:{src:mark, width:38, height:38}},
  h('div', {fontFamily:'Plinthy', fontSize:40, color:CREAM, letterSpacing:-1.5}, 'Plinthy'));

// One picture in a box: 'fill' crops to the box at the chosen focus, 'fit' shows it whole on a mat.
function picture(src, left, top, width, height, fit = 'fill', focus = 'center') {
  return h('div', {position:'absolute', left, top, width, height, background:'#0d0e09', overflow:'hidden'},
    {type:'img', props:{src, width, height, style:{width, height, objectFit:fit === 'fit' ? 'contain' : 'cover', objectPosition:focus}}});
}

function titleBlock(card, width, compact = false) {
  const title = clip(card.title, 96);
  const size = compact ? (title.length <= 28 ? 64 : title.length <= 56 ? 52 : 42) : (title.length <= 28 ? 88 : title.length <= 56 ? 70 : 56);
  return h('div', {flexDirection:'column', width},
    card.label && h('div', {fontSize:21, color:PEACH, letterSpacing:3, textTransform:'uppercase', marginBottom:18}, card.label),
    h('div', {fontFamily:'Plinthy', fontSize:size, lineHeight:1.02, color:CREAM, letterSpacing:-2}, title),
    card.context && h('div', {fontFamily:'Plinthy', fontStyle:'italic', fontSize:34, color:MUTED, marginTop:18}, clip(card.context, 60)));
}

function column(card, width, middle) {
  return h('div', {position:'absolute', left:0, top:0, width:width + 128, height:630, flexDirection:'column', justifyContent:'space-between', padding:'58px 64px'},
    brand, middle, h('div', {fontSize:22, color:MUTED, width}, clip(card.footer, 110)));
}

// Grid cells for 2–4 pictures inside a box.
function cells(n, x, y, w, ht, gap = 6) {
  const half = (v) => (v - gap) / 2;
  if (n === 2) return [[x, y, half(w), ht], [x + half(w) + gap, y, half(w), ht]];
  if (n === 3) return [[x, y, half(w), ht], [x + half(w) + gap, y, half(w), half(ht)], [x + half(w) + gap, y + half(ht) + gap, half(w), half(ht)]];
  return [[x, y, half(w), half(ht)], [x + half(w) + gap, y, half(w), half(ht)], [x, y + half(ht) + gap, half(w), half(ht)], [x + half(w) + gap, y + half(ht) + gap, half(w), half(ht)]];
}

// card: {title, label, context, footer, image} for the automatic card, or with a design:
// {layout:'side'|'full'|'grid'|'quote'|'text', images:[url], fit, focus, quote:{text, by}}.
export async function renderCard(env, ctx, origin, card) {
  ogCache.setExecutionContext(ctx);
  const layout = card.layout || 'side';
  const sources = layout === 'text' ? [] : (card.images || (card.image ? [card.image] : [])).slice(0, layout === 'grid' ? 4 : 1);
  const images = (await Promise.all(sources.map(dataUrl))).filter(Boolean);
  const [image] = images;
  let body;

  if (layout === 'full' && image) {
    body = h('div', {width:1200, height:630, background:INK, position:'relative', fontFamily:'Noto Sans'},
      picture(image, 0, 0, 1200, 630, card.fit, card.focus),
      h('div', {position:'absolute', left:0, top:0, width:1200, height:630, backgroundImage:'linear-gradient(180deg, rgba(21,22,16,0.55) 0%, rgba(21,22,16,0) 28%, rgba(21,22,16,0) 45%, rgba(21,22,16,0.92) 100%)'}),
      h('div', {position:'absolute', left:0, top:0, width:1200, height:630, flexDirection:'column', justifyContent:'space-between', padding:'52px 64px'},
        brand,
        h('div', {flexDirection:'column'}, titleBlock(card, 1000, true), h('div', {fontSize:22, color:MUTED, marginTop:20}, clip(card.footer, 110)))));
  } else if (layout === 'grid' && images.length >= 2) {
    body = h('div', {width:1200, height:630, background:INK, position:'relative', fontFamily:'Noto Sans'},
      ...cells(images.length, 560, 0, 640, 630).map(([x, y, w, ht], n) => picture(images[n], x, y, w, ht)),
      column(card, 432, titleBlock(card, 432, true)));
  } else if (layout === 'quote' && card.quote?.text) {
    const text = clip(card.quote.text, 280);
    const size = text.length <= 90 ? 54 : text.length <= 170 ? 42 : 33;
    const width = image ? 700 : 1072;
    body = h('div', {width:1200, height:630, background:INK, position:'relative', fontFamily:'Noto Sans'},
      image && picture(image, 840, 0, 360, 630, card.fit, card.focus),
      h('div', {position:'absolute', left:0, top:0, width:width + 128, height:630, flexDirection:'column', justifyContent:'space-between', padding:'52px 64px'},
        brand,
        h('div', {flexDirection:'column', width},
          h('div', {fontFamily:'Plinthy', fontSize:96, lineHeight:0.6, color:PEACH, height:44}, '“'),
          h('div', {fontFamily:'Plinthy', fontStyle:'italic', fontSize:size, lineHeight:1.12, color:CREAM, letterSpacing:-0.5}, text),
          card.quote.by && h('div', {fontSize:22, color:PEACH, marginTop:22, letterSpacing:1}, '— ' + clip(card.quote.by, 70))),
        h('div', {fontSize:22, color:MUTED, width}, clip([card.title, card.footer].filter(Boolean).join('   ·   '), 110))));
  } else {
    // 'side' (the automatic card) and 'text', and any layout whose pictures couldn't be loaded.
    const textWidth = image ? 610 : 1072;
    body = h('div', {width:1200, height:630, background:INK, position:'relative', fontFamily:'Noto Sans'},
      image && picture(image, 440, 0, 760, 630, card.fit, card.focus),
      image && card.fit !== 'fit' && h('div', {position:'absolute', left:440, top:0, width:520, height:630, backgroundImage:`linear-gradient(90deg, ${INK} 0%, rgba(21,22,16,0.85) 35%, rgba(21,22,16,0) 100%)`}),
      column(card, textWidth, titleBlock(card, textWidth)));
    if (image && card.fit === 'fit') {
      // A whole picture shouldn't sit under the title: give it its own panel.
      body = h('div', {width:1200, height:630, background:INK, position:'relative', fontFamily:'Noto Sans'},
        picture(image, 640, 0, 560, 630, 'fit'),
        column(card, 512, titleBlock(card, 512, true)));
    }
  }
  return ImageResponse.async(body, {width:1200, height:630, fonts:loadFonts(env, origin)});
}
