// Discovery without a Plinthy server: which exhibitions show a work, and the Open Directory.
//
// Exhibitions live only in their curators' repos. To find them, Plinthy asks Constellation
// (microcosm.blue's public backlink index) which exhibition records link to a target, then reads
// each record from its owner's PDS and checks it there, because a backlink index can lag behind
// an opt-out, an edit or a deletion. If Constellation is unavailable, Plinthy lists the repos that
// hold exhibition records from the relay and reads them from their PDSes in the browser.
//
// Opening a shared edition link never depends on either: it reads the record from the PDS.
import {pdsFor} from './atproto.js';
import {COLLECTION, READ_COLLECTIONS, getEdition, editionPath} from './editions.js';
import {curatorHidden} from './moderation.js';

const CONSTELLATION = 'https://constellation.microcosm.blue';
const RELAY = 'https://relay1.us-east.bsky.network';
// A curator lists an edition by linking it to this address (the record's `directory` field).
// The link is the consent: Constellation can find it, and any app can write the same field.
export const DIRECTORY_LINK = 'https://plinthy.funferall.party/directory';
const PAGE = 12;
const RELATED_MAX = 12;

async function getJSON(url, timeout = 6500) {
  const res = await fetch(url, {credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(timeout)});
  if (!res.ok) throw Object.assign(Error('Lookup failed'), {status:res.status});
  return res.json();
}

// Records of `collection` whose `path` links to `target`, newest first.
async function backlinks(target, collection, path, cursor, limit = PAGE) {
  const params = new URLSearchParams({target, collection, path, limit:String(limit)});
  if (cursor) params.set('cursor', cursor);
  const data = await getJSON(CONSTELLATION + '/links?' + params);
  const rows = (data.linking_records || []).filter(r => /^did:(plc|web):/.test(r?.did || '') && /^[\w.~:-]{1,512}$/.test(r?.rkey || ''));
  return {rows:rows.map(r => ({did:r.did, collection, rkey:r.rkey})), cursor:data.cursor || null};
}

// ---- Fallback: every exhibition, read from the relay's repo list and each curator's PDS ----
let scan, scannedAt = 0;
async function listRecords(did, collection) {
  const pds = await pdsFor(did, AbortSignal.timeout(6500));
  const out = [];
  let cursor;
  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({repo:did, collection, limit:'100'});
    if (cursor) params.set('cursor', cursor);
    const data = await getJSON(pds + '/xrpc/com.atproto.repo.listRecords?' + params);
    for (const r of data.records || []) out.push({did, collection, rkey:r.uri.split('/').pop(), cid:r.cid, value:r.value});
    cursor = data.cursor;
    if (!cursor || !(data.records || []).length) break;
  }
  return out;
}
async function scanAll() {
  const repos = [];
  for (const collection of READ_COLLECTIONS) {
    let cursor;
    for (let page = 0; page < 5; page++) {
      const params = new URLSearchParams({collection, limit:'500'});
      if (cursor) params.set('cursor', cursor);
      const data = await getJSON(RELAY + '/xrpc/com.atproto.sync.listReposByCollection?' + params, 10000);
      for (const r of data.repos || []) if (/^did:(plc|web):/.test(r.did)) repos.push({did:r.did, collection});
      cursor = data.cursor;
      if (!cursor) break;
    }
  }
  // Read up to 300 repos, six at a time. A repo that can't be read is skipped.
  const queue = repos.slice(0, 300), records = [];
  await Promise.all(Array.from({length:6}, async () => {
    while (queue.length) {
      const {did, collection} = queue.shift();
      try { records.push(...await listRecords(did, collection)); } catch {}
    }
  }));
  return records.filter(r => r.value?.edition?.v === 3)
    .sort((a, b) => String(b.value.createdAt || '').localeCompare(String(a.value.createdAt || '')));
}
function everything() {
  if (!scan || Date.now() - scannedAt > 300000) {
    scannedAt = Date.now();
    scan = scanAll().catch(error => { scan = undefined; throw error; });
  }
  return scan;
}

// Read each found record from its owner's PDS; drop it if it's gone, its curator is hidden by
// Bluesky, or the check fails.
async function confirm(rows, check) {
  const found = await Promise.all(rows.map(async row => {
    try {
      const key = row.did + '~' + row.rkey;
      const value = row.value || await getEdition(key, row.collection);
      if (!check(value) || await curatorHidden(row.did)) return null;
      return {...row, key, value};
    } catch { return null; }
  }));
  return found.filter(Boolean);
}

// ---- Also exhibited in ----
const related = new Map();
const refsOf = value => [...(Array.isArray(value?.sourceRefs) ? value.sourceRefs : []),
  ...(value?.edition?.stops || []).flatMap(s => (s.items || []).map(i => i.sourceRef))];

async function findRelated(subject) {
  let rows;
  try {
    const pages = await Promise.all(READ_COLLECTIONS.map(c => backlinks(subject, c, '.sourceRefs[]', null, 25)));
    const seen = new Set();
    rows = pages.flatMap(p => p.rows).filter(r => { const k = r.did + '~' + r.rkey; if (seen.has(k)) return false; seen.add(k); return true; });
  } catch {
    rows = (await everything()).filter(r => refsOf(r.value).includes(subject));
  }
  const editions = await confirm(rows.slice(0, RELATED_MAX * 2), value => refsOf(value).includes(subject));
  return editions.slice(0, RELATED_MAX).map(e => {
    const stop = e.value.edition.stops.findIndex(s => (s.items || []).some(i => i.sourceRef === subject));
    return {key:e.key, title:String(e.value.edition.title || 'Exhibition').slice(0, 140),
      url:editionPath(e.did, e.rkey, stop >= 0 ? stop : undefined)};
  });
}

// Other published editions that exhibit the same source record.
export function relatedEditions(subject) {
  if (!/^at:\/\/did:/.test(subject || '') || subject.length > 600) return Promise.resolve([]);
  if (!related.has(subject)) {
    if (related.size >= 100) related.delete(related.keys().next().value);
    related.set(subject, findRelated(subject).catch(() => { related.delete(subject); return []; }));
  }
  return related.get(subject);
}

// ---- The Open Directory ----
export const listedIn = value => value?.directory === DIRECTORY_LINK;

// One page of listed editions, newest first. `state` is the previous page's `next` (or null).
export async function directoryPage(state) {
  if (!state?.fallback) {
    try {
      const page = await backlinks(DIRECTORY_LINK, COLLECTION, '.directory', state?.cursor);
      const editions = await confirm(page.rows, listedIn);
      return {editions, next:page.cursor ? {cursor:page.cursor} : null};
    } catch (error) {
      if (state?.cursor) throw error;
    }
  }
  const all = (await everything()).filter(r => r.collection === COLLECTION && listedIn(r.value));
  const offset = state?.offset || 0;
  const editions = await confirm(all.slice(offset, offset + PAGE), listedIn);
  return {editions, next:offset + PAGE < all.length ? {fallback:true, offset:offset + PAGE} : null, fallback:true};
}

// ---- My exhibitions: everything in one account's repo, read from its PDS ----
export async function myEditions(did) {
  const lists = await Promise.all(READ_COLLECTIONS.map(c => listRecords(did, c).catch(error => { if (c === COLLECTION) throw error; return []; })));
  return lists.flat().filter(r => r.value?.edition)
    .sort((a, b) => String(b.value.createdAt || '').localeCompare(String(a.value.createdAt || '')));
}
