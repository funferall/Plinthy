// Source records are read on demand. All strings exposed to the gallery are plain text.
const BSKY = 'https://public.api.bsky.app/xrpc/';
const RECORDS = 'https://slingshot.microcosm.blue/xrpc/';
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
  if (collection === POST) return 'https://bsky.app/profile/' + encodeURIComponent(repo) + '/post/' + encodeURIComponent(key);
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
function getRecord(uri, signal) {
  return readJSON(endpoint(RECORDS, 'blue.microcosm.repo.getRecordByUri', {at_uri:uri}), signal);
}
function restricted(labels) {
  const values = Array.isArray(labels) ? labels : labels?.values;
  return Array.isArray(values) && values.some(x => ['porn','sexual','nudity','graphic-media','!hide','!warn','!no-unauthenticated'].includes(x?.val));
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
  const media = !info && /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(path) ? {kind:'audio',url}
    : !info && /\.(mp4|webm|m4v)$/i.test(path) ? {kind:'video',url} : undefined;
  return {kind, media, title:small(title,180), url, text:'', author:info?.repo || host, image:kind === 'Image' ? url : '', alt:'', sourceStatus:'link', ...(info ? {atUri} : {})};
}

async function resolvePost(base, signal) {
  const {repo, key} = parts(base.atUri);
  const did = repo.startsWith('did:') ? repo : (await readJSON(endpoint(BSKY,'com.atproto.identity.resolveHandle',{handle:repo}),signal)).did;
  if (!did?.startsWith('did:')) return base;
  const uri = 'at://' + did + '/' + POST + '/' + key;
  const data = await readJSON(endpoint(BSKY,'app.bsky.feed.getPosts',{uris:uri}), signal);
  const p = data.posts?.find(post => post.uri === uri);
  if (!p || restricted(p.labels) || restricted(p.author?.labels)) return base;
  const embed = p.embed?.media || p.embed;
  const images = (embed?.images || []).map(i=>({url:web(i.fullsize || i.thumb),alt:small(i.alt,1500)})).filter(i=>i.url);
  const playlist = web(embed?.playlist);
  const media = embed?.$type==='app.bsky.embed.video#view' && /^https:\/\/video\.bsky\.app\//.test(playlist)
    ? {kind:'hls',url:playlist} : undefined;
  const text = small(p.record?.text, 3000);
  return {...base, atUri:uri, url:sourcePage(uri), title:small(text.split('\n')[0] || embed?.external?.title || base.title,120),
    media, author:small(p.author?.displayName || p.author?.handle || did,180), handle:small(p.author?.handle,180), text,
    image:images[0]?.url || web(embed?.thumbnail || embed?.external?.thumb), images, alt:images[0]?.alt || small(embed?.alt), sourceStatus:'resolved'};
}
async function blobURL(repo, cid, signal) {
  if (typeof cid !== 'string' || !/^[a-z0-9]+$/i.test(cid)) return '';
  let location = '';
  if (/^did:plc:[a-z2-7]{24}$/.test(repo)) location = 'https://plc.directory/' + repo;
  else if (repo.startsWith('did:web:')) {
    const segments = repo.slice(8).split(':');
    location = web('https://' + segments[0] + '/' + (segments.length === 1 ? '.well-known' : segments.slice(1).map(encodeURIComponent).join('/')) + '/did.json');
  }
  if (!location) return '';
  try {
    const identity = await readJSON(location, signal);
    const authority = web(identity.service?.find(s => s.type === 'AtprotoPersonalDataServer')?.serviceEndpoint);
    return authority ? endpoint(authority.replace(/\/$/, '') + '/xrpc/', 'com.atproto.sync.getBlob', {did:repo,cid}) : '';
  } catch { return ''; }
}

async function blurbs(base, signal) {
  const data = await getRecord(base.atUri, signal);
  const record = data?.value;
  const resolved = parts(data?.uri) ? data.uri : base.atUri;
  if (!record || restricted(record.labels)) return base;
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
  const image = web(typeof blob === 'string' ? blob : '') || await blobURL(repo, cid, signal);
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
  const enriched = card && !card.error && (card.title || card.description) ? {...base,title:small(card.title || base.title,180),text:small(card.description),image:web(card.image),sourceStatus:'metadata'} : base;
  const uri = pageUri || card?.associated_record?.uri || card?.at_uri;
  if (parts(uri)?.collection !== DOC) return enriched;
  const article = await resolveRecord(fallbackItem(uri), signal).catch(()=>null);
  const canonical = v=>{const u = new URL(v); return u.origin + u.pathname.replace(/\/$/,'')};
  if (article?.sourceStatus !== 'resolved' || canonical(article.url) !== canonical(base.url)) return enriched;
  return {...article,url:base.url,image:article.image || enriched.image};
}

export async function resolveItem(input) {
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
  } catch { return base; }
  finally { clearTimeout(timeout); }
}
