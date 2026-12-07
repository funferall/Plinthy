import {resolveItem} from './resolver.js';

const players = new Map();
let viewport;
let stopTracking;

export function resetWalk() {
  stopTracking?.();
  stopTracking=undefined;
  viewport?.disconnect();
  viewport = undefined;
  for (const player of players.values()) player.destroy();
  players.clear();
}

export async function playMedia(box) {
  const url = box.dataset.media;
  if (!/^https:\/\//.test(url)) return;
  const button = box.querySelector('button');
  button.disabled = true;
  const media = document.createElement(box.dataset.kind === 'audio' ? 'audio' : 'video');
  media.controls = true;
  media.preload = 'metadata';
  media.playsInline = true;
  media.setAttribute('aria-label',box.dataset.label || 'Exhibit media');
  if (media.tagName === 'VIDEO') media.poster = box.querySelector('img')?.src || '';
  const fail = () => {
    if (!media.isConnected) return;
    players.get(media)?.destroy();
    players.delete(media);
    media.replaceWith(button);
    button.disabled = false;
    button.querySelector('span').textContent = 'Retry playback';
    box.querySelector('.media-status').textContent = 'Playback failed. The original source is linked below.';
  };
  try {
    if (box.dataset.kind === 'hls') {
      const { default:Hls } = await import('./vendor/hls.mjs');
      if (!box.isConnected) return;
      if (Hls.isSupported()) {
        const player = new Hls({enableWorker:false});
        players.set(media,player);
        player.on(Hls.Events.ERROR,(_,error)=>{ if(error.fatal) fail(); });
        player.loadSource(url);
        player.attachMedia(media);
      } else if (media.canPlayType('application/vnd.apple.mpegurl')) media.src=url;
      else throw Error('Unsupported video');
    } else media.src=url;
    media.addEventListener('error',fail,{once:true});
    button.replaceWith(media);
    box.querySelector('.media-status').textContent = '';
    await media.play().catch(()=>{});
  } catch {
    button.disabled=false;
    box.querySelector('.media-status').textContent='Playback is unavailable in this browser. Open the original source below.';
  }
}

export function observeWalk(container,tour,renderVisual,renderLink,renderReferences) {
  const headings = [...container.querySelectorAll('.walk-stop')];
  const index = container.querySelector('.walk-index');
  const select = container.querySelector('#jump-stop');
  function active() {
    if (!container.isConnected) { window.removeEventListener('scroll',onScroll); return; }
    const visible = headings.reduce((which,el,i)=>el.getBoundingClientRect().top<190 ? i : which,0);
    index.querySelector('[aria-current]')?.removeAttribute('aria-current');
    index.querySelectorAll('a')[visible]?.setAttribute('aria-current','location');
    select.value = String(visible);
  }
  let frame = 0;
  function onScroll() {
    if (frame) return;
    frame=requestAnimationFrame(()=>{frame=0;active()});
  }
  active();
  window.addEventListener('scroll',onScroll,{passive:true});
  stopTracking=()=>{window.removeEventListener('scroll',onScroll);cancelAnimationFrame(frame)};
  const boxes = container.querySelectorAll('[data-work]');
  const reveal = async article => {
    const item = tour.stops[Number(article.dataset.stop)].items[Number(article.dataset.work)];
    const input=item.atUri || item.input;
    if (!input) return;
    const result=await resolveItem(input).catch(()=>null);
    if (!article.isConnected || !result) return;
    if (result.sourceStatus==='resolved') {
      Object.assign(item, item.sourcePage ?
        {media:result.media,atUri:result.atUri||item.atUri} : result);
      const visual=article.querySelector('.walk-visual');
      if (!visual.querySelector('video,audio')) visual.innerHTML=renderVisual(item);
      const credit=article.querySelector('.walk-credit');
      if (!item.sourcePage) {
        credit.querySelector('h3').textContent=item.displayTitle || item.title || item.author;
        credit.querySelector('.credit-author').textContent=item.author || '';
        const body=credit.querySelector('.walk-text');
        body.textContent=item.text || '';
        body.hidden=!item.text;
        credit.querySelector('.links').innerHTML=renderLink(item);
      }
    } else if (result.sourceStatus==='gone' || result.sourceStatus==='withheld') {
      item.sourceStatus=result.sourceStatus;
      article.querySelector('.walk-visual').innerHTML=renderVisual(item);
      const credit=article.querySelector('.walk-credit');
      if (result.sourceStatus==='gone') credit.querySelector('.credit-author').textContent='';
      credit.querySelector('.links').innerHTML=renderLink(item);
    }
    renderReferences(item,article);
  };
  if ('IntersectionObserver' in window) {
    viewport=new IntersectionObserver(entries=>{
      for (const entry of entries) if (entry.isIntersecting) {
        viewport?.unobserve(entry.target);
        reveal(entry.target);
      }
    },{rootMargin:'350px 0px'});
    boxes.forEach(box=>viewport.observe(box));
  } else boxes.forEach(reveal);
}
