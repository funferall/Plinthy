import {COLLECTIONS, DID, RKEY, SUBJECT, UA, findEdition} from './atproto.js';
import {refresh, syncJetstream, reconcile, directory, backlinks, getState} from './indexer.js';
import {renderCard, leadImage} from './og.js';
import {parseSpec, resolveSpec} from './cards.js';
import {blocks, publicBlocklist, editionBlocked, curatorHidden, admin} from './moderation.js';

const DAILY = '17 4 * * *';
const CARD_VERSION = '1';

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {status, headers:{'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', ...headers}});
}

function stopParam(url, edition) {
  const n = Number(url.searchParams.get('s'));
  return Number.isInteger(n) && n >= 1 && n <= edition.stops.length ? n - 1 : undefined;
}

// Edition records are immutable (their rkey is a content hash) but can be deleted, so cache briefly.
async function cachedEdition(origin, key, ctx) {
  const cacheKey = new Request(`${origin}/__cache/edition/${encodeURIComponent(key)}`);
  const hit = await caches.default.match(cacheKey);
  if (hit) return hit.json();
  const found = await findEdition(key);
  ctx.waitUntil(caches.default.put(cacheKey, new Response(JSON.stringify(found), {headers:{'cache-control':`public, max-age=${found ? 600 : 60}`}})));
  return found;
}

function describe(found, stopIndex) {
  const edition = found.value.edition;
  const stop = stopIndex === undefined ? undefined : edition.stops[stopIndex];
  const curator = String(edition.curator || '').trim();
  const count = edition.stops.length + (edition.stops.length === 1 ? ' stop' : ' stops');
  return {
    edition, stop, curator,
    title: stop ? String(stop.title || 'Stop ' + (stopIndex + 1)) : String(edition.title || 'Untitled exhibition'),
    description: String((stop ? stop.note : edition.description) || (curator ? `An exhibition curated by ${curator} on Plinthy.` : 'An exhibition on Plinthy.')).slice(0, 300),
    label: stop ? `Stop ${String(stopIndex + 1).padStart(2, '0')} / ${String(edition.stops.length).padStart(2, '0')}` : `Exhibition · ${count}`,
    context: stop ? String(edition.title || '') : '',
    footer: [curator && `Curated by ${curator}`, 'plinthy.funferall.party'].filter(Boolean).join('   ·   '),
  };
}

function setContent(value) {
  return {element(el) { el.setAttribute('content', value); }};
}

async function exampleRecord(env, origin, id) {
  if (!/^[a-z0-9-]{1,40}$/.test(id || '')) return null;
  const asset = await env.ASSETS.fetch(new Request(origin + '/examples/' + id + '.json'));
  return asset.ok ? {value: await asset.json()} : null;
}

async function page(request, env, ctx, url) {
  const res = await env.ASSETS.fetch(request);
  const key = url.searchParams.get('e'), example = url.searchParams.get('x');
  if (!(key || example) || !res.ok || !(res.headers.get('content-type') || '').includes('text/html')) return res;
  let found;
  try { found = key ? await cachedEdition(url.origin, key, ctx) : await exampleRecord(env, url.origin, example); }
  catch (error) { console.warn('edition lookup failed', key || example, String(error)); }
  if (!found) return res;
  // Blocked exhibitions get the generic page tags: no title, description or card on this domain.
  if (key && await editionBlocked(env, found.did, found.rkey)) return res;
  const stopIndex = stopParam(url, found.value.edition);
  if(key && stopIndex!==undefined && (await blocks(env)).stop.has(key+'/'+(stopIndex+1)))return res;
  const info = describe(found, stopIndex);
  // Share tags need absolute https URLs; wrangler dev reports the custom domain as http.
  const site = url.hostname === 'plinthy.funferall.party' ? 'https://plinthy.funferall.party' : url.origin;
  const share = new URL('/', site);
  share.searchParams.set(key ? 'e' : 'x', key || example);
  if (stopIndex !== undefined) share.searchParams.set('s', String(stopIndex + 1));
  // A designed card (?c=) is carried into the share tags of the whole-exhibition link.
  const design = stopIndex === undefined && parseSpec(url.searchParams.get('c')) ? url.searchParams.get('c') : '';
  if (design) share.searchParams.set('c', design);
  const cardPath = key ? `/og/e/${encodeURIComponent(key)}.png` : `/og/x/${example}.png`;
  const image = `${site}${cardPath}?${new URLSearchParams({...(stopIndex !== undefined ? {s:String(stopIndex + 1)} : {}), ...(design ? {c:design} : {}), v:CARD_VERSION})}`;
  const title = info.stop ? `${info.title} — ${info.edition.title}` : info.title;
  const out = new HTMLRewriter()
    .on('title', {element(el) { el.setInnerContent(title + ' · Plinthy'); }})
    .on('meta[name="description"]', setContent(info.description))
    .on('meta[property="og:type"]', setContent('article'))
    .on('meta[property="og:title"]', setContent(title))
    .on('meta[property="og:description"]', setContent(info.description))
    .on('meta[property="og:url"]', setContent(share.href.replace(/%3A/gi, ':')))
    .on('meta[property="og:image"]', setContent(image))
    .transform(res);
  const headers = new Headers(out.headers);
  headers.set('cache-control', 'public, max-age=300');
  return new Response(out.body, {status:out.status, headers});
}

async function card(request, env, ctx, url) {
  // Check moderation before the cache, so a blocked exhibition's card stops being served at once.
  const edition = /^\/og\/e\/(did:[a-z]+:[a-zA-Z0-9.:%-]+)~([a-zA-Z0-9._-]{1,120})\.png$/.exec(decodeURIComponent(url.pathname));
  if (edition && await editionBlocked(env, edition[1], edition[2])) return new Response('Not found', {status:404});
  const cacheKey = new Request(url.href);
  const blocked=await blocks(env);
  const key=edition && edition[1]+'~'+edition[2];
  const restricted=key && [...blocked.stop].some(target=>target.startsWith(key+'/'));
  if(restricted && blocked.stop.has(key+'/'+Number(url.searchParams.get('s'))))return new Response('Not found',{status:404});
  const hit = !restricted && await caches.default.match(cacheKey);
  if (hit) return hit;
  // ?c= is a designed card (worker/cards.js); ?plain=1 is the text-only card.
  const spec = url.searchParams.has('plain') ? {layout:'text', images:[]} : parseSpec(url.searchParams.get('c'));
  const plain = spec?.layout === 'text';
  // The designed card for a whole exhibition, or the automatic one.
  const render = async (found, stopIndex) => {
    if(restricted){
      const edition={...found.value.edition,cover:'',stops:found.value.edition.stops.map((s,i)=>
        blocked.stop.has(key+'/'+(i+1))?{title:'Unavailable stop',items:[]}:s)};
      found={...found,value:{...found.value,edition}};
    }
    const info = describe(found, stopIndex);
    if (spec && stopIndex === undefined && !plain) {
      const {images, quote} = await resolveSpec(found.value.edition, spec, await blocks(env));
      return renderCard(env, ctx, url.origin, {...info, layout:spec.layout, images, fit:spec.fit, focus:spec.focus, quote});
    }
    return renderCard(env, ctx, url.origin, {...info, image: plain ? '' : await leadImage(found.value.edition, stopIndex, await blocks(env))});
  };
  let res;
  if (url.pathname === '/og/site.png') {
    res = await renderCard(env, ctx, url.origin, {title:'Exhibitions on the open social web', label:'Curated tours from Bluesky and ATProto', footer:'Walk tours of posts, art and experiments · plinthy.funferall.party'});
  } else if (/^\/og\/x\/[a-z0-9-]+\.png$/.test(url.pathname)) {
    // Bundled example tours (dist/examples/*.json) are full exhibition records too.
    const found = await exampleRecord(env, url.origin, url.pathname.slice(6, -4));
    if (!found) return new Response('Not found', {status:404});
    res = await render(found, stopParam(url, found.value.edition));
  } else {
    const match = /^\/og\/e\/([^/]+)\.png$/.exec(url.pathname);
    const key = match && decodeURIComponent(match[1]);
    const found = key && await cachedEdition(url.origin, key, ctx);
    if (!found) return new Response('Not found', {status:404});
    res = await render(found, stopParam(url, found.value.edition));
  }
  const headers = new Headers(res.headers);
  headers.set('content-type', 'image/png');
  headers.set('cache-control', edition ? 'public, max-age=60' : 'public, max-age=21600');
  const response = new Response(res.body, {status:res.status, headers});
  if (response.ok && !restricted) ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
  return response;
}

// Pass-through for a curator posting a web image to Bluesky from the browser, for hosts that don't
// send CORS headers. Same-origin pages only, images only, nothing cached or stored.
async function imageProxy(request, url) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if ((origin && origin !== url.origin) || (site && site !== 'same-origin')) return json({error:'Forbidden'}, 403);
  let target;
  try { target = new URL(url.searchParams.get('url') || ''); } catch { return json({error:'Expected an image URL'}, 400); }
  if (!/^https?:$/.test(target.protocol) || target.hostname === url.hostname) return json({error:'Expected an image URL'}, 400);
  const res = await fetch(target.href, {headers:{'user-agent':UA, accept:'image/*'}, redirect:'follow', signal:AbortSignal.timeout(10000)}).catch(() => null);
  const type = res?.headers.get('content-type') || '';
  if (!res?.ok || !/^image\/(jpeg|png|gif|webp|avif)\b/.test(type)) return json({error:'Not an image', upstream:res?.status || 0, type:type.slice(0, 60)}, 415);
  if (Number(res.headers.get('content-length') || 0) > 15e6) return json({error:'Image too large'}, 413);
  return new Response(res.body, {headers:{'content-type':type, 'cache-control':'no-store', 'x-content-type-options':'nosniff'}});
}

async function notify(request, env) {
  if (request.method !== 'POST') return json({error:'Method not allowed'}, 405, {allow:'POST'});
  const text = await request.text();
  if (text.length > 2000) return json({error:'Too large'}, 413);
  let uri;
  try { uri = JSON.parse(text).uri; } catch { return json({error:'Invalid JSON'}, 400); }
  const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(typeof uri === 'string' ? uri : '');
  if (!match || !DID.test(match[1]) || !COLLECTIONS.includes(match[2]) || !RKEY.test(match[3])) return json({error:'Expected an exhibition at:// URI'}, 400);
  try {
    return json(await refresh(env, match[1], match[2], match[3]));
  } catch (error) {
    console.warn('notify failed', uri, String(error));
    return json({error:'Could not read the record from its PDS'}, 502);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/directory') {
      const page=await directory(env,url.searchParams.get('before'),url.searchParams.get('uri'));
      const dids=[...new Set(page.editions.map(e=>e.did))];
      const hidden=new Set((await Promise.all(dids.map(async did=>await curatorHidden(did)?did:null))).filter(Boolean));
      return json({...page,editions:page.editions.filter(e=>!hidden.has(e.did))});
    }
    if (url.pathname === '/api/backlinks') {
      const subject = url.searchParams.get('subject') || '';
      if (!SUBJECT.test(subject) || subject.length > 600) return json({error:'Expected an at:// URI with a DID'}, 400);
      return json({editions: await backlinks(env, subject)}, 200, {'cache-control':'public, max-age=60'});
    }
    if (url.pathname === '/api/notify') return notify(request, env);
    if (url.pathname === '/api/image') return imageProxy(request, url);
    if (url.pathname === '/api/blocklist') return json(await publicBlocklist(env), 200, {'cache-control':'public, max-age=60'});
    if (url.pathname === '/api/admin/blocks') return admin(request, env, json);
    if (url.pathname === '/api/status') {
      return json({cursor: await getState(env, 'jetstream_cursor'), reconciledAt: await getState(env, 'reconciled_at'),
        editions: (await env.DB.prepare('SELECT COUNT(*) AS n FROM editions').first())?.n ?? 0});
    }
    if (url.pathname.startsWith('/og/')) {
      try { return await card(request, env, ctx, url); }
      catch (error) {
        console.error('card failed', url.pathname, error?.stack || String(error));
        if (url.pathname === '/og/site.png') return new Response('Card unavailable', {status:503});
        return Response.redirect(url.origin + '/og/site.png', 302);
      }
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return page(request, env, ctx, url);
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env) {
    if (event.cron === DAILY || !(await getState(env, 'reconciled_at'))) {
      console.log('reconcile', JSON.stringify(await reconcile(env)));
    }
    if (event.cron !== DAILY) console.log('jetstream', JSON.stringify(await syncJetstream(env)));
  },
};
