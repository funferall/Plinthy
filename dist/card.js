// 1200×630 exhibition cards, drawn in the browser with satori (layout and text to SVG), then
// rasterised on a canvas. Used for the card on the first post of a Bluesky thread and for the
// downloadable card image. The layouts match the cards the Worker used to draw.
//
// A design (cardmaker.js) is {f, i, m, p, q, x}: layout, picture refs [stop, work, image], framing,
// focus, quote source and an optional excerpt. Pictures are Bluesky media of works in the
// exhibition; a quote must be a passage of a text in the exhibition.
import {blobUrl} from './atproto.js';
import {cardPictures, quoteSources} from './cardmaker.js';

const INK = '#151610', CREAM = '#faf7e9', PEACH = '#ed8460', MUTED = '#b9b8aa';
const SITE = 'plinthy.funferall.party';
let fonts, satori;

function h(type, style, ...children) {
  const kids = children.flat().filter(c => c !== null && c !== undefined && c !== false && c !== '');
  return {type, props:{style:{display:'flex', ...style}, children:kids.length === 1 ? kids[0] : kids}};
}

function loadFonts() {
  if (!fonts) {
    const file = name => fetch(new URL('type/' + name, import.meta.url)).then(r => {
      if (!r.ok) throw Error('font ' + name);
      return r.arrayBuffer();
    });
    fonts = Promise.all([file('roman.woff'), file('italic.woff'), file('sans.ttf')]).then(([roman, italic, sans]) => [
      {name:'Plinthy', data:roman, weight:400, style:'normal'},
      {name:'Plinthy', data:italic, weight:400, style:'italic'},
      {name:'Noto Sans', data:sans, weight:400, style:'normal'},
    ]).catch(error => { fonts = undefined; throw error; });
  }
  return fonts;
}

// Bluesky's image CDN doesn't allow cross-origin reads, so a picture it serves is read from the
// author's PDS instead (the same blob). Video posters come from video.bsky.app, which does.
async function source(src) {
  const cdn = /^https:\/\/cdn\.bsky\.app\/img\/[\w-]+\/plain\/(did:[a-z]+:[\w.:%-]+)\/([a-z0-9]+)/i.exec(src);
  if (cdn) return blobUrl(decodeURIComponent(cdn[1]), cdn[2], AbortSignal.timeout(6000));
  return /^https:\/\/video\.bsky\.app\//.test(src) ? src : '';
}

// A picture as a JPEG data URL, at most 1200 px wide, or '' if it can't be read.
async function dataUrl(src) {
  try {
    const url = await source(src);
    if (!url) return '';
    const res = await fetch(url, {credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(10000)});
    if (!res.ok || !/^image\//.test(res.headers.get('content-type') || '')) return '';
    const bitmap = await createImageBitmap(await res.blob());
    const scale = Math.min(1, 1200 / bitmap.width, 1260 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.88);
  } catch { return ''; }
}

function clip(text, max) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : chars.join('');
}

// mark.svg
const mark = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzNiIgaGVpZ2h0PSIzNiIgdmlld0JveD0iMCAwIDM2IDM2Ij48ZyBmaWxsPSJub25lIiBzdHJva2U9IiNlZDg0NjAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJtMyAxMCAxMy02IDE3IDUtMTMgN3pNMyAxMHYxNmwxNyA2VjE2bTAgMTYgMTMtOFY5Ii8+PHBhdGggZD0ibTggOCAxNyA2djE1TTEzIDUuNmwxNyA1LjJ2MTUuMyIvPjwvZz48L3N2Zz4=';

const brand = () => h('div', {alignItems:'center', gap:14},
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
    h('div', {fontFamily:'Plinthy', fontSize:size, lineHeight:1.02, color:CREAM, letterSpacing:-2}, title));
}

function column(card, width, middle) {
  return h('div', {position:'absolute', left:0, top:0, width:width + 128, height:630, flexDirection:'column', justifyContent:'space-between', padding:'58px 64px'},
    brand(), middle, h('div', {fontSize:22, color:MUTED, width}, clip(card.footer, 110)));
}

// Grid cells for 2–4 pictures inside a box.
function cells(n, x, y, w, ht, gap = 6) {
  const half = v => (v - gap) / 2;
  if (n === 2) return [[x, y, half(w), ht], [x + half(w) + gap, y, half(w), ht]];
  if (n === 3) return [[x, y, half(w), ht], [x + half(w) + gap, y, half(w), half(ht)], [x + half(w) + gap, y + half(ht) + gap, half(w), half(ht)]];
  return [[x, y, half(w), half(ht)], [x + half(w) + gap, y, half(w), half(ht)], [x, y + half(ht) + gap, half(w), half(ht)], [x + half(w) + gap, y + half(ht) + gap, half(w), half(ht)]];
}

function layoutCard(card, images) {
  const layout = card.layout || 'side';
  const [image] = images;
  const frame = (...kids) => h('div', {width:1200, height:630, background:INK, position:'relative', fontFamily:'Noto Sans'}, ...kids);
  if (layout === 'full' && image) {
    return frame(
      picture(image, 0, 0, 1200, 630, card.fit, card.focus),
      h('div', {position:'absolute', left:0, top:0, width:1200, height:630, backgroundImage:'linear-gradient(180deg, rgba(21,22,16,0.55) 0%, rgba(21,22,16,0) 28%, rgba(21,22,16,0) 45%, rgba(21,22,16,0.92) 100%)'}),
      h('div', {position:'absolute', left:0, top:0, width:1200, height:630, flexDirection:'column', justifyContent:'space-between', padding:'52px 64px'},
        brand(),
        h('div', {flexDirection:'column'}, titleBlock(card, 1000, true), h('div', {fontSize:22, color:MUTED, marginTop:20}, clip(card.footer, 110)))));
  }
  if (layout === 'grid' && images.length >= 2) {
    return frame(
      ...cells(images.length, 560, 0, 640, 630).map(([x, y, w, ht], n) => picture(images[n], x, y, w, ht)),
      column(card, 432, titleBlock(card, 432, true)));
  }
  if (layout === 'quote' && card.quote?.text) {
    const text = clip(card.quote.text, 280);
    const size = text.length <= 90 ? 54 : text.length <= 170 ? 42 : 33;
    const width = image ? 700 : 1072;
    return frame(
      image && picture(image, 840, 0, 360, 630, card.fit, card.focus),
      h('div', {position:'absolute', left:0, top:0, width:width + 128, height:630, flexDirection:'column', justifyContent:'space-between', padding:'52px 64px'},
        brand(),
        h('div', {flexDirection:'column', width},
          h('div', {fontFamily:'Plinthy', fontSize:96, lineHeight:0.6, color:PEACH, height:44}, '“'),
          h('div', {fontFamily:'Plinthy', fontStyle:'italic', fontSize:size, lineHeight:1.12, color:CREAM, letterSpacing:-0.5}, text),
          card.quote.by && h('div', {fontSize:22, color:PEACH, marginTop:22, letterSpacing:1}, '— ' + clip(card.quote.by, 70))),
        h('div', {fontSize:22, color:MUTED, width}, clip([card.title, card.footer].filter(Boolean).join('   ·   '), 110))));
  }
  // A whole picture shouldn't sit under the title: give it its own panel.
  if (image && card.fit === 'fit') {
    return frame(picture(image, 640, 0, 560, 630, 'fit'), column(card, 512, titleBlock(card, 512, true)));
  }
  // 'side' (the automatic card) and 'text', and any layout whose pictures couldn't be loaded.
  const textWidth = image ? 610 : 1072;
  return frame(
    image && picture(image, 440, 0, 760, 630, card.fit, card.focus),
    image && h('div', {position:'absolute', left:440, top:0, width:520, height:630, backgroundImage:`linear-gradient(90deg, ${INK} 0%, rgba(21,22,16,0.85) 35%, rgba(21,22,16,0) 100%)`}),
    column(card, textWidth, titleBlock(card, textWidth)));
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();

// What a card shows for tour `t` (with its works looked up) and design `spec` (null: automatic).
// cover: the exhibition's cover picture, if any.
export function describeCard(t, spec, cover = '', showStops = true) {
  const pictures = cardPictures(t);
  const curator = norm(t.curator);
  const stops = t.stops.length + (t.stops.length === 1 ? ' stop' : ' stops');
  const card = {title:t.title || 'Untitled exhibition', label:showStops ? 'Exhibition · ' + stops : 'Exhibition',
    footer:[curator && 'Curated by ' + curator, SITE].filter(Boolean).join('   ·   ')};
  const layout = spec?.f || 'auto';
  if (layout === 'auto') {
    const lead = /^https:\/\/(cdn|video)\.bsky\.app\//.test(cover) ? cover : pictures[0]?.src;
    return {...card, layout:'side', sources:lead ? [lead] : []};
  }
  const max = {side:1, full:1, grid:4, quote:1, text:0}[layout] ?? 1;
  const sources = (spec.i || []).map(ref => pictures.find(p => same(p.ref, ref))?.src).filter(Boolean).slice(0, max);
  let quote;
  if (layout === 'quote') {
    const from = quoteSources(t).find(s => same(s.q, spec.q));
    let text = norm(from?.text);
    const excerpt = norm(spec.x);
    if (excerpt && text.includes(excerpt)) text = excerpt;
    if (text) quote = {text, by:from.by};
  }
  return {...card, layout, sources, fit:spec.m === 'fit' ? 'fit' : 'fill', focus:['top', 'bottom'].includes(spec.p) ? spec.p : 'center', quote};
}

// Renders the card to a JPEG Blob.
export async function renderCard(t, spec, cover, showStops = true) {
  const card = describeCard(t, spec, cover, showStops);
  satori ||= import('./vendor/satori.mjs').then(m => m.default).catch(error => { satori = undefined; throw error; });
  const [draw, fontList, images] = await Promise.all([satori, loadFonts(), Promise.all(card.sources.map(dataUrl))]);
  const svg = await draw(layoutCard(card, images.filter(Boolean)), {width:1200, height:630, fonts:fontList});
  const url = URL.createObjectURL(new Blob([svg], {type:'image/svg+xml'}));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 630;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, 1200, 630);
    ctx.drawImage(img, 0, 0, 1200, 630);
    return await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(Error('The card could not be drawn.')), 'image/jpeg', 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}
