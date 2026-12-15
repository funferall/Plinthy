// Card designer: the person sharing or posting an exhibition chooses how its card looks.
// The design is a small spec (see card.js) that refers to the exhibition by position, and the card
// is drawn in the browser.
import {renderCard} from './card.js';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const POST = '/app.bsky.feed.post/';
const LAYOUTS = [
  ['auto', 'Automatic', 'The first picture in the exhibition, beside the title.'],
  ['side', 'Beside the title', 'One picture next to the title.'],
  ['full', 'Full picture', 'One picture fills the card; the title sits on it.'],
  ['grid', 'Grid', 'Two to four pictures next to the title.'],
  ['quote', 'Quote', 'A passage from the exhibition, with an optional picture.'],
  ['text', 'Title only', 'No pictures.'],
];
const MAX = {side:1, full:1, grid:4, quote:1};

export function encodeSpec(spec) {
  return btoa(Array.from(new TextEncoder().encode(JSON.stringify(spec)), b => String.fromCharCode(b)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const bskyHosted = u => /^https:\/\/(cdn|video)\.bsky\.app\//.test(u || '');
const shown = a => String(a?.atUri || '').includes(POST) && a.sourceStatus === 'resolved';

// The pictures a card can use, as [stop, work, image] with a thumbnail: the post's own images,
// else its video poster.
export function cardPictures(t) {
  const list = [];
  t.stops.forEach((s, si) => s.items.forEach((a, wi) => {
    if (!shown(a)) return;
    const pics = a.images?.length ? a.images.map(i => i.thumb || i.url) : a.media && a.image ? [a.image] : [];
    pics.forEach((src, k) => { if (bskyHosted(src)) list.push({ref:[si, wi, k], src, alt:a.images?.[k]?.alt || a.alt || '', stop:si}); });
  }));
  return list;
}

// Texts a quote can come from.
export function quoteSources(t) {
  const list = [];
  if (t.description?.trim()) list.push({q:['d'], label:'Exhibition introduction', text:t.description, by:t.curator});
  t.stops.forEach((s, si) => {
    if (s.note?.trim()) list.push({q:['n', si], label:`Stop ${pad(si + 1)} note · ${s.title}`, text:s.note, by:t.curator});
    s.items.forEach((a, wi) => {
      if (shown(a) && a.text?.trim()) list.push({q:['p', si, wi], label:`Stop ${pad(si + 1)} · post by @${a.handle || a.author}`, text:a.text, by:'@' + (a.handle || a.author)});
      if (a.commentary?.trim()) list.push({q:['c', si, wi], label:`Stop ${pad(si + 1)} · your commentary on work ${wi + 1}`, text:a.commentary, by:t.curator});
    });
  });
  return list;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Mounts the designer in `root`. cover: the exhibition's cover picture, for the automatic card.
// onChange(spec|null) runs whenever the design changes; `initial` restores a saved spec.
// Returns {spec(), blob()}: blob() resolves to the current card as a JPEG.
export function mountCardDesigner(root, {t, cover = '', initial, onChange, showStops = true}) {
  const pictures = cardPictures(t), sources = quoteSources(t);
  let spec = initial && typeof initial === 'object' ? {...initial} : null;
  let timer, drawn, previewUrl = '';
  const layout = () => spec?.f || 'auto';
  const source = () => sources.find(s => same(s.q, spec?.q)) || null;

  // Draw the current design; the preview shows the newest drawing that finished.
  function draw() {
    const mine = drawn = renderCard(t, spec, cover, showStops);
    root.querySelector('.card-preview')?.classList.add('loading');
    mine.then(blob => {
      if (mine !== drawn || !root.isConnected) return;
      URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(blob);
      showPreview();
    }).catch(() => {
      if (mine !== drawn) return;
      const box = root.querySelector('.card-preview');
      if (box) { box.classList.remove('loading'); box.dataset.error = 'The card couldn’t be drawn.'; }
    });
    return mine;
  }
  function showPreview() {
    const box = root.querySelector('.card-preview');
    if (!box) return;
    delete box.dataset.error;
    const img = box.querySelector('img');
    if (previewUrl) img.src = previewUrl;
    box.classList.toggle('loading', !previewUrl);
  }

  function set(next) {
    spec = next;
    render();
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; draw(); onChange(spec); }, 350);
  }

  function choose(f) {
    if (f === 'auto') return set(null);
    const keep = (spec?.i || []).slice(0, f === 'text' ? 0 : MAX[f] || 0);
    const defaults = f === 'grid' ? pictures.slice(0, 4).map(p => p.ref) : f === 'quote' || f === 'text' ? [] : pictures.slice(0, 1).map(p => p.ref);
    const next = {f, i:keep.length >= (f === 'grid' ? 2 : 1) ? keep : defaults};
    if (f === 'side' || f === 'full' || f === 'quote') Object.assign(next, {m:spec?.m || 'fill', p:spec?.p || 'center'});
    if (f === 'quote') Object.assign(next, {q:spec?.q || sources[0]?.q || ['d'], x:spec?.x || ''});
    set(next);
  }

  function togglePicture(ref) {
    const f = layout();
    const max = MAX[f] || 1;
    let list = (spec?.i || []).filter(r => !same(r, ref));
    if (list.length === (spec?.i || []).length) list = max === 1 ? [ref] : [...list, ref].slice(-max);
    set({...spec, f:f === 'auto' || f === 'text' ? 'side' : f, i:list});
  }

  function render() {
    const f = layout(), selected = spec?.i || [];
    const needs = f === 'grid' ? 'Pick two to four pictures, in order.' : f === 'quote' ? 'Optionally pick one picture to sit beside the quote.' : 'Pick the picture.';
    const src = source();
    root.innerHTML =
      '<div class="card-preview loading"><img alt="Card preview"></div>'
      + '<fieldset class="card-layouts"><legend>Card</legend>' + LAYOUTS.map(([id, name, hint]) =>
        '<label title="' + esc(hint) + '"><input type="radio" name="cardLayout" value="' + id + '"' + (id === f ? ' checked' : '') + (id !== 'auto' && id !== 'text' && id !== 'quote' && !pictures.length ? ' disabled' : '') + '> ' + esc(name) + '</label>').join('') + '</fieldset>'
      + (['side', 'full', 'grid', 'quote'].includes(f) && pictures.length
        ? '<p class="meta">' + needs + '</p><div class="card-pictures" role="group" aria-label="Pictures from the exhibition">' + pictures.map(p => {
          const n = selected.findIndex(r => same(r, p.ref));
          return '<button type="button" class="card-pick" data-ref="' + p.ref.join(',') + '" aria-pressed="' + (n >= 0) + '" title="Stop ' + pad(p.stop + 1) + (p.alt ? ': ' + esc(p.alt.slice(0, 120)) : '') + '">'
            + '<img src="' + esc(p.src) + '" alt="' + esc(p.alt || 'Picture from stop ' + (p.stop + 1)) + '" loading="lazy">'
            + (n >= 0 ? '<span class="card-order">' + (MAX[f] > 1 ? n + 1 : '✓') + '</span>' : '') + '<span class="card-stop">' + pad(p.stop + 1) + '</span></button>';
        }).join('') + '</div>' : '')
      + ((f === 'side' || f === 'full' || (f === 'quote' && selected.length)) ? '<div class="card-framing">'
        + '<label>Framing <select data-card="m"><option value="fill"' + (spec.m !== 'fit' ? ' selected' : '') + '>Fill the frame (crop)</option><option value="fit"' + (spec.m === 'fit' ? ' selected' : '') + '>Show the whole picture</option></select></label>'
        + (spec.m !== 'fit' ? '<label>Keep in view <select data-card="p">' + ['top', 'center', 'bottom'].map(v => '<option value="' + v + '"' + ((spec.p || 'center') === v ? ' selected' : '') + '>' + v[0].toUpperCase() + v.slice(1) + '</option>').join('') + '</select></label>' : '')
        + '</div>' : '')
      + (f === 'quote' ? (sources.length
        ? '<label class="field">Quote from <select data-card="q">' + sources.map((s, n) => '<option value="' + n + '"' + (same(s.q, spec.q) ? ' selected' : '') + '>' + esc(s.label.slice(0, 90)) + '</option>').join('') + '</select></label>'
          + (src ? '<label class="field">Select a passage to quote only that part<textarea class="card-source" readonly rows="4">' + esc(src.text) + '</textarea></label>'
            + '<div class="actions"><button type="button" class="btn" data-card="excerpt">Quote the selected passage</button>' + (spec.x ? '<button type="button" class="textlink" data-card="whole">Quote all of it</button>' : '') + '</div>'
            + (spec.x ? '<p class="meta">Quoting: “' + esc(spec.x.slice(0, 160)) + (spec.x.length > 160 ? '…' : '') + '”</p>' : '') : '')
        : '<p class="sub">There is no text in this exhibition to quote yet.</p>') : '');
    showPreview();
    root.querySelector('.card-preview').classList.add('loading');
  }

  root.addEventListener('change', e => {
    const el = e.target;
    if (el.name === 'cardLayout') return choose(el.value);
    if (el.dataset.card === 'm') return set({...spec, m:el.value});
    if (el.dataset.card === 'p') return set({...spec, p:el.value});
    if (el.dataset.card === 'q') return set({...spec, q:sources[Number(el.value)].q, x:''});
  });
  root.addEventListener('click', e => {
    const pick = e.target.closest('.card-pick');
    if (pick) return togglePicture(pick.dataset.ref.split(',').map(Number));
    const action = e.target.closest('[data-card]')?.dataset.card;
    if (action === 'excerpt') {
      const area = root.querySelector('.card-source');
      const passage = area.value.slice(area.selectionStart, area.selectionEnd).replace(/\s+/g, ' ').trim();
      if (passage.length < 3) { area.focus(); return; }
      set({...spec, x:passage.slice(0, 500)});
    }
    if (action === 'whole') set({...spec, x:''});
  });
  render();
  draw();
  onChange(spec);
  return {spec:() => spec, blob:() => { if (timer) { clearTimeout(timer); timer = 0; draw(); } return drawn; }};
}
