// Server-side ATProto reads: identity from plc.directory or did:web, records from the owner's PDS.
export const COLLECTION = 'party.funferall.plinthy.exhibition';
export const COLLECTIONS = [COLLECTION, 'site.chatgpt.funferall.plinthy.exhibition', 'site.chatgpt.funferall.vitrine-simcluster.exhibition'];
export const APPVIEW = 'https://public.api.bsky.app/xrpc/';
export const UA = 'Plinthy/1.0 (+https://plinthy.funferall.party)';
const GONE = new Set(['RecordNotFound','RepoNotFound','RepoDeactivated','RepoTakendown','RepoSuspended','AccountDeactivated','AccountTakedown']);
export const DID = /^did:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9.-]+)$/;
export const RKEY = /^[a-zA-Z0-9._:~-]{1,512}$/;
export const SUBJECT = /^at:\/\/did:[a-z]+:[a-zA-Z0-9._:%-]+\/[a-zA-Z][\w.-]*\.[\w.-]+\/[\w.~:-]+$/;

export class Gone extends Error {}

const pdsCache = new Map();

export async function getJSON(url, init = {}) {
  const res = await fetch(url, {...init, headers:{'user-agent':UA, accept:'application/json', ...(init.headers || {})}, signal:init.signal || AbortSignal.timeout(8000)});
  if (res.ok) return res.json();
  let body = {};
  try { body = await res.json(); } catch {}
  if (GONE.has(body.error) || res.status === 404 && /plc\.directory/.test(url)) throw new Gone(body.error || 'Not found');
  throw new Error(`${res.status} from ${new URL(url).host}`);
}

function didDocumentUrl(did) {
  if (did.startsWith('did:plc:')) return 'https://plc.directory/' + did;
  return 'https://' + did.slice(8) + '/.well-known/did.json';
}

export async function pdsFor(did) {
  if (!DID.test(did)) throw new Error('Unsupported DID');
  const hit = pdsCache.get(did);
  if (hit && hit.at > Date.now() - 10 * 60_000) return hit.pds;
  const doc = await getJSON(didDocumentUrl(did));
  if (doc?.id !== did) throw new Error('DID document mismatch');
  const service = (doc.service || []).find(s => s.id === '#atproto_pds' || s.id === did + '#atproto_pds');
  const url = new URL(service?.serviceEndpoint || 'invalid:');
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('No usable PDS');
  if (pdsCache.size > 500) pdsCache.clear();
  pdsCache.set(did, {pds:url.origin, at:Date.now()});
  return url.origin;
}

// Returns the record value, or null when the record or its repo no longer exists.
export async function getRecord(did, collection, rkey) {
  const pds = await pdsFor(did);
  try {
    const data = await getJSON(pds + '/xrpc/com.atproto.repo.getRecord?' + new URLSearchParams({repo:did, collection, rkey}));
    if (data.uri !== `at://${did}/${collection}/${rkey}`) throw new Error('Record URI mismatch');
    return data.value;
  } catch (error) {
    if (error instanceof Gone) return null;
    throw error;
  }
}

export async function* listRecords(did, collection) {
  const pds = await pdsFor(did);
  let cursor;
  do {
    const params = new URLSearchParams({repo:did, collection, limit:'100'});
    if (cursor) params.set('cursor', cursor);
    const data = await getJSON(pds + '/xrpc/com.atproto.repo.listRecords?' + params);
    for (const record of data.records || []) yield record;
    cursor = data.records?.length ? data.cursor : undefined;
  } while (cursor);
}

export function isEdition(value, collection) {
  const edition = value?.edition;
  return value?.$type === collection && edition?.v === 3 && typeof edition.title === 'string'
    && Array.isArray(edition.stops) && edition.stops.length > 0 && edition.stops.length <= 80;
}

// Accepts "did~rkey" and returns the first collection that holds it.
export async function findEdition(key) {
  const match = /^(did:[a-z]+:[a-zA-Z0-9.:%-]+)~([a-zA-Z0-9._-]{1,120})$/.exec(key || '');
  if (!match || !DID.test(match[1])) return null;
  const [, did, rkey] = match;
  for (const collection of COLLECTIONS) {
    const value = await getRecord(did, collection, rkey);
    if (value && isEdition(value, collection)) return {did, rkey, collection, value};
  }
  return null;
}
