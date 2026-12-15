// Source records are read on demand. All strings exposed to the gallery are plain text.
// sourceStatus: 'link' (not looked up or lookup failed), 'metadata', 'resolved',
// 'gone' (deleted by its author, or the account is gone) or 'withheld' (author limits visibility).
import {resolveDid,getRecord,blobUrl} from './atproto.js';
const BSKY = 'https://public.api.bsky.app/xrpc/';
const previews = new Map();
const AT = /^at:\/\/([^/?#\s]+)\/([A-Za-z][\w.-]*\.[\w.-]+)\/([\w.~:-]+)$/;
const DOC = 'site.standard.document';
const POST = 'app.bsky.feed.post';

function parts(uri) {
  const result = AT.exec(uri || '');
  return result && { repo: result[1], collection: result[2], key: result[3] };
}
function small(value, size = 1300) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, size).join('') : '';
}
function web(value, relativeTo) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const u = new URL(value, relativeTo);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port) return '';
    if (!u.hostname.includes('.') || /^[\d.]+$/.test(u.hostname) || /\.(?:local|internal|localhost)$/.test(u.hostname)) return '';
    u.protocol = 'https:';
    return u.href;
  } catch { return ''; }
}
function fromPage(url) {
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname);
    const post = /^\/profile\/([^/]+)\/post\/([^/]+)\/?$/.exec(path);
    if (u.hostname === 'bsky.app' && post) return 'at://' + post[1] + '/' + POST + '/' + post[2];
    if (u.hostname === 'pdsls.dev' && path.startsWith('/at:/')) return 'at://' + path.slice(5).replace(/^\/+/, '');
  } catch { /* A malformed path stays an ordinary link. */ }
  return '';
}
function sourcePage(atUri) {
  const {repo, collection, key} = parts(atUri);
  if (collection === POST) return 'https://bsky.app/profile/' + encodeURIComponent(repo).replace(/%3A/gi, ':') + '/post/' + encodeURIComponent(key);
  return 'https://pdsls.dev/at:/' + repo + '/' + collection + '/' + key;
}
function endpoint(base, method, params) {
  return base + method + '?' + new URLSearchParams(params);
}
async function readJSON(url, signal) {
  const res = await fetch(url, {signal, credentials:'omit', referrerPolicy:'no-referrer'});
  if (!res.ok) throw Error('Record lookup failed');
  return res.json();
}
export function restricted(labels, signedIn = false) {
  const values = Array.isArray(labels) ? labels : labels?.values;
  return Array.isArray(values) && values.some(x => !(signedIn && x?.val === '!no-unauthenticated') && ['porn','sexual','nudity','graphic-media','!hide','!warn','!no-unauthenticated'].includes(x?.val));
}

export function fallbackItem(input) {
  const raw = String(input || '').trim();
  const atUri = raw.startsWith('at://') ? raw : fromPage(raw);
  const info = parts(atUri);
  if (atUri && !info) throw Error('Use a complete AT record link.');
  const url = info ? sourcePage(atUri) : web(raw);
  if (!url) throw Error('Use a public HTTPS link or a complete at:// record URI.');
  const host = new URL(url).hostname;
  const path = new URL(url).pathname;
  let kind = 'Web link', title = host;
  if (info) {
    kind = info.collection === POST ? 'Bluesky post' : info.collection === DOC ? 'Standard.site article' : 'AT Protocol record';
    title = kind === 'AT Protocol record' ? info.collection : kind;
  } else {
    const tail = path.split('/').filter(Boolean).pop();
    if (tail) { try { title = decodeURIComponent(tail).replace(/[-_]+/g, ' ').trim() || host; } catch {} }
    if (/\.(jpe?g|png|avif|gif|webp)$/i.test(path)) kind = 'Image';
  }
  // Images and video from arbitrary web addresses are linked, never shown inline: only media that
  // came through Bluesky (and its moderation labels) is displayed on the site. Audio still plays.
  const media = !info && /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(path) ? {kind:'audio',url} : undefined;
  return {kind, media, title:small(title,180), url, text:'', author:info?.repo || host, image:'', alt:'', sourceStatus:'link', ...(info ? {atUri} : {})};
}

// Bluesky media embeds (images, video, link card) from an embed view.
function embedMedia(embed) {
  const images = (embed?.images || []).map(i=>({url:web(i.fullsize || i.thumb),thumb:web(i.thumb || i.fullsize),alt:small(i.alt,1500)})).filter(i=>i.url);
  const playlist = web(embed?.playlist);
  const media = /^app\.bsky\.embed\.video#view/.test(embed?.$type || '') && /^https:\/\/video\.bsky\.app\//.test(playlist)
    ? {kind:'hls',url:playlist} : undefined;
  const poster = media ? web(embed.thumbnail) : '';
  const x = embed?.external;
  const external = x && web(x.uri) ? {uri:web(x.uri),title:small(x.title,200),description:small(x.description,400),thumb:web(x.thumb)} : undefined;
  return {images, media, poster, alt: media ? small(embed.alt,1500) : '', external};
}
function author(a) {
  return {did:a?.did || '', handle:small(a?.handle,180), name:small(a?.displayName,180), avatar:web(a?.avatar)};
}
function facets(list) {
  return Array.isArray(list) ? list.slice(0,100).filter(f=>Number.isInteger(f?.index?.byteStart) && Number.isInteger(f?.index?.byteEnd)) : [];
}
// The post a Bluesky post quotes, reduced to what the gallery shows.
export function quoteOf(embed, signedIn = false) {
  const type = embed?.$type || '';
  const q = /^app\.bsky\.embed\.recordWithMedia#view/.test(type) ? embed.record?.record
    : /^app\.bsky\.embed\.record#view/.test(type) ? embed.record : null;
  if (!q) return undefined;
  const url = parts(q.uri) ? sourcePage(q.uri) : '';
  const qt = q.$type || '';
  if (/#viewNotFound$/.test(qt)) return {status:'gone',url};
  if (/#viewBlocked$/.test(qt)) return {status:'blocked',url};
  if (/#viewDetached$/.test(qt)) return {status:'detached',url};
  if (!/#viewRecord$/.test(qt)) return {status:'other',url:'',title:small(q.displayName || q.name || q.record?.name,180)};
  if (q.author?.viewer?.blocking || q.author?.viewer?.blockedBy || restricted(q.labels,signedIn) || restricted(q.author?.labels,signedIn) || restricted(q.value?.labels,signedIn)) return {status:'withheld',url,uri:q.uri,author:author(q.author)};
  const inner = (q.embeds || [])[0];
  return {status:'ok', uri:q.uri, cid:q.cid, url, author:author(q.author), createdAt:small(q.value?.createdAt,40),
    text:small(q.value?.text,3000), facets:facets(q.value?.facets), ...embedMedia(inner?.media || inner)};
}

async function resolvePost(base, signal) {
  const {repo, key} = parts(base.atUri);
  const did = await resolveDid(repo, signal);
  const uri = 'at://' + did + '/' + POST + '/' + key;
  const data = await readJSON(endpoint(BSKY,'app.bsky.feed.getPosts',{uris:uri}), signal);
  const p = data.posts?.find(post => post.uri === uri);
  if (!p) return {...base, atUri:uri, url:sourcePage(uri), sourceStatus:'gone'};
  if (restricted(p.labels) || restricted(p.author?.labels)) return {...base, atUri:uri, url:sourcePage(uri), sourceStatus:'withheld'};
  const embed = p.embed?.media || p.embed;
  let {images, media, poster, alt, external} = embedMedia(embed);
  const quote = quoteOf(p.embed);
  // A quote post with no media of its own is exhibited with the quoted post's media.
  if (quote?.status === 'ok' && !images.length && !media && (quote.images.length || quote.media)) {
    ({images, media, poster, alt} = quote);
    quote.promoted = true;
  }
  const text = small(p.record?.text, 3000);
  const firstLine = text.split('\n')[0] || external?.title || (quote?.status === 'ok' && quote.text.split('\n')[0]) || base.title;
  return {...base, atUri:uri, url:sourcePage(uri), title:small(firstLine,120),
    media, author:small(p.author?.displayName || p.author?.handle || did,180), handle:small(p.author?.handle,180), text,
    image:images[0]?.url || poster || external?.thumb || '', images, alt:images[0]?.alt || alt,
    relatedUrl:external?.uri || '',
    post:{...author(p.author), createdAt:small(p.record?.createdAt,40), facets:facets(p.record?.facets), external, quote},
    sourceStatus:'resolved'};
}
async function blurbs(base, signal) {
  const data = await getRecord(base.atUri, signal);
  const record = data?.value;
  const resolved = parts(data?.uri) ? data.uri : base.atUri;
  if (!record) return {...base, sourceStatus:'gone'};
  if (restricted(record.labels)) return {...base, sourceStatus:'withheld'};
  const {collection, repo} = parts(resolved);
  const title = small(record.title || record.name || record.displayName || base.title,180);
  const text = small(record.description || record.summary || record.textContent || record.text || '',2500);
  let author = repo, target = base.url;
  if (collection === DOC) {
    let publication = web(record.site);
    if (!publication && parts(record.site)?.collection === 'site.standard.publication') {
      try {
        const p = (await getRecord(record.site, signal)).value;
        if (p && !restricted(p.labels)) { publication = web(p.url); author = small(p.name,180) || repo; }
      } catch {}
    }
    if (publication) {
      const canonical = web(publication.replace(/\/$/,'') + '/' + String(record.path || '').replace(/^\/+/, ''));
      if (canonical) target = canonical;
    }
  }
  const blob = record.coverImage || record.image || record.thumbnail;
  const cid = blob?.ref?.$link;
  const image = web(typeof blob === 'string' ? blob : '') || await blobUrl(repo, cid, signal);
  return {...base, atUri:resolved, url:target, author, text, title, image, alt:small(record.alt), sourceStatus:'resolved'};
}
function resolveRecord(base, signal) {
  return parts(base.atUri).collection === POST ? resolvePost(base,signal) : blurbs(base,signal);
}
async function documentUri(url, signal) {
  const response = await fetch(url,{signal,credentials:'omit',referrerPolicy:'no-referrer'});
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html') || !response.body) return '';
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let html = '';
  try {
    while (html.length < 128000 && !/<\/head\s*>/i.test(html)) {
      const {done,value} = await reader.read();
      if (done) break;
      html += decoder.decode(value,{stream:true});
    }
  } finally { reader.cancel().catch(()=>{}); }
  const template = document.createElement('template');
  template.innerHTML = html.split(/<\/head\s*>/i)[0];
  const uri = template.content.querySelector('link[rel~="site.standard.document"]')?.getAttribute('href');
  return parts(uri)?.collection === DOC ? uri : '';
}
async function resolveWeb(base, signal) {
  if (base.kind === 'Image') return base;
  const cardTask = readJSON('https://cardyb.bsky.app/v1/extract?' + new URLSearchParams({url:base.url}),signal).catch(()=>null);
  const page = new AbortController(), abort = ()=>page.abort();
  signal.addEventListener('abort',abort,{once:true});
  const timer = setTimeout(abort,1800);
  const pageTask = documentUri(base.url,page.signal).catch(()=>'').finally(()=>{clearTimeout(timer); signal.removeEventListener('abort',abort)});
  const [card,pageUri] = await Promise.all([cardTask,pageTask]);
  const enriched = card && !card.error && (card.title || card.description) ? {...base,title:small(card.title || base.title,180),text:small(card.description),sourceStatus:'metadata'} : base;
  const uri = pageUri || card?.associated_record?.uri || card?.at_uri;
  if (parts(uri)?.collection !== DOC) return enriched;
  const article = await resolveRecord(fallbackItem(uri), signal).catch(()=>null);
  const canonical = v=>{const u = new URL(v); return u.origin + u.pathname.replace(/\/$/,'')};
  if (article?.sourceStatus !== 'resolved' || canonical(article.url) !== canonical(base.url)) return enriched;
  return {...article,url:base.url,image:article.image || enriched.image};
}

export function resolveItem(input) {
  return lookUp(input);
}

async function lookUp(input) {
  const base = fallbackItem(input);
  if (previews.has(base.url)) return {...previews.get(base.url)};
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(),5500);
  try {
    const item = base.atUri ? await resolveRecord(base,controller.signal) : await resolveWeb(base,controller.signal);
    if (item.sourceStatus !== 'link') {
      if (previews.size >= 128) previews.delete(previews.keys().next().value);
      previews.set(base.url,item);
    }
    return item;
  } catch (error) {
    if (!error?.gone) return base;
    const item = {...base, sourceStatus:'gone'};
    previews.set(base.url,item);
    return item;
  }
  finally { clearTimeout(timeout); }
}
