// Server-side moderation: the site blocklist in D1, Bluesky's account moderation for curators,
// and the admin API that edits the blocklist (Bearer ADMIN_TOKEN, a Worker secret).
import {APPVIEW, UA, DID, SUBJECT} from './atproto.js';

const KINDS = {
  did: v => DID.test(v),
  record: v => SUBJECT.test(v) && v.length < 600,
  edition: v => /^did:[a-z]+:[a-zA-Z0-9.:%-]+~[a-zA-Z0-9._-]{1,120}$/.test(v) && DID.test(v.split('~')[0]),
  stop: v => {const [key,n,...rest]=v.split('/');return !rest.length && KINDS.edition(key) && /^(?:[1-9]|[1-7]\d|80)$/.test(n)},
  draft: v => /^[0-9a-f]{64}$/.test(v),
};
const HIDDEN = new Set(['!hide', '!takedown', '!suspend']);
let cached, cachedAt = 0;
const curators = new Map();

export async function blocks(env) {
  if (!cached || Date.now() - cachedAt > 30_000) {
    const rows = (await env.DB.prepare('SELECT target, kind FROM blocks').all()).results || [];
    const by = {did:new Set(), record:new Set(), edition:new Set(), draft:new Set(), stop:new Set()};
    for (const row of rows) by[row.kind]?.add(row.target);
    cached = by;
    cachedAt = Date.now();
  }
  return cached;
}

export async function publicBlocklist(env) {
  const b = await blocks(env);
  return {dids:[...b.did], records:[...b.record], editions:[...b.edition], drafts:[...b.draft], stops:[...b.stop]};
}

export async function curatorHidden(did) {
  const hit = curators.get(did);
  if (hit && hit.at > Date.now() - 10 * 60_000) return hit.hidden;
  let hidden = false;
  try {
    const res = await fetch(APPVIEW + 'app.bsky.actor.getProfile?' + new URLSearchParams({actor:did}), {headers:{'user-agent':UA}, signal:AbortSignal.timeout(5000)});
    if (res.ok) hidden = ((await res.json()).labels || []).some(l => HIDDEN.has(l?.val));
    else {
      const body = await res.json().catch(() => ({}));
      hidden = /Takedown|Suspended/i.test(body.error || '') || /suspended|taken down/i.test(body.message || '');
    }
  } catch {}
  if (curators.size > 500) curators.clear();
  curators.set(did, {hidden, at:Date.now()});
  return hidden;
}

export async function editionBlocked(env, did, rkey) {
  const b = await blocks(env);
  return b.edition.has(did + '~' + rkey) || b.did.has(did) || await curatorHidden(did);
}

export function refBlocked(b, uri) {
  const did = /^at:\/\/(did:[^/]+)\//.exec(uri || '')?.[1];
  return Boolean(did && b.did.has(did)) || b.record.has(uri);
}

async function authorized(request, env) {
  const given = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_TOKEN || !given) return false;
  const digest = v => crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return crypto.subtle.timingSafeEqual(await digest(given), await digest(env.ADMIN_TOKEN));
}

export async function admin(request, env, json) {
  if (!(await authorized(request, env))) return json({error:'Unauthorized'}, 401);
  if (request.method === 'GET') {
    const rows = await env.DB.prepare('SELECT target, kind, reason, created_at FROM blocks ORDER BY created_at DESC').all();
    return json({blocks: rows.results || []});
  }
  let body = {};
  try { body = await request.json(); } catch { return json({error:'Invalid JSON'}, 400); }
  const {target, kind, reason = ''} = body;
  if (request.method === 'DELETE') {
    const result = await env.DB.prepare('DELETE FROM blocks WHERE target = ?').bind(String(target || '')).run();
    cached = undefined;
    return json({removed: result.meta?.changes || 0});
  }
  if (request.method === 'POST') {
    if (!KINDS[kind]?.(String(target || ''))) return json({error:'Expected kind did, record, edition, stop or draft with a matching target'}, 400);
    await env.DB.prepare(`INSERT INTO blocks (target, kind, reason, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(target) DO UPDATE SET kind = excluded.kind, reason = excluded.reason`)
      .bind(target, kind, String(reason).slice(0, 500), new Date().toISOString()).run();
    cached = undefined;
    return json({blocked:{target, kind}});
  }
  return json({error:'Method not allowed'}, 405);
}
