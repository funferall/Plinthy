// Plinthy keeps no blocklist of its own. Posts and media carry Bluesky's moderation labels (see
// resolver.js), and a curator whose account Bluesky has taken down or hidden has their exhibitions
// hidden here too.
const APPVIEW = 'https://public.api.bsky.app/xrpc/';
const HIDDEN = new Set(['!hide','!takedown','!suspend']);
const curators = new Map();

// True when Bluesky has taken the curator's account down or hidden it.
export function curatorHidden(did) {
  if (!curators.has(did)) {
    if (curators.size >= 300) curators.delete(curators.keys().next().value);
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

export function editionBlocked(key) {
  return curatorHidden(String(key).split('~')[0]);
}
