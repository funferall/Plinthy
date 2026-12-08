// Starting a tour from a Bluesky thread: the opening post and its author's own replies under it,
// in the order they were posted. Replies by anyone else, and the author's replies inside someone
// else's branch, are left out.
import {resolveDid} from './atproto.js';

const APPVIEW = 'https://public.api.bsky.app/xrpc/';
const POST = 'app.bsky.feed.post';
export const MAX_POSTS = 300;

// A bsky.app post link or an at:// post URI -> {repo, rkey}.
export function parsePostLink(value) {
  const raw = String(value || '').trim();
  let m = /^at:\/\/([^/\s]+)\/app\.bsky\.feed\.post\/([\w~.:-]+)$/.exec(raw);
  if (!m) {
    try {
      const u = new URL(raw);
      if (u.protocol === 'https:' && /(^|\.)bsky\.app$/.test(u.hostname)) m = /^\/profile\/([^/]+)\/post\/([\w~.:-]+)\/?$/.exec(u.pathname);
    } catch {}
  }
  if (!m) throw Error('Paste a link to a Bluesky post, like https://bsky.app/profile/name.bsky.social/post/…');
  return {repo:decodeURIComponent(m[1]), rkey:m[2]};
}

async function getThread(uri, signal) {
  const res = await fetch(APPVIEW + 'app.bsky.feed.getPostThread?' + new URLSearchParams({uri, depth:'100', parentHeight:'0'}), {credentials:'omit', signal});
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(body.error === 'NotFound' ? 'That post wasn’t found. It may have been deleted.' : 'Bluesky couldn’t load that thread. Try again.');
  return body.thread;
}

const text = post => String(post.record?.text || '');
function summary(post) {
  const embed = post.embed?.media || post.embed || {};
  const images = (embed.images || []).length;
  const video = /video/.test(embed.$type || '');
  const quote = /record/.test(post.embed?.$type || '');
  const link = /external/.test(embed.$type || '');
  return {uri:post.uri, rkey:post.uri.split('/').pop(), text:text(post), createdAt:post.record?.createdAt || post.indexedAt || '',
    parent:post.record?.reply?.parent?.uri || '',
    media:[images && images + (images === 1 ? ' image' : ' images'), video && 'video', quote && 'quote', link && 'link'].filter(Boolean).join(', ')};
}

// Returns {author:{did, handle, displayName}, posts:[summary…], truncated}. posts[0] is the opening post.
export async function selfThread(link, signal) {
  const {repo, rkey} = parsePostLink(link);
  const did = await resolveDid(repo, signal);
  const rootUri = `at://${did}/${POST}/${rkey}`;
  const found = new Map();
  let author;
  const pending = [rootUri];
  // The AppView returns a limited depth; continue from any of the author's posts whose replies
  // were cut off.
  for (let fetches = 0; pending.length && fetches < 40 && found.size < MAX_POSTS; fetches++) {
    const node = await getThread(pending.shift(), signal);
    (function visit(n, top) {
      if (!n || n.$type !== 'app.bsky.feed.defs#threadViewPost' || n.post?.author?.did !== did || found.size >= MAX_POSTS) return;
      if (top && !author) author = n.post.author;
      if (!found.has(n.post.uri)) found.set(n.post.uri, summary(n.post));
      if (Array.isArray(n.replies)) n.replies.forEach(r => visit(r, false));
      else if (n.post.replyCount > 0 && !top) pending.push(n.post.uri);
    })(node, true);
    if (!author) throw Error('That post wasn’t found, or its author limits who can see it.');
  }
  // Reading order: the thread as a tree, depth first, earlier replies first. A chain of replies
  // (the usual thread) comes out in posting order, and each branch stays together.
  const children = new Map();
  for (const p of found.values()) if (p.uri !== rootUri) {
    if (!children.has(p.parent)) children.set(p.parent, []);
    children.get(p.parent).push(p);
  }
  const posts = [];
  const stack = [found.get(rootUri)];
  while (stack.length) {
    const p = stack.pop();
    posts.push(p);
    const kids = (children.get(p.uri) || []).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.uri.localeCompare(b.uri));
    stack.push(...kids.reverse());
  }
  return {author:{did, handle:author.handle, displayName:author.displayName || ''}, posts,
    truncated:found.size >= MAX_POSTS || pending.length > 0};
}

// "3, 2, 1" -> group sizes. The last size repeats for any posts left over; "" means one per stop.
export function parseSizes(value) {
  const nums = String(value || '').split(/[\s,;]+/).filter(Boolean).map(Number);
  if (nums.some(n => !Number.isInteger(n) || n < 1)) throw Error('Use whole numbers, like 3, 2, 1.');
  return nums.length ? nums : [1];
}

// Stop breaks for `count` posts: breaks[i] is true when post i starts a new stop (breaks[0] is true).
export function breaksFromSizes(count, sizes) {
  const breaks = [];
  let k = 0, left = sizes[0];
  for (let i = 0; i < count; i++) {
    if (i === 0) breaks.push(true);
    else if (left === 0) { k = Math.min(k + 1, sizes.length - 1); left = sizes[k]; breaks.push(true); }
    else breaks.push(false);
    left--;
  }
  return breaks;
}

export function sizesFromBreaks(breaks) {
  const sizes = [];
  breaks.forEach(b => { if (b || !sizes.length) sizes.push(1); else sizes[sizes.length - 1]++; });
  return sizes;
}
