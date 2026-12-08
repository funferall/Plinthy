// Plinthy's moderation: a site blocklist (accounts, records, editions, draft links) kept by the
// site owner, plus Bluesky's own account moderation for curators.
const APPVIEW = 'https://public.api.bsky.app/xrpc/';
const HIDDEN = new Set(['!hide','!takedown','!suspend']);
let list, loadedAt = 0;
const curators = new Map();

export function blocklist() {
  if (!list || Date.now() - loadedAt > 300000) {
    loadedAt = Date.now();
    list = fetch('/api/blocklist', {signal:AbortSignal.timeout(5000)})
      .then(r => r.ok ? r.json() : {}).catch(() => ({}))
      .then(d => ({dids:new Set(d.dids || []), records:new Set(d.records || []), editions:new Set(d.editions || []), drafts:new Set(d.drafts || []), stops:new Set(d.stops || [])}));
  }
  return list;
}

export function uriBlocked(b, uri) {
  const did = /^at:\/\/(did:[^/]+)\//.exec(uri || '')?.[1];
  return Boolean(did && b.dids.has(did)) || b.records.has(uri);
}

// Removes works, and quoted posts, by blocked accounts or blocked records.
export async function moderateItem(item) {
  const b = await blocklist();
  if (item.atUri && uriBlocked(b, item.atUri)) {
    return {kind:item.kind, title:'', author:'', url:'', text:'', image:'', alt:'', atUri:item.atUri, sourceStatus:'removed'};
  }
  const quote = item.post?.quote;
  if (quote?.uri && (uriBlocked(b, quote.uri) || (quote.author?.did && b.dids.has(quote.author.did)))) {
    const out = {...item, post:{...item.post, quote:{status:'removed', url:''}}};
    if (quote.promoted) Object.assign(out, {images:[], media:undefined, image:'', alt:''});
    return out;
  }
  return item;
}

// True when Bluesky has taken the curator's account down or hidden it.
function curatorHidden(did) {
  if (!curators.has(did)) {
    curators.set(did, fetch(APPVIEW + 'app.bsky.actor.getProfile?' + new URLSearchParams({actor:did}), {credentials:'omit', signal:AbortSignal.timeout(5000)})
      .then(async r => {
        if (r.ok) return (await r.json()).labels?.some(l => HIDDEN.has(l?.val)) || false;
        const body = await r.json().catch(() => ({}));
        return /Takedown|Suspended/i.test(body.error || '') || /suspended|taken down/i.test(body.message || '');
      })
      .catch(() => false));
  }
  return curators.get(did);
}

export async function editionBlocked(key) {
  const did = String(key).split('~')[0];
  const b = await blocklist();
  return b.editions.has(key) || b.dids.has(did) || await curatorHidden(did);
}

export async function draftBlocked(token) {
  const b = await blocklist();
  if (!b.drafts.size) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return b.drafts.has(Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join(''));
}
