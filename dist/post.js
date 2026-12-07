// Bluesky-style rendering for resolved posts: author row, rich text, link card and quoted post.
// Every string is escaped; links come only from facets and are limited to https / bsky.app.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const https = u => typeof u === 'string' && /^https:\/\//i.test(u) ? u : '';
const encoder = new TextEncoder(), decoder = new TextDecoder();

function when(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('en-GB', {day:'numeric', month:'short', year:'numeric'});
}

function facetHref(features) {
  for (const f of Array.isArray(features) ? features : []) {
    const type = f?.$type || '';
    if (type.endsWith('#link') && https(f.uri)) return f.uri;
    if (type.endsWith('#mention') && /^did:[a-z]+:[\w.:%-]+$/.test(f.did || '')) return 'https://bsky.app/profile/' + f.did;
    if (type.endsWith('#tag') && typeof f.tag === 'string' && f.tag) return 'https://bsky.app/hashtag/' + encodeURIComponent(f.tag);
  }
  return '';
}

// Facet offsets are UTF-8 byte ranges.
export function richText(text, facets, linked = true) {
  const bytes = encoder.encode(String(text || ''));
  const spans = (Array.isArray(facets) ? facets : [])
    .map(f => ({start:f.index.byteStart, end:f.index.byteEnd, href:facetHref(f.features)}))
    .filter(f => f.href && f.start >= 0 && f.end <= bytes.length && f.start < f.end)
    .sort((a, b) => a.start - b.start);
  let out = '', at = 0;
  for (const span of spans) {
    if (span.start < at) continue;
    out += esc(decoder.decode(bytes.slice(at, span.start)));
    const label = esc(decoder.decode(bytes.slice(span.start, span.end)));
    out += linked ? '<a href="' + esc(span.href) + '" target="_blank" rel="noopener noreferrer nofollow">' + label + '</a>' : '<span class="bsky-facet">' + label + '</span>';
    at = span.end;
  }
  return out + esc(decoder.decode(bytes.slice(at)));
}

function byline(a, createdAt, url) {
  const avatar = https(a?.avatar) ? '<img class="bsky-avatar" src="' + esc(a.avatar) + '" alt="" loading="lazy">' : '<span class="bsky-avatar"></span>';
  const date = when(createdAt);
  return '<div class="bsky-byline">' + avatar + '<span class="bsky-names"><strong>' + esc(a?.name || a?.handle || 'Bluesky account') + '</strong>'
    + (a?.handle ? '<span>@' + esc(a.handle) + '</span>' : '') + '</span>'
    + (date ? (url ? '<a class="bsky-date" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(date) + '</a>' : '<span class="bsky-date">' + esc(date) + '</span>') : '')
    + '</div>';
}

function linkCard(x, linked = true) {
  if (!x || !https(x.uri)) return '';
  let host = '';
  try { host = new URL(x.uri).hostname.replace(/^www\./, ''); } catch {}
  const body = '<span class="bsky-link-host">' + esc(host) + '</span>' + (x.title ? '<strong>' + esc(x.title) + '</strong>' : '')
    + (x.description ? '<span class="bsky-link-desc">' + esc(x.description) + '</span>' : '');
  return linked ? '<a class="bsky-link" href="' + esc(x.uri) + '" target="_blank" rel="noopener noreferrer nofollow">' + body + '</a>'
    : '<span class="bsky-link">' + body + '</span>';
}

const QUOTE_NOTICE = {
  gone:'The quoted post was deleted.',
  blocked:'The quoted post is unavailable.',
  detached:'Its author removed this quote.',
  withheld:'The quoted post’s author limits who can see it.',
  removed:'The quoted post isn’t shown on Plinthy.',
};

export function quoteCard(q) {
  if (!q) return '';
  if (q.status === 'other') return q.title ? '<div class="bsky-quote bsky-quote-note">' + esc(q.title) + '</div>' : '';
  if (q.status !== 'ok') return '<div class="bsky-quote bsky-quote-note">' + esc(QUOTE_NOTICE[q.status] || 'The quoted post is unavailable.')
    + (q.url && q.status === 'withheld' ? ' <a href="' + esc(q.url) + '" target="_blank" rel="noopener noreferrer">Open on Bluesky</a>' : '') + '</div>';
  // Quoted media stays interactive: images open in the viewer, video plays in place (same
  // data-do handlers as the main work). Not shown again if it was promoted to the main view.
  const images = q.promoted ? '' : (q.images || []).slice(0, 4).map(i => https(i.thumb || i.url)
    ? '<button class="bsky-quote-image" data-do="enlarge" data-src="' + esc(i.url || i.thumb) + '" data-alt="' + esc(i.alt || 'Quoted image') + '" aria-label="Enlarge quoted image"><img src="' + esc(i.thumb || i.url) + '" alt="' + esc(i.alt) + '" loading="lazy"></button>' : '').join('');
  const video = !q.promoted && q.media && https(q.media.url)
    ? '<div class="media-box bsky-quote-player" data-media="' + esc(q.media.url) + '" data-kind="' + esc(q.media.kind) + '" data-label="Quoted video">'
      + '<button class="play-media" data-do="playMedia">' + (https(q.poster) ? '<img src="' + esc(q.poster) + '" alt="' + esc(q.alt) + '" loading="lazy">' : '') + '<span>▶ Play video</span></button>'
      + '<p class="media-status sub" role="status"></p></div>' : '';
  return '<div class="bsky-quote">'
    + '<a class="bsky-quote-link" href="' + esc(q.url) + '" target="_blank" rel="noopener noreferrer" aria-label="Quoted post by ' + esc(q.author?.name || q.author?.handle || 'Bluesky account') + ', open on Bluesky">'
    + byline(q.author, q.createdAt)
    + (q.text ? '<p class="bsky-text">' + richText(q.text, q.facets, false) + '</p>' : '')
    + '</a>'
    + (images ? '<div class="bsky-quote-media">' + images + '</div>' : '')
    + video
    + (q.external ? linkCard(q.external) : '')
    + '</div>';
}

// The post card shown beside an exhibited Bluesky post. Its media is shown separately, larger.
export function postCard(item) {
  const p = item.post;
  if (!p) return '';
  return '<div class="bsky-post">' + byline(p, p.createdAt, item.url)
    + (item.text ? '<p class="bsky-text">' + richText(item.text, p.facets) + '</p>' : '')
    + linkCard(p.external)
    + quoteCard(p.quote)
    + '</div>';
}
