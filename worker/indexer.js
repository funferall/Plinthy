// Plinthy's backlink index. Three ways in, all of which re-read the record from its owner's PDS:
//  1. /api/notify right after a curator publishes from the site,
//  2. a 5-minute cron that catches up on Jetstream (creates, updates and deletes from any app),
//  3. a daily cron that reconciles every known curator's repo (and backfills from the relay).
import {COLLECTIONS, UA, Gone, SUBJECT, DID, RKEY, getJSON, getRecord, listRecords, isEdition} from './atproto.js';

const JETSTREAMS = ['https://jetstream2.us-east.bsky.network/subscribe','https://jetstream1.us-east.bsky.network/subscribe'];
const RELAY = 'https://relay1.us-east.bsky.network/xrpc/';
const ROWS_PER_INSERT = 30; // 3 bound parameters per row, D1 allows 100 per statement

export async function getState(env, key) {
  return (await env.DB.prepare('SELECT value FROM state WHERE key = ?').bind(key).first())?.value ?? null;
}
async function setState(env, key, value) {
  await env.DB.prepare('INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, String(value)).run();
}

function refsOf(edition) {
  const refs = new Map();
  edition.stops.forEach((stop, n) => {
    for (const item of Array.isArray(stop?.items) ? stop.items : []) {
      const subject = item?.sourceRef;
      if (typeof subject === 'string' && subject.length < 600 && SUBJECT.test(subject) && !refs.has(subject)) refs.set(subject, n);
    }
  });
  return [...refs].slice(0, 4000);
}

export async function indexEdition(env, did, collection, rkey, value) {
  const uri = `at://${did}/${collection}/${rkey}`;
  if (!isEdition(value, collection)) return deleteEdition(env, uri);
  const created = Date.parse(value.createdAt) ? new Date(value.createdAt).toISOString() : new Date().toISOString();
  const title = String(value.edition.title).trim().slice(0, 140) || 'Untitled exhibition';
  const statements = [
    env.DB.prepare('DELETE FROM refs WHERE edition_uri = ?').bind(uri),
    env.DB.prepare(`INSERT INTO editions (uri, did, collection, rkey, title, created_at, indexed_at, listed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(uri) DO UPDATE SET title = excluded.title, created_at = excluded.created_at, indexed_at = excluded.indexed_at, listed = excluded.listed`)
      .bind(uri, did, collection, rkey, title, created, new Date().toISOString(), value.directoryListed === true ? 1 : 0),
  ];
  const refs = refsOf(value.edition);
  for (let i = 0; i < refs.length; i += ROWS_PER_INSERT) {
    const chunk = refs.slice(i, i + ROWS_PER_INSERT);
    statements.push(env.DB.prepare('INSERT OR IGNORE INTO refs (subject, edition_uri, stop) VALUES ' + chunk.map(() => '(?, ?, ?)').join(', '))
      .bind(...chunk.flatMap(([subject, stop]) => [subject, uri, stop])));
  }
  await env.DB.batch(statements);
  return {uri, refs:refs.length};
}

export async function deleteEdition(env, uri) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM refs WHERE edition_uri = ?').bind(uri),
    env.DB.prepare('DELETE FROM editions WHERE uri = ?').bind(uri),
  ]);
  return {uri, deleted:true};
}

// Re-read one record from its PDS and bring the index in line with it.
export async function refresh(env, did, collection, rkey) {
  if (!DID.test(did) || !COLLECTIONS.includes(collection) || !RKEY.test(rkey)) throw new Error('Invalid record');
  const value = await getRecord(did, collection, rkey);
  return value ? indexEdition(env, did, collection, rkey, value) : deleteEdition(env, `at://${did}/${collection}/${rkey}`);
}

// Read Jetstream from the saved cursor until it reaches "now". Account and identity events are
// sent to every subscriber regardless of wantedCollections, so they double as a clock.
export async function syncJetstream(env) {
  const startUs = Date.now() * 1000;
  const saved = Number(await getState(env, 'jetstream_cursor'));
  const cursor = Number.isFinite(saved) && saved > 0 ? saved - 5_000_000 : startUs - 3_600_000_000;
  let socket, lastError;
  for (const base of JETSTREAMS) {
    const url = new URL(base);
    for (const c of COLLECTIONS) url.searchParams.append('wantedCollections', c);
    url.searchParams.set('cursor', String(cursor));
    try {
      const res = await fetch(url, {headers:{Upgrade:'websocket', 'user-agent':UA}});
      if (res.webSocket) { socket = res.webSocket; break; }
      lastError = new Error('Jetstream refused the connection: ' + res.status);
    } catch (error) { lastError = error; }
  }
  if (!socket) throw lastError;
  socket.accept();
  const commits = new Map();
  let latest = 0, seen = 0, caughtUp = false;
  await new Promise(resolve => {
    const finish = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(finish, 25_000);
    socket.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data)); } catch { return; }
      seen++;
      if (Number.isFinite(message.time_us)) latest = Math.max(latest, message.time_us);
      const commit = message.kind === 'commit' && message.commit;
      if (commit && COLLECTIONS.includes(commit.collection)) {
        commits.set(`${message.did} ${commit.collection} ${commit.rkey}`, {did:message.did, collection:commit.collection, rkey:commit.rkey});
      }
      if (latest >= startUs - 2_000_000) { caughtUp = true; finish(); }
    });
    socket.addEventListener('close', finish);
    socket.addEventListener('error', finish);
  });
  try { socket.close(1000, 'done'); } catch {}
  let indexed = 0, failed = 0;
  for (const {did, collection, rkey} of commits.values()) {
    try { await refresh(env, did, collection, rkey); indexed++; }
    catch (error) { failed++; console.warn('index failed', did, collection, rkey, String(error)); }
  }
  // Only move the cursor past events we have processed. If a refresh failed, retry the window next time.
  if (latest && !failed) await setState(env, 'jetstream_cursor', latest);
  return {events:seen, commits:commits.size, indexed, failed, caughtUp, lagSeconds: latest ? Math.round((startUs - latest) / 1e6) : null};
}

async function reposWithCollection(collection, budget) {
  const dids = new Set();
  let cursor;
  do {
    const params = new URLSearchParams({collection, limit:'1000'});
    if (cursor) params.set('cursor', cursor);
    const data = await getJSON(RELAY + 'com.atproto.sync.listReposByCollection?' + params);
    budget.left--;
    for (const repo of data.repos || []) if (DID.test(repo.did)) dids.add(repo.did);
    cursor = data.repos?.length ? data.cursor : undefined;
  } while (cursor && budget.left > 0);
  return dids;
}

// Daily: every repo the relay knows holds our collections, plus every curator already indexed.
export async function reconcile(env) {
  const budget = {left:800};
  const dids = new Set();
  for (const collection of COLLECTIONS) for (const did of await reposWithCollection(collection, budget)) dids.add(did);
  const known = await env.DB.prepare('SELECT DISTINCT did FROM editions').all();
  for (const row of known.results || []) dids.add(row.did);
  let indexed = 0, removed = 0, skipped = 0;
  for (const did of dids) {
    if (budget.left < 10) { skipped++; continue; }
    for (const collection of COLLECTIONS) {
      const present = new Set();
      try {
        budget.left -= 2;
        for await (const record of listRecords(did, collection)) {
          const rkey = record.uri.split('/').pop();
          if (!RKEY.test(rkey)) continue;
          present.add(rkey);
          await indexEdition(env, did, collection, rkey, record.value);
          indexed++;
        }
      } catch (error) {
        if (!(error instanceof Gone)) { skipped++; console.warn('reconcile skipped', did, String(error)); continue; }
      }
      const rows = await env.DB.prepare('SELECT uri, rkey FROM editions WHERE did = ? AND collection = ?').bind(did, collection).all();
      for (const row of rows.results || []) if (!present.has(row.rkey)) { await deleteEdition(env, row.uri); removed++; }
    }
  }
  await setState(env, 'reconciled_at', new Date().toISOString());
  return {repos:dids.size, indexed, removed, skipped};
}

export async function backlinks(env, subject) {
  const rows = await env.DB.prepare(`SELECT e.did, e.collection, e.rkey, e.title, r.stop FROM refs r JOIN editions e ON e.uri = r.edition_uri
    WHERE r.subject = ? AND e.listed = 1
      AND e.did || '~' || e.rkey || '/' || (r.stop + 1) NOT IN (SELECT target FROM blocks WHERE kind = 'stop')
      AND e.did NOT IN (SELECT target FROM blocks WHERE kind = 'did')
      AND e.did || '~' || e.rkey NOT IN (SELECT target FROM blocks WHERE kind = 'edition')
    ORDER BY e.created_at DESC LIMIT 24`).bind(subject).all();
  return rows.results || [];
}

// Page by date and URI so equal timestamps have a stable order.
export async function directory(env, before, uri) {
  const rows = (await env.DB.prepare(`SELECT uri,did,rkey,title,created_at FROM editions
    WHERE listed=1 AND (created_at,uri)<(?,?)
    AND did NOT IN (SELECT target FROM blocks WHERE kind='did')
    AND did || '~' || rkey NOT IN (SELECT target FROM blocks WHERE kind='edition')
    ORDER BY created_at DESC,uri DESC LIMIT 25`).bind(before || 'z',uri || '').all()).results || [];
  const last=rows[23];
  return {editions:rows.slice(0,24),next:rows.length>24?{before:last.created_at,uri:last.uri}:null};
}
