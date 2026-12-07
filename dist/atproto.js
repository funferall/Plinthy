// Direct ATProto reads. Identity comes from plc.directory (or a did:web host),
// records come from the owner's own PDS. No third-party record cache is involved.
const APPVIEW = 'https://public.api.bsky.app/xrpc/';
export const AT_URI = /^at:\/\/([^/?#\s]+)\/([A-Za-z][\w.-]*\.[\w.-]+)\/([\w.~:-]+)$/;
const GONE = new Set(['RecordNotFound','RepoNotFound','RepoDeactivated','RepoTakendown','RepoSuspended','AccountDeactivated','AccountTakedown']);
const pdsCache = new Map();
const didCache = new Map();

function remember(map, key, task) {
  if (map.size >= 200) map.delete(map.keys().next().value);
  map.set(key, task);
  task.catch(() => map.delete(key));
  return task;
}

export function gone(message = 'Record is no longer available') {
  return Object.assign(Error(message), {gone:true});
}

async function readJSON(url, signal) {
  const res = await fetch(url, {signal, credentials:'omit', referrerPolicy:'no-referrer'});
  if (res.ok) return res.json();
  let body = {};
  try { body = await res.json(); } catch {}
  if (GONE.has(body.error)) throw gone();
  throw Object.assign(Error('Lookup failed'), {status:res.status});
}

function httpsOrigin(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.origin;
  } catch { return ''; }
}

export function didDocumentUrl(did) {
  if (/^did:plc:[a-z2-7]{24}$/.test(did)) return 'https://plc.directory/' + did;
  const web = /^did:web:([a-zA-Z0-9.-]+)$/.exec(did);
  if (web) return 'https://' + web[1] + '/.well-known/did.json';
  return '';
}

export function resolveDid(repo, signal) {
  if (repo.startsWith('did:')) return Promise.resolve(repo);
  const handle = repo.toLowerCase();
  if (!didCache.has(handle)) {
    remember(didCache, handle, readJSON(APPVIEW + 'com.atproto.identity.resolveHandle?' + new URLSearchParams({handle}), signal)
      .then(data => {
        if (!/^did:(plc|web):/.test(data?.did || '')) throw Error('Handle did not resolve');
        return data.did;
      }));
  }
  return didCache.get(handle);
}

export function pdsFor(did, signal) {
  if (!pdsCache.has(did)) {
    const location = didDocumentUrl(did);
    if (!location) return Promise.reject(Error('Unsupported DID'));
    remember(pdsCache, did, readJSON(location, signal).then(doc => {
      if (doc?.id !== did) throw Error('DID document mismatch');
      const service = (doc.service || []).find(s => s.id === '#atproto_pds' || s.id === did + '#atproto_pds' || s.type === 'AtprotoPersonalDataServer');
      const origin = httpsOrigin(service?.serviceEndpoint);
      if (!origin) throw Error('No PDS for this account');
      return origin;
    }));
  }
  return pdsCache.get(did);
}

// Returns {uri, cid, value} with the repo normalised to a DID. Throws an error with gone:true
// when the record or its account no longer exists.
export async function getRecord(uri, signal) {
  const match = AT_URI.exec(uri || '');
  if (!match) throw Error('Invalid AT URI');
  const [, repo, collection, rkey] = match;
  const did = await resolveDid(repo, signal);
  const pds = await pdsFor(did, signal);
  return readJSON(pds + '/xrpc/com.atproto.repo.getRecord?' + new URLSearchParams({repo:did, collection, rkey}), signal);
}

export async function blobUrl(did, cid, signal) {
  if (typeof cid !== 'string' || !/^[a-z0-9]+$/i.test(cid)) return '';
  try {
    const pds = await pdsFor(did, signal);
    return pds + '/xrpc/com.atproto.sync.getBlob?' + new URLSearchParams({did, cid});
  } catch { return ''; }
}
