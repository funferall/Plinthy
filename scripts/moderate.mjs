#!/usr/bin/env node
// Plinthy moderation from the command line. Reads ADMIN_TOKEN from ../.env.
//
//   node scripts/moderate.mjs block <link> [reason…]   hide an exhibition, draft link, post or whole account
//   node scripts/moderate.mjs unblock <link>
//   node scripts/moderate.mjs list
//
// <link> can be a Plinthy exhibition link (?e=…), a shared draft link (#/open/…), a bsky.app post or
// profile link, an at:// URI, a DID, or a handle. Add --site=http://127.0.0.1:8787 to target wrangler dev.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const OURS = ['party.funferall.plinthy.exhibition', 'site.chatgpt.funferall.plinthy.exhibition', 'site.chatgpt.funferall.vitrine-simcluster.exhibition'];
const args = process.argv.slice(2).filter(a => !a.startsWith('--site='));
const site = (process.argv.find(a => a.startsWith('--site=')) || '--site=https://plinthy.funferall.party').slice(7);
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const token = (() => {
  try { return /^ADMIN_TOKEN=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1].trim(); } catch { return ''; }
})();

async function didFor(handleOrDid) {
  const value = decodeURIComponent(handleOrDid).replace(/^@/, '');
  if (value.startsWith('did:')) return value;
  const res = await fetch('https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?' + new URLSearchParams({handle:value}));
  if (!res.ok) throw new Error('Could not resolve handle ' + value);
  return (await res.json()).did;
}

// Work out what a pasted link refers to.
async function target(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Give a link, at:// URI, DID or handle.');
  if (raw.startsWith('at://')) {
    const [repo, collection, rkey] = raw.slice(5).split('/');
    const did = await didFor(repo);
    if (!collection) return {kind:'did', target:did};
    if (OURS.includes(collection)) return {kind:'edition', target:did + '~' + rkey};
    return {kind:'record', target:`at://${did}/${collection}/${rkey}`};
  }
  if (/^https?:\/\//.test(raw)) {
    const url = new URL(raw);
    const open = /^#\/open\/([^/]+)/.exec(url.hash);
    if (open) return {kind:'draft', target:createHash('sha256').update(open[1]).digest('hex')};
    const hashEdition = /^#\/edition\/([^/]+)/.exec(url.hash);
    const e = url.searchParams.get('e') || (hashEdition && decodeURIComponent(hashEdition[1]));
    if (e) {
      const pos=url.searchParams.get('s') || /^#\/edition\/[^/]+\/(?:walk\/)?(\d+)/.exec(url.hash)?.[1];
      if(pos){if(!/^(?:[1-9]|[1-7]\d|80)$/.test(pos))throw Error('Expected stop 1–80');return {kind:'stop',target:e+'/'+pos}}
      return {kind:'edition',target:e};
    }
    const post = /^\/profile\/([^/]+)\/post\/([^/]+)/.exec(url.pathname);
    if (url.hostname === 'bsky.app' && post) return {kind:'record', target:`at://${await didFor(post[1])}/app.bsky.feed.post/${post[2]}`};
    const profile = /^\/profile\/([^/]+)\/?$/.exec(url.pathname);
    if (url.hostname === 'bsky.app' && profile) return {kind:'did', target:await didFor(profile[1])};
    throw new Error('Not a Plinthy, draft or bsky.app link: ' + raw);
  }
  return {kind:'did', target:await didFor(raw)};
}

async function call(method, body) {
  if (!token) throw new Error('ADMIN_TOKEN is missing from ' + envFile);
  const res = await fetch(site + '/api/admin/blocks', {method, headers:{authorization:'Bearer ' + token, 'content-type':'application/json'}, body:body && JSON.stringify(body)});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status}: ${data.error || 'request failed'}`);
  return data;
}

const [command, link, ...reason] = args;
try {
  if (command === 'list') {
    const {blocks} = await call('GET');
    if (!blocks.length) console.log('Nothing is blocked.');
    for (const b of blocks) console.log(`${b.created_at.slice(0, 10)}  ${b.kind.padEnd(7)}  ${b.target}${b.reason ? '  — ' + b.reason : ''}`);
  } else if (command === 'block' || command === 'unblock') {
    const t = await target(link);
    if (command === 'block') {
      await call('POST', {...t, reason:reason.join(' ')});
      console.log(`Blocked ${t.kind} ${t.target}. It disappears from the site within about a minute.`);
    } else {
      const {removed} = await call('DELETE', {target:t.target});
      console.log(removed ? `Unblocked ${t.kind} ${t.target}.` : `${t.target} was not blocked.`);
    }
  } else {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 9).join('\n').replace(/^\/\/ ?/gm, ''));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
