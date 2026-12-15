import {observeWalk,resetWalk,playMedia} from './walk.js';
import {getEdition,getEditionByLink,editionPath,COLLECTION} from './editions.js';
import {relatedEditions,directoryPage,listedIn,myEditions} from './discovery.js';
import {fallbackItem,resolveItem} from './resolver.js';
import {postCard} from './post.js';
import {faqPage} from './faq.js';
import {editionBlocked} from './moderation.js';
import {planThread,postThread,threadUrl,selectContexts,resumeThread,batchIndices,continuationTails,confirmTail} from './thread.js';
import {mountCardDesigner} from './cardmaker.js';
import {renderCard} from './card.js';
import {selfThread,parseSizes,breaksFromSizes,sizesFromBreaks} from './selfthread.js';
const $=s=>document.querySelector(s);
let signedHandle = '', signedDid = '';
const main=$('#content'), dialog=$('#dialog');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const safe=u=>typeof u==='string'&&(/^(https?:\/\/)/i.test(u)||/^media\/[a-z0-9-]+\.(webp|pdf)(#page=\d+)?$/.test(u))?u:'';
const pic=(src,alt='')=>safe(src)?'<img loading="lazy" src="'+esc(src)+'" alt="'+esc(alt)+'">':'';
const external=(url,s)=>safe(url)?'<a class="textlink" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+esc(s)+'</a>':'';
const icons={grid:'<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/>',play:'<path d="m7 4 13 8-13 8z" fill="currentColor" stroke="none"/>',book:'<path d="M5 3h14v18l-7-5-7 5z"/>',share:'<path d="M8 9H4v12h16V9h-4m-4 6V2m-4 4 4-4 4 4"/>',close:'<path d="m5 5 14 14M19 5 5 19"/>',expand:'<path d="M14 3h7v7M21 3l-7 7M3 14v7h7M3 21l7-7"/>',compare:'<rect x="2" y="4" width="20" height="16" rx="1"/><path d="M12 4v16"/>'};
const icon=k=>'<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[k]+'</svg>';
function read(key,initial){try{return JSON.parse(localStorage.getItem('plinthy.'+key))??initial}catch{return initial}}
function write(key,value){try{localStorage.setItem('plinthy.'+key,JSON.stringify(value))}catch{notify('Device storage is full. Copy a tour link to keep this edition.')}}
let timer;
function notify(s){const el=$('#toast');el.textContent=s;el.className='on';clearTimeout(timer);timer=setTimeout(()=>el.className='',2600)}
const closeButton='<button class="iconbtn" data-do="close" aria-label="Close">'+icon('close')+'</button>';
function modal(title,body){dialog.className='';$('#dialogbody').innerHTML='<div class="dialog"><div class="row"><h2>'+esc(title)+'</h2>'+closeButton+'</div>'+body+'</div>';if(!dialog.open)dialog.showModal()}
// Example tours ship as full party.funferall.plinthy.exhibition records and resolve their works live.
const EXAMPLES=['simcluster'];
const built=(await Promise.all(EXAMPLES.map(id=>fetch('examples/'+id+'.json').then(r=>{if(!r.ok)throw Error();return r.json()}).then(record=>{const t=restore(encode(record.edition));t.id=id;t.example=true;return t}).catch(()=>null)))).filter(Boolean);
const publicEditions = new Map();
let locals=read('tours',[]),saved=read('saved',[]),layout=read('layout','grid'),shared,key='',current,stopNo=0,recordNo=0,comp=false,draft,last='';
const all=()=>[...built,...publicEditions.values(),...locals,...(shared&&!locals.some(t=>t.id===shared.id)?[shared]:[])];
const get=id=>all().find(t=>t.id===id);
const tourTitle=t=>t.title;
function coverChoices(stop) {
 return stop.items.flatMap((item,work)=>{
   if(unavailable(item))return [];
   const quote=item.post?.quote;
   const candidates=[...images(item),...(quote?.status==='ok'?images(quote):[])];
   const seen=new Set();
   return candidates.filter(p=>{if(seen.has(p.image))return false;seen.add(p.image);return true})
     .map((picture,index)=>({...picture,work,index}));
 });
}
function stopCover(stop) {
 const choices=coverChoices(stop);
 return choices.find(p=>p.work===stop.coverWork && p.index===stop.coverImage)
   || choices.find(p=>p.work===(stop.lead||0)) || choices[0];
}
const cover=t=>t.publicCover||t.stops.map(stopCover).find(Boolean)?.image||'';
const desc=t=>t.description;
const date=d=>d?new Date(d+'T12:00:00Z').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'}):'';
function link(t,i,j){const base=t.editionKey?'#/edition/'+encodeURIComponent(t.editionKey):t===shared?'#/open/'+key:'#/tour/'+encodeURIComponent(t.id);return base+(i===undefined?'':'/'+(i+1)+(j?'/'+(j+1):''))}
const stopKey=(t,i)=>t.stops[i].id||String(i);
function marked(t,i){return saved.some(m=>m.t===t.id&&m.s===stopKey(t,i))}
function bookmark(t,i){return '<button class="bookmark" data-do="mark" data-t="'+esc(t.id)+'" data-i="'+i+'" aria-pressed="'+marked(t,i)+'" aria-label="'+(marked(t,i)?'Unsave ':'Save ')+esc(t.stops[i].title)+'">'+icon('book')+'</button>'}
function count(){$('#counter').textContent=saved.length?' ('+saved.length+')':''}
// A work's author as Bluesky shows them: avatar (Bluesky's CDN only), display name and @handle.
function who(a){
 const p=a?.post||{},handle=a?.handle||p.handle||'',name=(p.name||a?.author||'').trim();
 if(!handle)return name?'<span class="who"><span class="who-name">'+esc(name)+'</span></span>':'';
 const photo=/^https:\/\/cdn\.bsky\.app\//.test(p.avatar||'')?'<img class="who-avatar" src="'+esc(p.avatar)+'" alt="" loading="lazy" referrerpolicy="no-referrer">':'<span class="who-avatar"></span>';
 return '<span class="who">'+photo+(name&&name!==handle?'<span class="who-name">'+esc(name)+'</span> ':'')+'<span class="who-handle">@'+esc(handle)+'</span></span>';
}
function card(t,i){const s=t.stops[i],a=s.items[s.lead||0]||s.items[0],art=stopCover(s)?.image;
return '<article class="card"><a href="'+link(t,i)+'"><div class="thumb">'+(art?pic(art):'<div class="sampletext">'+esc((a.text||s.title).slice(0,80))+'</div>')+'<span class="stamp">Stop '+pad(i+1)+'</span></div><h3>'+esc(s.title)+'</h3><p class="sub card-who">'+(who(a)||esc(a.author))+' · '+s.items.length+' '+(s.items.length===1?'record':'records')+'</p></a>'+bookmark(t,i)+'</article>'}
function layoutSwitch(){return '<div class="switch" aria-label="Stop layout">'+['grid','list'].map(k=>'<button class="'+(k===layout?'on':'')+'" data-do="layout" data-layout="'+k+'" aria-label="'+(k==='grid'?'Gallery':'List')+' view" aria-pressed="'+(k===layout)+'">'+icon(k)+(k==='grid'?'Gallery':'List')+'</button>').join('')+'</div>'}
function home(t){
 const other=built.find(v=>v!==t),leadStop=!t.publicCover&&t.stops.find(s=>stopCover(s)),picture=leadStop&&stopCover(leadStop),lead=picture&&leadStop.items[picture.work];
 main.innerHTML='<section class="hero">'+(cover(t)?'<img class="heroart" src="'+esc(cover(t))+'" alt="'+esc(picture?.alt||t.title)+'">':'')+'<div class="hero-inner"><div class="label">'+(t.example?'Example exhibition':t.editionKey?'Published exhibition':locals.includes(t)?'Your tour · '+tourStatus(t).label:'Shared draft')+'</div><h1>'+esc(t.title)+'</h1><p>'+esc(desc(t)||'A guided collection from the open social web.')+'</p><div class="actions"><a class="btn entry" href="'+walkLink(t)+'">'+icon('play')+'Enter exhibition</a><button class="btn ghost" data-do="index">'+icon('list')+'Tour index</button></div></div>'+(lead?'<div class="artcredit">'+[esc(lead.displayTitle||leadStop?.title||''),who(lead)||esc(lead.author||'')].filter(Boolean).join(' · ')+'</div>':'')+'</section><div class="strip"><div class="wrap row"><div class="byline meta"><span>Curated by '+esc(t.curator)+'</span><span>'+esc(date(t.date))+'</span><span>'+t.stops.length+' stops</span></div><button class="textlink" data-do="share">'+icon('share')+' Share tour</button>'+(t.editionKey||built.includes(t)?'<button class="textlink" data-do="threadPreview">Post as a Bluesky thread</button>':'')+'</div></div><section class="wrap section"><div class="section-header row"><h2>Exhibition stops</h2>'+layoutSwitch()+'</div><div class="grid '+(layout==='list'?'list':'')+'">'+t.stops.map((_,i)=>card(t,i)).join('')+'</div>'+(other?'<div class="also"><a href="'+link(other)+'">'+pic(cover(other))+'<div><div class="meta muted">Also on view</div><strong>'+esc(tourTitle(other))+'</strong></div></a></div>':'')+'</section>';
}
function catalog(){main.innerHTML='<section class="wrap page"><h1>Exhibitions</h1><section class="directory-section"><h2>Gallery</h2><div class="directory-list" id="directory"></div><button class="btn" id="moreEditions" hidden>Show more exhibitions</button><p class="sub" id="directoryStatus" role="status"></p></section><h2>Examples and your tours</h2><p class="sub">Your tours are kept in this browser. Drafts stay here until you publish them.</p><div class="catalog">'+[...built,...locals.filter(t=>t.stops.length)].map(t=>'<a class="catalog-card" href="'+link(t)+'"><div class="catalog-img">'+(pic(cover(t))||'<div class="sampletext">'+esc(t.title)+'</div>')+'</div><span class="meta">'+(built.includes(t)?'<span class="tour-badge" data-kind="example">Example</span>':statusBadge(t))+t.stops.length+' stops · '+esc(t.curator)+'</span><h2>'+esc(tourTitle(t))+'</h2><p class="sub">'+esc(desc(t))+'</p></a>').join('')+'</div></section>'}
async function loadDirectory(){
 const list=$('#directory'),more=$('#moreEditions'),status=$('#directoryStatus');let next=null;
 async function load(){
   more.disabled=true;status.textContent='Loading exhibitions…';
   try{
     const data=await directoryPage(next);
     if(!list.isConnected)return;
     for(const row of data.editions){
       const a=document.createElement('a'),title=document.createElement('strong'),by=document.createElement('span'),date=document.createElement('small');
       a.href=editionPath(row.did,row.rkey);title.textContent=String(row.value.edition.title||'Untitled exhibition').slice(0,140);
       by.className='sub';by.textContent=String(row.value.edition.curator||'').slice(0,140);
       const when=new Date(row.value.createdAt);date.textContent=isNaN(when)?'':when.toLocaleDateString();a.append(title,by,date);list.append(a);
     }
     next=data.next;more.hidden=!next;more.textContent='Show more exhibitions';
     status.textContent=list.children.length?'':'No exhibitions have been listed yet.';
   }catch{more.hidden=false;more.textContent='Retry';status.textContent='The Gallery could not be loaded.'}
   finally{more.disabled=false}
 }
 more.onclick=load;await load();
}
const directoryChoice=listed=>'<label class="directory-choice"><input type="checkbox" id="directoryListed" '+(listed?'checked':'')+'> List in the Gallery</label><p class="sub">On: anyone browsing Plinthy can discover this edition. Off: the edition stays public on AT Protocol and anyone with its link can open it.</p>';
function listingControl(){
 const t=current, own=!!(t?.editionKey && t.editionKey.split('~')[0]===signedDid && t.listable);
 $('#listingSettings').hidden=!own;
}
async function saveVisibility(){
 const t=current,listed=$('#directoryListed').checked,button=$('[data-do="saveVisibility"]'),status=$('#listingStatus');
 button.disabled=true;
 try{await (await auth()).setDirectoryListing(...t.editionKey.split('~'),listed);t.listed=listed;dialog.close();notify(listed?'Listed. It can take a minute to appear in the Gallery.':'Taken out of the Gallery.')}
 catch(error){status.textContent=error.message;button.disabled=false;if(error.needsGrant){button.dataset.do='enablePublishing';button.textContent='Authorize Gallery changes'}}
}
async function shelf(){
 const publicIds=[...new Set(saved.map(m=>m.t).filter(id=>id.startsWith('public-')))];
 const visible=new Set();
 await Promise.allSettled(publicIds.map(async id=>{
   const key=id.slice(7);
   if(await editionBlocked(key)){publicEditions.delete(key);return}
   if(!publicEditions.has(key))await restorePublished(await getEditionByLink(key),key);
   visible.add(id);
 }));
 if(location.hash!=='#/saved')return;
 const cards=saved.map(m=>{
   if(m.t.startsWith('public-')&&!visible.has(m.t))return '';
   const t=get(m.t),i=t?.stops.findIndex((s,k)=>stopKey(t,k)===m.s);
   return t&&i>=0?card(t,i):'';
 }).join('');
 main.innerHTML='<section class="wrap page"><h1>Saved stops</h1>'+(cards?'<p class="sub">Kept on this device.</p><div class="grid shelf">'+cards+'</div>':'<div class="empty">'+icon('book')+'<p>Bookmark a stop to return to it here.</p><a class="btn fill" href="#/">Explore the exhibition</a></div>')+'</section>';
}
function images(a){const pics=[{image:a.image,alt:a.alt},...(a.relatedImages||[]),...(a.images||[]).map(i=>({image:i.url||i.image,alt:i.alt}))];return pics.filter((p,i)=>safe(p.image)&&pics.findIndex(v=>v.image===p.image)===i)}
function artButton(p){return '<button class="art" data-do="enlarge" data-src="'+esc(p.image)+'" data-alt="'+esc(p.alt||'Artwork')+'" aria-label="Enlarge artwork">'+pic(p.image,p.alt)+'<span class="enlarge">'+icon('expand')+'</span></button>'}
function sourceLinks(item) {
 if (item.sourceStatus==='gone'||item.sourceStatus==='removed') return '';
 const original = item.originalUrl || (!item.sourcePage && item.url);
 const label = /^https:\/\/bsky\.app\/profile\/[^/]+\/post\//.test(original)
   ? 'Open on Bluesky' : /^https:\/\/x\.com\//.test(original) ? 'Open on X' : 'Open original';
 const capture = item.sourcePage ? external(item.url,'View source capture') : '';
 // Posts show their link card in the post itself.
 return external(original,label)+capture+(item.post?.external?'':external(item.relatedUrl,'Visit linked work'));
}
function editButton(t, i, j) {
 const action = locals.includes(t) && !built.includes(t) ? 'editTour' : 'copyTour';
 return '<button class="btn edit-btn" data-do="'+action+'" data-i="'+i+'" data-j="'+j+'">'+(action==='editTour'?'Edit exhibit':'Make an annotated copy')+'</button>';
}
function stopLayout(stop) {
  return ['sequence','comparison','conversation'].includes(stop.layout) ? stop.layout : 'sequence';
}
function walkLink(t,i=0,j) {
  return link(t)+'/walk/'+(i+1)+(j===undefined?'':'/'+(j+1));
}
function unavailable(item) {
  if (item.sourceStatus==='gone') return '<div class="unavailable" role="note"><p>This work is no longer available.</p><p class="sub">Its author may have deleted it. The curator’s label and commentary remain.</p></div>';
  if (item.sourceStatus==='withheld') return '<div class="unavailable" role="note"><p>Its author limits who can see this work.</p><p class="sub">Open it on Bluesky to view it there.</p></div>';
  return '';
}
function renderVisual(item) {
  if (unavailable(item)) return unavailable(item);
  const set=images(item);
  const art=set[0];
  if (!item.media && set.length>1) return '<div class="art-set n'+Math.min(set.length,4)+'">'+set.slice(0,4).map(artButton).join('')+'</div>';
  if (item.media && safe(item.media.url)) {
    return '<div class="media-box" data-media="'+esc(item.media.url)+'" data-kind="'+esc(item.media.kind)+'" data-label="'+esc(item.displayTitle||item.title||item.author)+'">'
      +'<button class="play-media" data-do="playMedia">'+(art?pic(art.image,art.alt):'')+'<span>'+icon('play')+' Play '+(item.media.kind==='audio'?'audio':'video')+'</span></button>'
      +'<p class="media-status sub" role="status"></p></div>';
  }
  return art ? artButton(art) : '';
}
// The caption beside a work: the curator's label, the source (as a Bluesky-style card for posts),
// commentary and links. Rebuilt in place once the work has been looked up.
function credit(t,item,i,j) {
  const card=!unavailable(item)&&postCard(item);
  const title=item.displayTitle || (card?'':(!item.sourcePage && item.title) || item.author) || (card?'':'Exhibit');
  const plain=unavailable(item)?'':item.handle||(!item.sourcePage&&item.author)||'';
  return '<div class="row">'+(title?'<h3>'+esc(title)+'</h3>':'<span></span>')+'<button class="textlink" data-do="shareWork" data-i="'+i+'" data-j="'+j+'">Share work</button></div>'
    +(card||('<p class="sub credit-author">'+esc(plain)+'</p>'+(item.text&&!unavailable(item)?'<p class="walk-text">'+esc(item.text)+'</p>':'')))
    +(item.commentary?'<section class="commentary"><h4>Curator commentary</h4><p>'+esc(item.commentary)+'</p></section>':'')
    +'<div class="links">'+sourceLinks(item)+'</div><div class="related-editions"></div>'
    +editButton(t,i,j);
}
function walkWork(t,s,i,j) {
  return '<article class="walk-work" id="work-'+(i+1)+'-'+(j+1)+'" tabindex="-1" data-stop="'+i+'" data-work="'+j+'">'
    +'<div class="walk-visual">'+renderVisual(s.items[j])+'</div><div class="walk-credit">'+credit(t,s.items[j],i,j)+'</div></article>';
}
function relatedWork(t,item,container) {
  if (!item.atUri) return;
  relatedEditions(item.atUri).then(found=>{
    const others=found.filter(row=>!t.editionKey||new URL(row.url,location.origin).searchParams.get('e')!==t.editionKey);
    if (!container.isConnected || !others.length) return;
    const target=container.querySelector('.related-editions');
    target.innerHTML='<p class="label">Also exhibited in</p>'+others.map(row=>'<a class="textlink" href="'+esc(row.url)+'">'+esc(row.title)+'</a>').join('');
  });
}
function tourWalk(t,i,j) {
  const sections=t.stops.map((s,n)=>{
    const order=s.items.map((_,k)=>k);
    if (s.lead && order.includes(s.lead)) order.unshift(...order.splice(s.lead,1));
    return '<section class="walk-stop" id="stop-'+(n+1)+'" tabindex="-1" aria-labelledby="stop-title-'+(n+1)+'">'
      +'<div class="walk-heading"><div class="row"><div class="label">Stop '+pad(n+1)+' / '+pad(t.stops.length)+'</div>'
      +'<div class="actions"><button class="textlink" data-do="shareWalkStop" data-i="'+n+'">Share stop</button>'+bookmark(t,n)+'</div></div>'
      +'<h2 id="stop-title-'+(n+1)+'">'+esc(s.title)+'</h2>'
      +(s.note?'<p class="walk-note">'+esc(s.note)+'</p>':'')+'</div>'
      +'<div class="walk-items '+stopLayout(s)+'">'+order.map(k=>walkWork(t,s,n,k)).join('')+'</div></section>';
  }).join('');
  const index=t.stops.map((s,n)=>'<a href="'+esc(walkLink(t,n))+'"><span>'+pad(n+1)+'</span>'+esc(s.title)+'</a>').join('');
  main.innerHTML='<div class="wrap walk"><div class="walk-title"><a class="textlink" href="'+esc(link(t))+'">Exhibition overview</a><h1>'+esc(tourTitle(t))+'</h1><p class="sub">Curated by '+esc(t.curator)+'</p>'+(t.editionKey||built.includes(t)?'<button class="textlink" data-do="threadPreview">Post as a Bluesky thread</button>':'')+'</div>'
    +'<label class="walk-mobile">Jump to stop<select id="jump-stop">'+t.stops.map((s,n)=>'<option value="'+n+'">'+pad(n+1)+' · '+esc(s.title)+'</option>').join('')+'</select></label>'
    +'<div class="walk-body"><aside class="walk-index" aria-label="Exhibition stops"><h2>Stops</h2>'+index+'</aside><div>'+sections+'</div></div></div>';
  const walk=$('.walk');
  observeWalk(walk,t,renderVisual,(a,n,k)=>credit(t,a,n,k),(a,el)=>relatedWork(t,a,el));
  jumpToWork(i,j);
}
function jumpToWork(i,j) {
  const target = j!==undefined ? $('#work-'+(i+1)+'-'+(j+1)) : $('#stop-'+(i+1));
  if (target) {
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  }
}
function layoutControl(stop,i) {
  return '<label class="field">Stop layout<select data-stop="layout" data-i="'+i+'">'
    +[['sequence','Sequential'],['comparison','Side by side'],['conversation','Conversation']].map(([value,title])=>
      '<option value="'+value+'" '+(stopLayout(stop)===value?'selected':'')+'>'+title+'</option>').join('')+'</select></label>';
}
function itemControls(i,j) {
  const stop=draft.stops[i],attrs=' data-i="'+i+'" data-j="'+j+'"';
  const button=(action,label,disabled)=>'<button class="btn" data-do="'+action+'"'+attrs+(disabled?' disabled':'')+'>'+label+'</button>';
  return '<div class="actions">'+button('workUp','Move work up',j===0)+button('workDown','Move work down',j===stop.items.length-1)
    +button('featureWork',(stop.lead||0)===j?'Lead work':'Make lead work',(stop.lead||0)===j)+'</div>'
    +'<label class="field">Move work to stop<select data-move-work'+attrs+(stop.items.length===1?' disabled':'')+'>'
    +'<option value="">Choose a stop</option>'+draft.stops.map((s,n)=>n===i?'':'<option value="'+n+'" '+(s.items.length>=50?'disabled':'')+'>'
      +pad(n+1)+' · '+esc(s.title)+'</option>').join('')+'</select>'
    +(stop.items.length===1 && draft.stops.length>1?'<small>Each stop needs at least one work.</small>':'')+'</label>';
}
function arrangeWork(i,j,action,destination) {
  const stop=draft.stops[i],work=stop?.items[j];
  if (!work) return;
  const oldCover=stop.items[stop.coverWork];
  const oldLead=stop.items[stop.lead||0];
  let nextIndex=j;
  let nextStop=i;
  if (action==='featureWork') {
    stop.lead=j;
  } else if (action==='moveWork') {
    const target=draft.stops[destination];
    if (!target || target===stop || stop.items.length===1 || target.items.length>=50) return;
    stop.items.splice(j,1);
    nextIndex=target.items.push(work)-1;
    nextStop=destination;
    stop.lead=Math.max(0,stop.items.indexOf(oldLead));
  } else {
    nextIndex=j+(action==='workUp'?-1:1);
    if (!stop.items[nextIndex]) return;
    [stop.items[nextIndex],stop.items[j]]=[work,stop.items[nextIndex]];
    stop.lead=stop.items.indexOf(oldLead);
  }
  if(oldCover){stop.coverWork=stop.items.indexOf(oldCover);if(stop.coverWork<0){delete stop.coverWork;delete stop.coverImage}}
  persist(draft);
  sequence();
  editTarget={i:nextStop,j:nextIndex};
  focusEditor();
}

function readerSource(a,p){
 const card=!unavailable(a)&&postCard(a);
 if(card)return (a.displayTitle?'<h2>'+esc(a.displayTitle)+'</h2>':'')+card;
 if(unavailable(a))return '<h2>'+esc(a.displayTitle||'Unavailable work')+'</h2>';
 return '<h2>'+esc(a.displayTitle||a.author||'Source')+'</h2>'+(a.displayTitle?'<p>'+esc(a.author)+'</p>':'')+'<p class="sub">'+esc(a.handle)+'</p>'+((p||comp)&&a.text?'<p class="record-text">'+esc(a.text)+'</p>':'')+'<p class="sub">'+esc(a.date)+'</p>';
}
function reader(t,i,j){
 const s=t.stops[i];stopNo=i;recordNo=Math.max(0,Math.min(Number.isInteger(j)?j:0,s.items.length-1));const a=s.items[recordNo],p=images(a)[0],collection=s.items.flatMap(images),multi=collection.length>1;
 const others=a.sourcePage&&!a.atUri?[]:all().filter(y=>y.id!==t.id&&y.id!==t.origin&&y.origin!==t.id).flatMap(y=>y.stops.map((v,n)=>({y,n,items:v.items}))).filter(v=>v.items.some(b=>a.atUri?b.atUri===a.atUri:b.url===a.url));
 main.innerHTML='<section class="wrap reader"><div class="row reader-head"><a class="textlink" href="'+link(t)+'">'+esc(tourTitle(t))+'</a><div class="actions"><button class="btn" data-do="index" aria-label="Tour index">'+icon('list')+'Tour index</button><a class="textlink" href="'+esc(walkLink(t,i,recordNo))+'">Walk the tour</a><button class="btn" data-do="shareStop" aria-label="Share stop">'+icon('share')+'Share stop</button>'+bookmark(t,i)+'</div></div><div class="reader-title"><div class="label">Stop '+pad(i+1)+' / '+pad(t.stops.length)+'</div><h1>'+esc(s.title)+'</h1><p class="sub">'+esc(s.note)+'</p></div><div class="works"><div>'+(comp&&multi?'<div class="compare">'+collection.map(v=>'<figure>'+artButton(v)+'<figcaption>'+esc(v.alt)+'</figcaption></figure>').join('')+'</div>':renderVisual(a)?renderVisual(a):'<div class="quote">'+esc(a.text||a.title||s.title)+'</div>')+(s.items.length>1?'<div class="rail" aria-label="Records in this stop">'+s.items.map((v,k)=>'<a class="mini" aria-current="'+(k===recordNo)+'" aria-label="Record '+(k+1)+' by '+esc(v.displayTitle||v.author)+'" href="'+link(t,i,k)+'">'+(pic(v.image)||pad(k+1))+'</a>').join('')+'</div>':'')+(multi?'<button class="btn" data-do="compare" aria-pressed="'+comp+'">'+icon('compare')+(comp?'View one work':'Compare images')+'</button>':'')+'</div><aside class="details"><div class="meta muted">Record '+pad(recordNo+1)+' / '+pad(s.items.length)+'</div>'+readerSource(a,p)+'<div class="links">'+sourceLinks(a)+'</div>'+(others.length?'<div class="meta">Also exhibited in</div>'+others.map(v=>'<a class="textlink" href="'+link(v.y,v.n)+'">'+esc(v.y.title)+'</a>').join('<br>'):'')+(a.commentary?'<section class="commentary"><h3>Curator commentary</h3><p>'+esc(a.commentary)+'</p></section>':'')+'<div class="actions">'+editButton(t,i,recordNo)+'</div></aside></div><div class="reader-foot row"><a class="btn" href="'+link(t,i?i-1:undefined)+'">'+(i?'Previous stop':'Tour overview')+'</a><span>'+pad(i+1)+' / '+pad(t.stops.length)+'</span><a class="btn fill" href="'+link(t,i+1<t.stops.length?i+1:undefined)+'">'+(i+1<t.stops.length?'Next stop':'Finish tour')+'</a></div></section>';
}
function blank(){return {id:'local-'+crypto.randomUUID(),title:'Untitled exhibition',curator:signedHandle ? '@'+signedHandle : 'Independent curator',description:'',date:new Date().toISOString().slice(0,10),stops:[]}}
function persist(t){const k=locals.findIndex(x=>x.id===t.id);if(k<0)locals.push(t);else locals[k]=t;write('tours',locals);write('currentDraft',t.id);if(t===draft)refreshStatus()}
function itemFields(item, stopIndex, itemIndex) {
 const attrs = ' data-i="'+stopIndex+'" data-j="'+itemIndex+'"';
 const name = item.title || item.author || 'Source';
 return '<details class="item-editor" data-item="'+itemIndex+'"><summary>'+pad(itemIndex+1)+' · '+esc(name)+'</summary>'
  + '<label class="field">Exhibit label<input data-entry="displayTitle"'+attrs+' maxlength="140" value="'+esc(item.displayTitle)+'" placeholder="'+esc(name)+'"></label>'
  + '<label class="field">Original source link<input data-entry="originalUrl"'+attrs+' type="url" value="'+esc(item.originalUrl || (!item.sourcePage && item.url) || '')+'" placeholder="https://bsky.app/profile/…/post/…"></label>'
  + '<label class="field">Curator commentary<textarea data-entry="commentary"'+attrs+' rows="4" maxlength="1600">'+esc(item.commentary)+'</textarea></label>'
  + '<div class="links">'+sourceLinks(item)+'</div>'+itemControls(stopIndex,itemIndex)+'</details>';
}
function sequence(){const t=draft;$('#total').textContent=t.stops.length+' stops';$('#sequence').innerHTML=t.stops.map((s,i)=>'<details class="entryrow" data-stop-index="'+i+'"><summary>'+pad(i+1)+' &nbsp; '+esc(s.title)+'</summary><label class="field">Stop title<input data-stop="title" data-i="'+i+'" value="'+esc(s.title)+'" maxlength="140"></label><label class="field">Curator note<textarea data-stop="note" data-i="'+i+'" maxlength="800">'+esc(s.note)+'</textarea></label>'+layoutControl(s,i)+'<div class="item-editors">'+s.items.map((a,j)=>itemFields(a,i,j)).join('')+'</div><div class="actions">'+['up','down','remove'].map(k=>'<button class="btn" data-do="'+k+'" data-i="'+i+'" '+((k==='up'&&!i)||(k==='down'&&i===t.stops.length-1)?'disabled':'')+'>'+({up:'Move up',down:'Move down',remove:'Remove'}[k])+'</button>').join('')+'</div></details>').join('')||'<p class="sub">Notes, labels and layout for each stop appear here.</p>';draftActions();chain()}
function studio(){draft=locals.find(t=>t.id===read('currentDraft',''))||locals.at(-1)||blank();const t=draft;
 main.innerHTML='<section class="wrap page"><div class="row title-row"><h1>Curator studio</h1><div class="actions">'+(locals.includes(t)?'<button class="btn danger" data-do="deleteDraft">Delete tour</button>':'')+'<button class="btn" data-do="fromThread">From a Bluesky thread</button><button class="btn" data-do="new">New tour</button></div></div><p class="muted">Arrange posts, articles, and other records into a guided exhibition.</p><div class="editor"><div>'+(locals.length?'<label class="field">Your tours<select id="choose"></select></label>':'')+'<div class="tour-status" id="tourStatus" role="status"></div>'+['title','curator','description'].map((k,i)=>'<label class="field">'+['Exhibition title','Curated by','Introduction'][i]+'<input data-field="'+k+'" maxlength="'+(k==='description'?350:140)+'" value="'+esc(t[k])+'"></label>').join('')+'<section class="chain-wrap" aria-labelledby="chainHeading"><div class="row"><h2 id="chainHeading">Stops and links</h2><button class="textlink" data-do="example">Try example links</button></div><p class="sub">Paste a Bluesky post, Standard.site article, at:// URI or web page. A stop can hold several works; the next stop appears once this one has a link.</p><div id="intakeBox"></div><div id="chain"></div></section></div><aside class="panel"><div class="row"><h2>Stop details</h2><span class="meta" id="total"></span></div><div id="sequence"></div><div id="draftActions"></div></aside></div></section>';sequence();studioChoices();refreshStatus();checkPublished();
}
const exampleStops=[['https://bsky.app/profile/did:plc:7zre4plmd5jllccww575j6sb/post/3mmpp57sv6k2k','https://bsky.app/profile/did:plc:7zre4plmd5jllccww575j6sb/post/3mmpbyhiejk2k'],['at://did:plc:revjuqmkvrw6fnkxppqtszpv/site.standard.document/3mbfqhezge25u']];
async function enrich(t,stops,isLocal){for(const s of stops){await Promise.all(s.items.map(async a=>{if(a.input)Object.assign(a,await resolveItem(a.input))}));if(s.autoTitle){s.title=s.items[0].title||s.title;delete s.autoTitle}if(isLocal)write('tours',locals);if(t===current&&!dialog.open){if($('.reader'))reader(t,stopNo,recordNo);else if($('.hero'))home(t)}if($('#sequence')&&draft===t&&!$('#sequence details[open]'))sequence()}}

// ---- Stops and links: the tour as a chain, built one field at a time ----
// Each stop shows its works and one blank field for another link. Below the last stop sits one
// blank "next stop" field, so only the immediate next step is ever offered. Filling a field
// (Enter, paste or leaving it) adds the work at once; enrich() then looks it up.
const MAX_STOPS=80,MAX_WORKS=50;
const lookingUp=new WeakSet();
function chainWork(a,i,j){
 const pending=lookingUp.has(a);
 const status=pending?'Looking it up…':a.sourceStatus==='gone'?'No longer available':['withheld','removed'].includes(a.sourceStatus)?'Not shown on Plinthy':'';
 let host='';try{host=new URL(a.url||a.input).hostname.replace(/^www\./,'')}catch{}
 const name=a.displayTitle||(pending?(a.input||a.url):a.title)||host||'Work';
 const by=a.handle?'@'+a.handle:a.author&&a.author!==host?a.author:'';
 const thumb=!pending&&!unavailable(a)?pic(a.images?.[0]?.thumb||a.image,''):'';
 return '<li class="chain-link'+(status&&!pending?' chain-muted':'')+'"><span class="chain-dot" aria-hidden="true"></span>'
  +'<div class="chain-work'+(pending?' chain-pending':'')+'"><span class="chain-num">'+(i+1)+'.'+(j+1)+'</span>'
  +'<span class="chain-thumb" aria-hidden="true">'+(thumb||'<span class="chain-kind">'+esc((a.kind||'Link').split(' ')[0])+'</span>')+'</span>'
  +'<span class="chain-text"><span class="chain-name">'+esc(name)+'</span><span class="chain-sub">'+esc([status||a.kind,by||host].filter(Boolean).join(' · '))+'</span></span>'
  +'<button type="button" class="chain-remove" data-do="chainRemove" data-i="'+i+'" data-j="'+j+'" aria-label="Remove work '+(j+1)+' from stop '+(i+1)+'">×</button></div></li>';
}
function showSettings(){
 const group=(name,title,options)=>'<fieldset class="preferences"><legend>'+title+'</legend>'+options.map(([value,label,detail])=>
   '<label><input type="radio" name="pref-'+name+'" data-preference="'+name+'" value="'+value+'" '+(document.documentElement.dataset[name]===value?'checked':'')+'><span>'+label+(detail?'<small>'+detail+'</small>':'')+'</span></label>').join('')+'</fieldset>';
 modal('Settings',group('theme','Appearance',[['light','Light'],['dark','Dark']])+group('studio','Studio layout',[['lighttable','Light table','Arrange stops by their cover images.'],['catalogue','Catalogue','Edit works in an ordered list.'],['intake','Intake desk','Paste links in batches and choose their destination.']]));
}
document.addEventListener('plinthy-preference',e=>{if(e.detail==='studio'&&$('#chain'))chain()});
function coverControl(stop,i){
 const chosen=stopCover(stop);
 return '<button class="stop-cover" data-do="pickCover" data-i="'+i+'" aria-label="Choose cover for '+esc(stop.title)+'">'+(chosen?pic(chosen.image,chosen.alt||''):'')+'<span>'+(chosen?'Change cover':'Choose cover')+'</span></button>';
}
function showCoverPicker(i){
 const stop=draft.stops[i],current=stopCover(stop);
 const choices=coverChoices(stop).map(p=>'<button data-do="useCover" data-i="'+i+'" data-work="'+p.work+'" data-image="'+p.index+'" aria-pressed="'+(current?.work===p.work&&current.index===p.index)+'">'+pic(p.image,p.alt||'')+'<span>'+esc(p.alt||stop.items[p.work].displayTitle||stop.items[p.work].title||'Image')+'</span></button>').join('');
 modal('Choose a cover','<p class="sub">'+esc(stop.title)+'</p>'+(choices?'<div class="cover-grid">'+choices+'</div>':'<p class="cover-empty">No displayable images yet. Add an image-bearing link to this stop.</p>'));
}
function chainField(i,slot,placeholder){
 return '<li class="chain-link chain-blank"><span class="chain-dot" aria-hidden="true"></span><div class="chain-field">'
  +'<input type="text" inputmode="url" autocomplete="off" spellcheck="false" data-chain-add="'+i+'" data-slot="'+slot+'" placeholder="'+esc(placeholder)+'" aria-label="'+esc(placeholder)+'">'
  +'<p class="chain-error" role="alert"></p></div></li>';
}
function chain(focusSlot){
 const box=$('#chain');if(!box)return;
 const active=document.activeElement,keep=active&&box.contains(active)&&active.dataset.slot?{slot:active.dataset.slot,value:active.value,start:active.selectionStart,end:active.selectionEnd}:null;
 const t=draft,n=t.stops.length;
 const mode=document.documentElement.dataset.studio;
 const stops=t.stops.map((s,i)=>'<li class="chain-stop">'
  +(mode==='lighttable'?coverControl(s,i):'')
  +'<div class="chain-head"><span class="chain-marker" aria-hidden="true">'+pad(i+1)+'</span>'
  +'<input class="chain-title" data-chain-title data-i="'+i+'" data-slot="title-'+i+'" value="'+esc(s.title)+'" maxlength="140" placeholder="Stop '+(i+1)+' title" aria-label="Stop '+(i+1)+' title">'
  +'<span class="chain-count">'+s.items.length+(s.items.length===1?' work':' works')+'</span></div>'
  +'<ol class="chain-links" aria-label="Works in stop '+(i+1)+'">'+s.items.map((a,j)=>chainWork(a,i,j)).join('')
  +(mode!=='intake'&&s.items.length<MAX_WORKS?chainField(i,'link-'+i,'Add another link to stop '+(i+1)):'')+'</ol></li>').join('');
 const next=n<MAX_STOPS?'<li class="chain-stop chain-next"><div class="chain-head"><span class="chain-marker" aria-hidden="true">'+pad(n+1)+'</span><span class="chain-next-label">'+(n?'Next stop':'First stop')+'</span></div>'
  +'<ol class="chain-links">'+chainField(-1,'new',n?'Paste a link to start stop '+(n+1):'Paste a link to start the first stop')+'</ol></li>':'';
 box.innerHTML='<ol class="chain-list">'+stops+(mode==='intake'?'':next)+'</ol>';
 const intake=$('#intakeBox');
 if(mode==='intake'){
   if(!intake.hasChildNodes())intake.innerHTML='<h3>Add links</h3><label class="field">Links<textarea id="intakeLinks" rows="3" placeholder="Paste one or more links"></textarea><span class="chain-error" role="alert"></span></label><label class="field">Destination<select id="intakeDestination"></select></label><button class="btn fill" data-do="intakeAdd">Add to tour</button>';
   const select=$('#intakeDestination'),previous=select.value;
   select.innerHTML='<option value="-1">New stop for each link</option>'+t.stops.map((s,i)=>'<option value="'+i+'">'+pad(i+1)+' · '+esc(s.title)+'</option>').join('');
   if([...select.options].some(o=>o.value===previous))select.value=previous;
 }else intake.replaceChildren();
 const target=focusSlot?{slot:focusSlot,value:''}:keep;
 const el=target&&box.querySelector('[data-slot="'+target.slot+'"]');
 if(el){el.value=target.value;el.focus({preventScroll:!focusSlot});if(focusSlot)el.scrollIntoView({block:'nearest'});else try{el.setSelectionRange(target.start,target.end)}catch{}}
}
// Add the links typed or pasted in a chain field: to that stop, or as new stops (one per link).
function chainAdd(el){
 const err=el.parentElement.querySelector('.chain-error'),value=el.value.trim();
 if(!value){el.focus();return}
 err.textContent='';el.removeAttribute('aria-invalid');
 // Several links separated by spaces or line breaks; anything else is one (possibly bad) entry.
 const parts=value.split(/\s+/),links=parts.length>1&&parts.every(v=>v.includes('://'))?parts:[value];
 let items;
 try{items=links.map((input,k)=>{try{return {...fallbackItem(input),input}}catch(e){throw Error((links.length>1?'Link '+(k+1)+': ':'')+e.message)}})}
 catch(e){err.textContent=e.message;el.setAttribute('aria-invalid','true');return}
 const i=el.id==='intakeLinks'?Number($('#intakeDestination').value):+el.dataset.chainAdd;let added,focus;
 if(i>=0){
  const s=draft.stops[i];
  if(s.items.length+items.length>MAX_WORKS){err.textContent='A stop holds up to '+MAX_WORKS+' works.';return}
  s.items.push(...items);added=[s];focus='link-'+i;
 }else{
  if(draft.stops.length+items.length>MAX_STOPS){err.textContent='A tour holds up to '+MAX_STOPS+' stops.';return}
  added=items.map(a=>({id:crypto.randomUUID(),title:a.title,autoTitle:true,note:'',items:[a]}));
  draft.stops.push(...added);focus='link-'+(draft.stops.length-1);
 }
 if(links.length>1)notify(i>=0?'Added '+items.length+' works to stop '+pad(i+1):'Added '+added.length+' stops');
 items.forEach(a=>lookingUp.add(a));
 el.value='';persist(draft);sequence();chain(focus);if(el.id==='intakeLinks')el.focus();
 enrich(draft,added,true).finally(()=>{items.forEach(a=>lookingUp.delete(a));chain()});
}
function chainRemove(i,j){
 const s=draft.stops[i];if(!s)return;
 if(s.coverWork===j){delete s.coverWork;delete s.coverImage}else if(s.coverWork>j)s.coverWork--;
 s.items.splice(j,1);
 if(!s.items.length){const k=stopKey(draft,i);saved=saved.filter(m=>m.t!==draft.id||m.s!==k);write('saved',saved);draft.stops.splice(i,1);count();notify('Stop '+pad(i+1)+' removed')}
 else if(s.lead>=s.items.length)s.lead=0;
 persist(draft);sequence();chain(draft.stops[i]?'link-'+i:'new');
}
// ---- Start a tour from a Bluesky thread: the opening post and its author's own replies ----
let threadData=null;
const firstLine=(s,n)=>{const line=String(s||'').split('\n').map(v=>v.trim()).find(Boolean)||'';const c=Array.from(line);return c.length>n?c.slice(0,n-1).join('').trimEnd()+'…':line};
function threadIntake(){
 threadData=null;
 modal('Start from a Bluesky thread','<form class="thread-intake"><p class="sub">Paste the first post of a thread. Plinthy collects its author’s own replies under it, in thread order, and makes one stop per post. You can group posts into stops before creating the tour.</p>'
  +'<label class="field">Link to the first post<input id="threadLink" required autocomplete="off" spellcheck="false" placeholder="https://bsky.app/profile/name.bsky.social/post/…"></label>'
  +'<div class="actions"><button class="btn fill" type="submit">Find the thread</button></div><p class="error" id="threadIntakeStatus" role="status"></p></form><div id="threadPick"></div>');
 $('#threadLink').focus();
}
async function findThread(form){
 const status=$('#threadIntakeStatus'),button=form.querySelector('button[type="submit"]');
 button.disabled=true;status.textContent='Reading the thread…';$('#threadPick').innerHTML='';
 try{

  const found=await selfThread($('#threadLink').value,AbortSignal.timeout(30000));
  if(!dialog.open)return;
  threadData={...found,includeRoot:true,breaks:[]};
  status.textContent='';
  threadPick();
 }catch(error){status.textContent=error.name==='TimeoutError'?'Bluesky took too long to answer. Try again.':error.message}
 finally{button.disabled=false}
}
const threadPosts=()=>threadData.includeRoot?threadData.posts:threadData.posts.slice(1);
function threadSizes(value){

 const field=$('#threadSizes'),err=$('#threadSizesError');
 try{threadData.breaks=breaksFromSizes(threadPosts().length,parseSizes(value));field?.removeAttribute('aria-invalid');if(err)err.textContent=''}
 catch(e){field?.setAttribute('aria-invalid','true');if(err)err.textContent=e.message;return}
 threadGroups();
}
async function threadPick(){
 const d=threadData,name=d.author.displayName?d.author.displayName+' (@'+d.author.handle+')':'@'+d.author.handle,replies=d.posts.length-1;
 $('#threadPick').innerHTML='<div class="thread-pick"><p class="sub">Found the opening post by '+esc(name)+' and '+replies+(replies===1?' reply':' replies')+' by them.'+(d.truncated?' The thread is very long, so only the first '+d.posts.length+' posts are included.':'')+'</p>'
  +(replies?'':'<p class="sub">There are no replies by the same account, so the tour will have one stop.</p>')
  +'<label class="directory-choice"><input type="checkbox" id="threadRoot" checked> Include the opening post as the first work</label>'
  +'<label class="field">Posts per stop<input id="threadSizes" value="1" autocomplete="off" aria-describedby="threadSizesHint threadSizesError"></label>'
  +'<p class="meta" id="threadSizesHint">One number for every stop (1 = one post per stop), or a list such as 3, 2, 1. The last number repeats for the rest. You can also split or join stops in the list below.</p><p class="error" id="threadSizesError" role="status"></p>'
  +'<div id="threadGroups"></div></div>';
 await threadSizes('1');
}
function threadGroups(){
 const list=threadPosts(),breaks=threadData.breaks,box=$('#threadGroups');
 if(!box)return;
 let stop=0;
 const sizes=[];breaks.forEach(b=>{if(b)sizes.push(0);sizes[sizes.length-1]++});
 const tooMany=sizes.length>MAX_STOPS,tooBig=sizes.some(n=>n>MAX_WORKS);
 box.innerHTML='<ol class="thread-groups">'+list.map((p,i)=>{
  const head=breaks[i]?'<li class="thread-stop"><span class="label">Stop '+pad(++stop)+'</span><span class="meta">'+sizes[stop-1]+(sizes[stop-1]===1?' post':' posts')+'</span>'
    +(i?'<button type="button" class="textlink" data-do="threadBreak" data-i="'+i+'">Join with the stop above</button>':'')+'</li>':'';
  const split=!breaks[i]?'<li class="thread-split"><button type="button" class="textlink" data-do="threadBreak" data-i="'+i+'">Start a new stop here</button></li>':'';
  return head+split+'<li class="thread-post"><p>'+esc(firstLine(p.text,160)||'(no text)')+'</p><span class="meta">'+esc([date(p.createdAt.slice(0,10)),p.media].filter(Boolean).join(' · '))+'</span></li>';
 }).join('')+'</ol>'
  +(tooMany?'<p class="error">That makes '+sizes.length+' stops; a tour holds up to '+MAX_STOPS+'. Put more posts in each stop.</p>':'')
  +(tooBig?'<p class="error">A stop holds up to '+MAX_WORKS+' posts.</p>':'')
  +'<div class="actions"><button class="btn fill" data-do="threadCreate"'+(tooMany||tooBig||!list.length?' disabled':'')+'>Create tour with '+sizes.length+(sizes.length===1?' stop':' stops')+'</button></div>';
}
function threadBreak(i){

 threadData.breaks[i]=!threadData.breaks[i];
 $('#threadSizes').value=sizesFromBreaks(threadData.breaks).join(', ');
 $('#threadSizesError').textContent='';$('#threadSizes').removeAttribute('aria-invalid');
 threadGroups();
}
function threadCreate(){
 const d=threadData,list=threadPosts(),groups=[];
 list.forEach((p,i)=>{if(d.breaks[i]||!groups.length)groups.push([]);groups.at(-1).push(p)});
 // Reuse an empty, untouched draft instead of leaving it behind.
 const t=draft&&locals.includes(draft)&&!draft.stops.length&&!draft.published?draft:blank();
 const by='@'+d.author.handle;
 t.title=firstLine(d.posts[0].text,100)||'Thread by '+by;
 t.stops=groups.map(g=>({id:crypto.randomUUID(),title:firstLine(g[0].text,80)||'Post by '+by,note:'',layout:'sequence',lead:0,items:g.map(p=>({...fallbackItem(p.uri),input:p.uri}))}));
 persist(t);draft=t;dialog.close();
 if(location.hash!=='#/studio')location.hash='#/studio';else studio();
 notify('Tour created with '+t.stops.length+(t.stops.length===1?' stop':' stops'));
 const stops=t.stops;stops.forEach(s=>s.items.forEach(a=>lookingUp.add(a)));
 enrich(t,stops,true).finally(()=>{stops.forEach(s=>s.items.forEach(a=>lookingUp.delete(a)));if(draft===t&&$('#chain'))chain()});
}
function addExampleStops(){
 const added=exampleStops.slice(0,MAX_STOPS-draft.stops.length).map(group=>({id:crypto.randomUUID(),title:'',autoTitle:true,note:'',items:group.map(input=>({...fallbackItem(input),input}))}));
 added.forEach(s=>{s.title=s.items[0].title;s.items.forEach(a=>lookingUp.add(a))});
 draft.stops.push(...added);persist(draft);sequence();chain();
 enrich(draft,added,true).finally(()=>{added.forEach(s=>s.items.forEach(a=>lookingUp.delete(a)));chain()});
}
function serial(t) {
 return {v:3,id:t.id,title:t.title,curator:t.curator,date:t.date,description:t.description,
  stops:t.stops.map(s=>({title:s.title,note:s.note,layout:stopLayout(s),lead:s.lead||0,...(Number.isInteger(s.coverWork)?{coverWork:s.coverWork,coverImage:s.coverImage}:{}),items:s.items.map(a=>({
    ...(a.capture ? {captureKey:a.capture.join('/')} : {input:a.atUri||a.input||a.url}),
    sourceRef:canonicalSource(a)||undefined,
    commentary:a.commentary||undefined,displayTitle:a.displayTitle||undefined,originalUrl:a.originalUrl||undefined
  }))}))};
}
// ---- Draft or published: what a tour in this browser is ----
// A draft's content when it was last published, so later edits show as unpublished changes.
function fingerprint(t){const {id,...content}=serial(t);content.title=content.title.trim();return JSON.stringify(content)}
function tourStatus(t){
 if(!t.published)return {kind:'draft',label:'Draft',detail:'Only on this device. Not published yet.'};
 if(t.publishedFingerprint&&t.publishedFingerprint!==fingerprint(t))
  return {kind:'changed',label:'Published · unpublished changes',detail:'Your edits since publishing are only on this device. Publish again to make a new edition; the earlier edition keeps its link.'};
 return {kind:'published',label:'Published',detail:t.publishedFingerprint?'The published edition matches this draft.':'Edits made here stay on this device until you publish again.'};
}
const statusBadge=t=>{const s=tourStatus(t);return '<span class="tour-badge" data-kind="'+s.kind+'">'+esc(s.label)+'</span>'};
function statusPanel(t){
 const s=tourStatus(t);
 return '<span class="tour-badge" data-kind="'+s.kind+'">'+esc(s.label)+'</span> <span class="sub">'+esc(s.detail)+'</span> '
  +(t.published?'<a class="textlink" href="'+esc(editionPath(t.published.did,t.published.rkey))+'">Open published edition</a>':'');
}
function refreshStatus(){
 const t=draft,panel=$('#tourStatus');
 if(!panel||!t)return;
 const kind=tourStatus(t).kind;
 if(panel.dataset.kind!==kind||panel.dataset.for!==t.id){panel.dataset.kind=kind;panel.dataset.for=t.id;panel.innerHTML=statusPanel(t);studioChoices();draftActions()}
}
function draftActions(){
 const t=draft,box=$('#draftActions');
 if(!box||!t)return;
 box.innerHTML=t.stops.length?'<div class="actions"><a class="btn fill" href="'+walkLink(t)+'">Preview tour</a><button class="btn" data-do="shareDraft">Share draft</button><button class="btn" data-do="publish">'+(t.published?'Publish new edition':'Publish edition')+'</button>'+(t.published?'<button class="btn" data-do="threadPreview">Post as a Bluesky thread</button>':'')+'</div><p class="sub">'+(t.published?'Changes are saved on this device. Publishing again makes a new edition with its own link.':'Draft saved on this device. Nobody else can see it until you publish or share it.')+'</p>':'';
}
function studioChoices(){
 const select=$('#choose');
 if(!select)return;
 const group=(label,list)=>list.length?'<optgroup label="'+label+'">'+list.map(v=>'<option value="'+esc(v.id)+'" '+(v.id===draft.id?'selected':'')+'>'+esc(v.title||'Untitled exhibition')+(tourStatus(v).kind==='changed'?' · unpublished changes':'')+'</option>').join('')+'</optgroup>':'';
 select.innerHTML=group('Drafts',locals.filter(v=>!v.published))+group('Published',locals.filter(v=>v.published));
}
// A draft whose published edition has been deleted (here or elsewhere) is a plain draft again.
// Only a definite "record not found" counts; a failed lookup changes nothing.
const checkedEditions=new Set();
function checkPublished(){
 for(const t of locals){
  if(!t.published)continue;
  const {did,rkey}=t.published,key=did+'~'+rkey;
  if(checkedEditions.has(key))continue;
  checkedEditions.add(key);
  getEdition(key).catch(error=>{
   if(!error?.gone)return;
   checkedEditions.delete(key);
   for(const v of locals)if(v.published?.did===did&&v.published?.rkey===rkey){delete v.published;delete v.publishedFingerprint}
   write('tours',locals);refreshStatus();studioChoices();
  });
 }
}
function restoreItem(data) {
 let item;
 const capture=Array.isArray(data.capture) ? data.capture : typeof data.captureKey==='string' ? data.captureKey.split('/') : null;
 if (capture) {
  const [tourId,stopIndex,itemIndex] = capture;
  const archived = built.find(t=>t.id===tourId)?.stops[stopIndex]?.items[itemIndex];
  item = archived?.input ? {...fallbackItem(archived.input),input:archived.input}
   : {kind:'Archived capture',title:'',author:'',url:'',text:'',image:'',alt:'',sourceStatus:'gone',capture};
 } else {
  item = {...fallbackItem(data.input),input:data.input};
 }
 if (typeof data.sourceRef==='string' && /^at:\/\/did:/.test(data.sourceRef)) item.atUri=data.sourceRef;
 if (typeof data.commentary === 'string') item.commentary = data.commentary.slice(0,1600);
 if (typeof data.displayTitle === 'string') item.displayTitle = data.displayTitle.slice(0,140);
 if (typeof data.originalUrl === 'string' && /^https:\/\//i.test(data.originalUrl)) item.originalUrl=data.originalUrl.slice(0,2048);
 return item;
}
function encode(obj){return btoa(Array.from(new TextEncoder().encode(JSON.stringify(obj)),v=>String.fromCharCode(v)).join('')).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function restore(k){if(!k||k.length>120000)throw Error();const d=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(k.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));if(![1,2,3].includes(d.v)||!Array.isArray(d.stops)||!d.stops.length||d.stops.length>80)throw Error();let hash=2166136261;for(const c of k)hash=Math.imul(hash^c.charCodeAt(0),16777619);const str=(v,n)=>String(v||'').slice(0,n);
return {id:'edition-'+(hash>>>0).toString(36),origin:str(d.id,80),title:str(d.title,140),curator:str(d.curator,140),date:str(d.date,10),description:str(d.description,350),stops:d.stops.map(s=>{const entries=d.v===1?s.links?.map(input=>({input})):s.items;if(!Array.isArray(entries)||!entries.length||entries.length>50)throw Error();return {title:str(s.title,140),note:str(s.note,800),layout:stopLayout(s),lead:Number.isInteger(s.lead)&&entries[s.lead]?s.lead:0,...(entries[s.coverWork]&&Number.isInteger(s.coverWork)&&Number.isInteger(s.coverImage)&&s.coverImage>=0?{coverWork:s.coverWork,coverImage:s.coverImage}:{}),items:entries.map(restoreItem)}})}}
function share(t,i,j,walk=false){const u=new URL(location.origin+'/');if(t.editionKey){const [did,rkey]=t.editionKey.split('~');const url=editionPath(did,rkey,i,j);u.search=new URL(url,location.origin).search}
 else if(built.includes(t)){u.searchParams.set('x',t.id);if(i!==undefined)u.searchParams.set('s',String(i+1));if(j!==undefined)u.searchParams.set('w',String(j+1))}
 else if(t===shared)u.hash=walk?walkLink(t,i,j):link(t,i,j);else{const token=encode(serial(t));if(token.length>120000){notify('This edition is too large for a portable link. Split it into smaller tours.');return}u.hash='#/open/'+token+(walk?'/walk':'')+(i!==undefined?'/'+(i+1)+(j!==undefined?'/'+(j+1):''):'')}
 const designable=i===undefined&&(t.editionKey||built.includes(t));
 modal(i===undefined?'Share exhibition':'Share this stop','<label class="field">Edition link<input id="shareurl" readonly value="'+esc(u.href)+'"></label><button class="btn fill" data-do="copy">Copy link</button>'
  +(designable?'<details class="card-design-wrap"><summary>Card image</summary><p class="meta">Design a picture of this exhibition to download and post with the link. Posting it as a Bluesky thread from Plinthy puts this card on the first post.</p><div class="card-design" id="cardDesign"></div><div class="actions"><button class="btn" data-do="downloadCard">Download card</button></div></details>':''));
 shareTour=t;shareDesigner=null;
 if(designable){
  const key=cardKey(t);
  const wrap=$('.card-design-wrap');
  if(cardFor(key))wrap.open=true;
  const mount=async()=>{if(wrap.dataset.mounted)return;wrap.dataset.mounted='1';$('#cardDesign').innerHTML='<p class="sub">Loading pictures…</p>';
   await enrich(t,t.stops,false);if(!dialog.open)return;
   shareDesigner=cardDesigner($('#cardDesign'),t,key);};
  wrap.addEventListener('toggle',()=>{if(wrap.open)mount()});
  if(wrap.open)mount();
 }
 $('#shareurl').select()}
let shareDesigner,shareTour;
const cardKey=t=>t.editionKey||'x:'+t.id;
function saveBlob(blob,name){
 const url=URL.createObjectURL(blob);
 const a=document.createElement('a');a.href=url;a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function downloadCard(t,designer){
 notify('Drawing the card…');
 try{
  if(!designer)await enrich(t,t.stops,locals.includes(t));
  const blob=await (designer?designer.blob():renderCard(t,cardFor(cardKey(t)),cover(t)));
  saveBlob(blob,'plinthy-'+(t.title||'exhibition').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)+'.jpg');
 }catch{notify('The card could not be drawn. Try again.')}
}
let editTarget;
function openEditor(t, i, j, copy) {
 let editable = t;
 if (copy) {
  const stops=t.stops.filter(s=>!s.blockedOnSite);
  i=Math.max(0,stops.indexOf(t.stops[i]));
  editable = {...blank(),title:t.title+' — annotated edition',description:t.description,
   stops:stops.map(s=>({...s,id:crypto.randomUUID(),items:s.items.map(a=>({...a}))}))};
 }
 persist(editable);
 editTarget = {i,j};
 location.hash='#/studio';
}
function focusEditor() {
 if (!editTarget) return;
 const {i,j}=editTarget;
 editTarget=null;
 const stop=$('[data-stop-index="'+i+'"]');
 const item=stop?.querySelector('[data-item="'+j+'"]');
 if (item) {
  stop.open=true;
  item.open=true;
  item.querySelector('[data-entry="commentary"]').focus();
 }
}
function missing(note=''){main.innerHTML='<section class="wrap page"><h1>Exhibition unavailable</h1>'+(note?'<p class="sub">'+esc(note)+'</p>':'')+'<a class="textlink" href="#/exhibitions">Browse exhibitions</a></section>'}
const BLOCKED='This exhibition isn’t shown on Plinthy.';
function canonicalSource(item) {
  if (item.originalUrl && item.originalUrl!==item.url) {
    try {
      const override=fallbackItem(item.originalUrl).atUri;
      if (override?.startsWith('at://did:')) return override;
      if (override && item.atUri) {
        const expected=item.atUri.split('/').at(-1);
        if (override.split('/').at(-1)!==expected) return undefined;
      } else if (!override && !item.sourcePage) return undefined;
    } catch { return undefined; }
  }
  return item.atUri?.startsWith('at://did:') ? item.atUri : undefined;
}
let publishingTour;
// ---- Posting a published exhibition as a Bluesky thread (thread.js does the work) ----
let threadJob;
// Any signed-in reader can post a published edition or a built-in example to their own account;
// the exhibition's curator is credited in the opening post.
function editionTarget(t,did,rkey){
 const key=did+'~'+rkey;
 return {t,key,url:(location.origin+editionPath(did,rkey)).replace(/%7E/gi,'~'),curator:{did,name:t.curator}};
}
function threadTarget(){
 if(current&&$('#content .hero, #content .walk, #content .reader')){
  if(current.editionKey){const [did,rkey]=current.editionKey.split('~');return editionTarget(current,did,rkey)}
  if(built.includes(current))return {t:current,key:'x:'+current.id,url:location.origin+'/?x='+encodeURIComponent(current.id),curator:{name:current.curator}};
 }
 const d=publishingTour||draft;
 return d?.published?editionTarget(d,d.published.did,d.published.rkey):undefined;
}
// Card designs are remembered per exhibition (editions are immutable, so per-sharer choices live here).
const cardFor=key=>read('cards',{})[key]||null;
function rememberCard(key,spec){write('cards',{...read('cards',{}),[key]:spec||undefined})}
// Mount the card designer; the design is remembered for the exhibition.
function cardDesigner(root,t,key,showStops=true){
 return mountCardDesigner(root,{t,showStops,cover:cover(t),initial:cardFor(key),onChange:spec=>rememberCard(key,spec)});
}
function saveThread(job){
 const {key,plan,done,sent}=job;
 const state={posts:done,indices:sent,omitOpening:plan.omitOpening,total:plan.posts.length,contexts:plan.contexts,layout:plan.layout};
 localStorage.setItem('plinthy.threads',JSON.stringify({...read('threads',{}),[key]:state}));
 job.saved=JSON.stringify(state);
}
function showContinuation(job,tails){
 const box=$('#threadContinuation');
 const single=tails.length===1;
 job.tailCount=tails.length;
 job.parent=single?tails[0]:null;
 box.innerHTML='<p class="sub">'+(single?'Your next batch will reply to this post.':'Choose which of your self-reply chains to continue.')+'</p>'
  +tails.map((tail,i)=>{
   const stamp=Date.parse(tail.createdAt);
   const when=Number.isFinite(stamp)?new Date(stamp).toLocaleString():'';
   const radio=single?'':'<input type="radio" name="threadTail" value="'+i+'"> ';
   return '<div><label>'+radio+esc(tail.text||'Post without text')+'</label> '
    +external(threadUrl([tail]),'View on Bluesky'+(when?' · '+when:''))+'</div>';
  }).join('');
 box.onchange=event=>{
  job.parent=tails[Number(event.target.value)];
  updateBatch(job);
 };
}
function updateBatch(job){
 const n=batchIndices(job.plan,job.sent,job.selected).length;
 const skipped=job.plan.posts.filter((p,i)=>p.disabled&&!job.sent.includes(i)).length;
 $('#threadCount').textContent=job.done.length+' of '+(job.plan.posts.length-skipped)+' posted · '+n+' in this batch'+(skipped?' · '+skipped+' skipped':'');
 const button=$('[data-do="threadPost"]');
 if(!button)return;
 button.disabled=!n||!!(job.done.length&&!job.parent);
 button.textContent=(job.done.length?'Append ':'Post ')+n+(n===1?' post':' posts')+' now';
}
function renderThreadPlan(job){
 const {plan,done,sent,selected}=job,n=plan.posts.length;
 const list=$('#threadList');
 list.innerHTML=plan.posts.map((p,i)=>{
  const posted=sent.includes(i),opening=!plan.omitOpening&&i===0;
  const check='<input type="checkbox" value="'+i+'"'+(posted||opening||selected.has(i)?' checked':'')+(posted||opening||p.disabled||plan.changed?' disabled':'')+'>';
  return '<li'+(posted?' class="posted"':'')+'><label>'+check+' '+(posted?'Posted':p.disabled?'Skipped':opening?'Opening · included once':'Include in batch')
    +'<span class="thread-copy">'+esc(p.text)+'</span><span class="meta">'+esc(p.label)+'</span>'
    +(p.preview?'<span class="thread-source">'+esc(p.preview)+'</span>':'')+'</label></li>';
 }).join('');
 list.onchange=event=>{
  const box=event.target,i=Number(box.value);
  if(box.checked)selected.add(i);else selected.delete(i);
  updateBatch(job);
 };
 const actions=$('#threadActions');
 if(plan.changed){
  actions.innerHTML='<p class="error">The exhibition or its quotes changed. Posting paused to avoid skipping or repeating posts.</p><button class="btn" data-do="threadReset">Start a new thread</button>';
 }else if(plan.tooLong){
  actions.innerHTML='<p class="error">A thread can have up to 150 posts. This one would have '+n+'. Deselect originals above or split the exhibition.</p>';
 }else{
  actions.innerHTML='<button class="btn fill" data-do="threadPost"></button>';
 }
 updateBatch(job);
}
let postingThread=false;
async function threadPreview(){
 if(postingThread){notify('A batch is still posting.');return}
 const target=threadTarget();
 if(!target){notify('Publish the exhibition first.');return}
 const account=(await auth()).currentAccount();
 if(!account?.handle){openAccount();const info=$('#authStatus');if(info)info.textContent='Sign in to post this exhibition as a thread.';return}
 if(!target.key.startsWith('x:')){
  if(await editionBlocked(target.key)){notify('This exhibition is unavailable on Plinthy.');return}
  target.t=await restorePublished(await getEditionByLink(target.key),target.key);
 }
 const designKey=target.key;
 target.key=account.did+'|'+target.key;
 modal('Post as a Bluesky thread','<p class="sub" id="threadStatus" role="status">Preparing the thread…</p>');
 try{
  await enrich(target.t,target.t.stops,locals.includes(target.t));
  const {readThreadPosts}=await auth();
  const base=await planThread(target.t,target,account,params=>readThreadPosts(account.did,params));
  if(!dialog.open||!$('#threadStatus'))return;
  const saved=read('threads',{})[target.key];
  const job={...resumeThread(base,saved),key:target.key,selected:new Set(),saved:JSON.stringify(saved)};
  threadJob=job;
  const {plan,done}=job;
  const open=done.length?'<a class="textlink" href="'+esc(threadUrl(done))+'" target="_blank" rel="noopener noreferrer">Open thread on Bluesky</a>':'';
  if(done.length&&done.length>=(saved.total||plan.posts.length)){
   modal('Already posted','<p class="sub">This exhibition was posted as a thread from @'+esc(account.handle)+'.</p><div class="actions">'+open+'<button class="btn" data-do="threadReset">Post it again</button></div>');
   return;
  }
  const preparing=$('#threadStatus');
  let tails;
  if(done.length&&!plan.changed){
   preparing.textContent='Checking your direct self-replies on Bluesky…';
   tails=await continuationTails(account.did,done);
   if(!dialog.open||!preparing.isConnected||threadJob!==job)return;
  }
  const pairs=plan.works.filter(w=>w.pair);
  const choices=!done.length&&pairs.length?'<details id="threadContexts"><summary>Include quoted originals ('+pairs.length+')</summary><p class="sub">Bluesky hides quotes inside quotes. Choose which originals get their own rows before starting. Changing this clears the batch selection.</p>'
   +pairs.map(w=>'<label style="display:block"><input type="checkbox" checked> '+esc(w.preview || w.label)+' · '+esc(w.pair.original.label)+'</label>').join('')+'</details>':'';
  modal('Post as a Bluesky thread','<p class="sub">Choose posts for @'+esc(account.handle)+'. Each batch follows exhibition order and replies to the end of the thread. Return here in this browser to add more. Numbers in this preview stay in Plinthy. Nothing posts automatically.</p>'
   +open+'<div id="threadContinuation"></div>'+(plan.posts.some(p=>p.embed?.kind==='image')?'<p>Images from other websites are uploaded with your post, with their source linked.</p>':'')
   +choices+(done.length?'':'<label class="directory-choice"><input type="checkbox" id="threadOpening" checked> Include opening post with Plinthy card and link</label>'
    +'<p class="meta">Turn this off to start the thread with the first post you select.</p>'
    +'<details class="card-design-wrap" id="threadCard"><summary>Card on the first post</summary><div class="card-design" id="cardDesign"></div></details>')
   +'<div class="actions" id="batchTools"><button class="textlink" value="5">Next 5</button><button class="textlink" value="all">Select all remaining</button><button class="textlink" value="0">Clear selection</button></div>'
   +'<ol class="thread-plan" id="threadList"></ol><p id="threadCount" aria-live="polite"></p><div id="threadActions" class="actions"></div>'
   +'<p class="error" id="threadStatus" role="status"></p>');
  if(tails)showContinuation(job,tails);
  renderThreadPlan(job);
  $('#threadOpening')?.addEventListener('change',event=>{
   const omit=!event.target.checked;
   if(omit===job.plan.omitOpening)return;
   // Shift the selected rows with the preview, keeping the same works checked.
   job.selected=new Set([...job.selected].map(i=>i+(omit?-1:1)));
   job.plan=selectContexts(base,job.plan.contexts,omit);
   $('#threadCard').hidden=omit;
   renderThreadPlan(job);
  });
  $('#batchTools').onclick=event=>{
   if(!event.target.matches('button'))return;
   const value=event.target.value;
   job.selected=new Set([...$('#threadList').querySelectorAll('input:enabled')].slice(0,value==='all'?Infinity:Number(value)).map(b=>Number(b.value)));
   renderThreadPlan(job);
   $('#threadList input:enabled')?.scrollIntoView({block:'nearest'});
  };
  $('#threadContexts')?.addEventListener('change',event=>{
   const boxes=event.currentTarget.querySelectorAll('input');
   job.plan=selectContexts(base,pairs.filter((w,i)=>boxes[i].checked).map(w=>w.pair.key),job.plan.omitOpening);
   job.selected.clear();
   renderThreadPlan(job);
  });
  if(!done.length){
   const designer=cardDesigner($('#cardDesign'),target.t,designKey,false);
   plan.posts[0].embed.thumbBlob=()=>designer.blob();
  }
 }catch(error){
  const el=$('#threadStatus');
  if(el)el.textContent=error.message||'The thread could not be prepared.';
  if(el&&error.needsGrant)el.insertAdjacentHTML('afterend','<button class="btn fill" data-do="enablePublishing">Authorize Bluesky post lookup</button>');
 }
}
async function postCurrentThread(){
 if(postingThread)return;
 const button=$('[data-do="threadPost"]'),status=$('#threadStatus'),job=threadJob;
 const start=job.done.length,batch=batchIndices(job.plan,job.sent,job.selected);
 if(!batch.length||(start&&!job.parent))return;
 postingThread=true;
 document.querySelectorAll('#threadContinuation input,#threadOpening,#threadContexts input,#threadList input,#batchTools button').forEach(el=>el.disabled=true);
 button.disabled=true;
 status.textContent='Posting 1 of '+batch.length+'…';
 try{
  const send=async()=>{
   const api=await (await auth()).threadApi();
   if(!job.key.startsWith(api.did+'|')||JSON.stringify(read('threads',{})[job.key])!==job.saved)
    throw Error('Account or thread progress changed. Reopen the thread preview.');
   if(start)status.textContent='Checking the selected reply…';
   const parent=start?await confirmTail(api.did,job.done,job.parent,job.tailCount):undefined;
   if(!status.isConnected||!dialog.open)return;
   status.textContent='Posting 1 of '+batch.length+'…';
   // Verify storage is writable before the first public write.
   saveThread(job);
   await postThread(job.plan,api,job.done,k=>{
    saveThread(job);
    status.textContent=k-start<batch.length?'Posting '+(k-start+1)+' of '+batch.length+'…':'Posted.';
   },job.sent,batch,parent);
  };
  if(navigator.locks)await navigator.locks.request('plinthy.thread.'+job.key,send);
  else await send();
  if(!status.isConnected||!dialog.open)return;
  const left=batchIndices(job.plan,job.sent,job.plan.posts.keys()).length;
  modal(left?'Batch posted':'Thread posted','<p class="sub">'+job.done.length+' of '+(job.done.length+left)+' available posts are on Bluesky.'+(left?' Return to “Post as a Bluesky thread” in this browser whenever you’re ready to add more.':'')+'</p><div class="actions"><a class="btn fill" href="'+esc(threadUrl(job.done))+'" target="_blank" rel="noopener noreferrer">Open the thread on Bluesky</a></div>');
 }catch(error){
  status.textContent=(job.done.length?'Posted '+job.done.length+' in total. ':'')+error.message;
  if(error.needsGrant){button.dataset.do='enablePublishing';button.textContent='Allow posting to Bluesky';button.disabled=false}
  else if(error instanceof DOMException&&error.name!=='TimeoutError'){status.textContent+=' Check Bluesky and browser storage before trying again.'}
  else{button.dataset.do='threadPreview';button.textContent='Review remaining posts';button.disabled=false}
 }finally{postingThread=false}
}
async function showPublication() {
  publishingTour=draft;
  const account=(await auth()).currentAccount();
  if (!account?.handle) {
    openAccount();
    const info=$('#authStatus');
    if(info) info.textContent='Sign in to publish this tour.';
    else notify('A verified Bluesky handle is required to publish.');
    return;
  }
  const previous=publishingTour.published;
  modal('Publish edition','<p class="sub">Publish a public copy to @'+esc(account.handle)+'’s ATProto repository. Future draft edits stay local until you publish again.</p>'
    +directoryChoice(false)
    +(previous?'<p class="links">'+'<a class="textlink" href="'+esc(editionPath(previous.did,previous.rkey))+'">Latest published edition</a>'+'</p>':'')
    +'<div class="actions"><button class="btn fill" data-do="publishConfirm">Publish to ATProto</button></div><p class="error" id="publishStatus" role="status"></p>');
}
async function publishCurrent() {
  const button=$('[data-do="publishConfirm"]');
  const status=$('#publishStatus');
  const t=publishingTour;
  button.disabled=true;
  status.textContent='Publishing edition…';
  try {
    const account=(await auth()).currentAccount();
    const {id,...edition}=serial(t);
    edition.title=edition.title.trim()||'Untitled exhibition';
    edition.curator='@'+account.handle;
    const image=cover(t);
    if (safe(image)) edition.cover=new URL(image,location.origin+'/').href;
    // ATProto DAG-CBOR records only accept JSON-compatible values.
    const record=JSON.parse(JSON.stringify(edition));
    const published=await (await auth()).publishEdition(record,$('#directoryListed').checked);
    t.published=published;
    t.publishedFingerprint=fingerprint(t);
    persist(t);
    const url=new URL(editionPath(published.did,published.rkey),location.origin).href;
    modal('Edition published','<label class="field">Edition link<input id="shareurl" readonly value="'+esc(url)+'"></label>'
     +'<div class="actions"><button class="btn fill" data-do="copy">Copy link</button><a class="btn" href="'+esc(url)+'">Open edition</a>'
     +'<button class="btn" data-do="downloadCover">Download card</button><button class="btn" data-do="threadPreview">Post as a Bluesky thread</button></div>');
  } catch (error) {
    status.textContent=error.message;
    if (error.needsGrant) {
      button.dataset.do='enablePublishing';
      button.textContent='Authorize publishing';
    }
    button.disabled=false;
  }
}

async function restorePublished(record,key) {
  const t=restore(encode(record.edition));
  t.id='public-'+key;
  t.editionKey=key;
  const coverUrl = safe(record.edition.cover);
  // Covers are only shown from Bluesky's own media hosts, where moderation labels apply.
  t.publicCover = coverUrl.startsWith('https://cdn.bsky.app/') || coverUrl.startsWith('https://video.bsky.app/') ? coverUrl : '';
  t.listed=listedIn(record);t.listable=record.$type===COLLECTION;
  publicEditions.set(key,t);
  return t;
}

// ---- My exhibits: the signed-in curator's published editions, read from their own repo ----
let mineRows=[],mineDid='';
const mineKey=r=>r.did+'~'+r.rkey;
async function minePage(){
 const account=(await auth()).currentAccount();
 if(location.hash!=='#/mine')return;
 if(!account){
  mineRows=[];mineDid='';
  main.innerHTML='<section class="wrap page mine"><h1>My exhibits</h1><div class="empty">'+icon('book')+'<p>Sign in with Bluesky to see the exhibitions you’ve published.</p><button class="btn fill" data-do="account">Bluesky sign-in</button></div></section>';
  return;
 }
 main.innerHTML='<section class="wrap page mine"><h1>My exhibits</h1><p class="sub">Editions published from @'+esc(account.handle||account.did)+', read from your repository. Drafts stay in <a class="textlink" href="#/studio">Curator studio</a>.</p><div id="mineList" class="mine-list"><p class="sub" role="status">Loading your exhibitions…</p></div></section>';
 try{
  const rows=await myEditions(account.did);
  if(location.hash!=='#/mine')return;
  mineRows=rows;mineDid=account.did;renderMine();
 }catch{
  const list=$('#mineList');
  if(list)list.innerHTML='<p class="error">Your repository could not be read. Try again in a moment.</p><button class="btn" data-do="mineReload">Try again</button>';
 }
}
function renderMine(){
 const list=$('#mineList');
 if(!list)return;
 if(!mineRows.length){list.innerHTML='<div class="empty">'+icon('book')+'<p>You haven’t published an exhibition yet.</p><a class="btn fill" href="#/studio">Open Curator studio</a></div>';return}
 list.innerHTML=mineRows.map((r,n)=>{
  const e=r.value.edition||{},stops=Array.isArray(e.stops)?e.stops.length:0,when=new Date(r.value.createdAt);
  const current=r.collection===COLLECTION,listed=listedIn(r.value);
  return '<article class="mine-row" data-n="'+n+'"><div class="mine-text"><h2><a href="'+esc(editionPath(r.did,r.rkey))+'">'+esc(String(e.title||'Untitled exhibition').slice(0,140))+'</a></h2>'
   +'<p class="meta">'+[isNaN(when)?'':when.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}),stops+(stops===1?' stop':' stops'),
     current?(listed?'Listed in the Gallery':'Unlisted'):'Published under Plinthy’s old name'].filter(Boolean).map(esc).join(' · ')+'</p></div>'
   +'<div class="actions mine-actions">'
   +(current?'<button class="btn" data-do="mineListing" data-n="'+n+'">'+(listed?'Take out of Gallery':'List in Gallery')+'</button>':'')
   +'<button class="btn danger" data-do="mineDelete" data-n="'+n+'">Delete</button></div>'
   +'<p class="error" role="status"></p></article>';
 }).join('');
}
// Removes local drafts (and their bookmarks) from this browser.
function removeDrafts(ids){
 if(!ids.length)return;
 locals=locals.filter(t=>!ids.includes(t.id));write('tours',locals);
 saved=saved.filter(m=>!ids.includes(m.t));write('saved',saved);count();
 if(ids.includes(read('currentDraft','')))write('currentDraft',locals.at(-1)?.id||'');
}
// Drafts on this device that were published as this edition.
const draftsOf=row=>locals.filter(t=>t.published?.did===row.did&&t.published.rkey===row.rkey);
function mineRow(b){const n=Number(b.dataset.n);return {row:mineRows[n],el:b.closest('.mine-row')}}
async function mineListing(b){
 const {row,el}=mineRow(b);if(!row)return;
 const listed=!listedIn(row.value),status=el.querySelector('.error');
 b.disabled=true;status.textContent='';
 try{
  const saved=await (await auth()).setDirectoryListing(row.did,row.rkey,listed,{uri:'at://'+row.did+'/'+row.collection+'/'+row.rkey,cid:row.cid,value:row.value});
  Object.assign(row,saved);
  const t=publicEditions.get(mineKey(row));if(t)t.listed=listed;
  renderMine();notify(listed?'Listed. It can take a minute to appear in the Gallery.':'Taken out of the Gallery.');
 }catch(error){
  status.textContent=error.message;b.disabled=false;
  if(error.needsGrant){b.dataset.do='enablePublishing';b.textContent='Authorize Gallery changes'}
 }
}
function mineDeleteAsk(b){
 const {row,el}=mineRow(b);if(!row)return;
 const drafts=draftsOf(row);
 el.querySelector('.mine-actions').innerHTML='<span class="sub">Delete this edition from your repository? Its links will stop working.</span>'
  +(drafts.length?'<label class="sub mine-draft"><input type="checkbox" class="alsoDraft" checked> Also delete its tour from Curator studio on this device</label>':'')
  +'<button class="btn danger" data-do="mineDeleteConfirm" data-n="'+b.dataset.n+'">Delete edition</button><button class="btn" data-do="mineCancel">Keep it</button>';
 el.querySelector('[data-do="mineDeleteConfirm"]').focus();
}
async function mineDelete(b){
 const {row,el}=mineRow(b);if(!row)return;
 const status=el.querySelector('.error');
 b.disabled=true;status.textContent='Deleting…';
 try{
  await (await auth()).deleteEdition(row.collection,row.rkey,row.cid);
  const key=mineKey(row);
  publicEditions.delete(key);
  // Bookmarks and drafts that point at the deleted edition: drafts are deleted too if the curator
  // chose that, otherwise they just stop linking to it.
  saved=saved.filter(m=>m.t!=='public-'+key);write('saved',saved);count();
  const drafts=draftsOf(row);
  if(el.querySelector('.alsoDraft')?.checked)removeDrafts(drafts.map(t=>t.id));
  else if(drafts.length){for(const t of drafts){delete t.published;delete t.publishedFingerprint}write('tours',locals)}
  mineRows=mineRows.filter(r=>r!==row);renderMine();notify('Edition deleted.');
 }catch(error){
  status.textContent=error.message;b.disabled=false;
  if(error.needsGrant){b.dataset.do='enablePublishing';b.textContent='Allow deleting'}
 }
}

let routeGeneration=0;

async function route() {
  const generation=++routeGeneration;
  if(dialog.open)dialog.close();
  const params=new URLSearchParams(location.search);
  const viewPath=location.hash.startsWith('#/') ? location.hash.slice(2) :
    params.has('e') ? ['edition',encodeURIComponent(params.get('e')),'walk',params.get('s')||1,params.get('w')||''].join('/') :
    params.has('x') ? ['tour',encodeURIComponent(params.get('x')),'walk',params.get('s')||1,params.get('w')||''].join('/') : '';
  const [view,encodedId,position,stopOrItem,workIndex]=viewPath.split('/');
  const isWalk=position==='walk';
  const pageKey=[view,encodedId,isWalk?'walk':position].join('/');
  if(isWalk && pageKey===last && $('.walk')) {
    jumpToWork(Math.max(0,Number(stopOrItem||1)-1),workIndex ? Number(workIndex)-1 : undefined);
    return;
  }
  resetWalk();
  const changed=pageKey!==last;
  if(changed)comp=false;
  last=pageKey;
  current=null;listingControl();
  count();
  for(const a of document.querySelectorAll('[data-nav]')) {
    a.classList.toggle('active',a.dataset.nav===(['exhibitions','saved','studio','mine'].includes(view) ? view : 'view'));
  }
  if(view==='studio') studio();
  else if(view==='exhibitions'){catalog();loadDirectory()}
  else if(view==='faq')main.innerHTML=faqPage();
  else if(view==='saved') shelf();
  else if(view==='mine') minePage();
  else if(!view||['tour','open','edition'].includes(view)) {
    let refresh=false,t;
    if(view==='edition') {
      try {
        const id=decodeURIComponent(encodedId);
        if(await editionBlocked(id)){if(generation===routeGeneration)missing(BLOCKED);return}
        if(generation!==routeGeneration)return;
        t=publicEditions.get(id);
        if(!t) {
          main.innerHTML='<div class="wrap page"><p role="status">Opening published edition…</p></div>';
          const record=await getEditionByLink(id);
          if(generation!==routeGeneration)return;
          t=await restorePublished(record,id);if(generation!==routeGeneration)return;
          refresh=true;
        }
      } catch {
        if(generation===routeGeneration)missing();
        return;
      }
    } else if(view==='open') {
      if(key!==encodedId) {
        try {shared=restore(encodedId);key=encodedId;refresh=true}
        catch {missing();return}
      }
      t=shared;
    } else t=view ? get(encodedId) : built[0];
    if(generation!==routeGeneration)return;
    if(!t?.stops.length){missing();return}
    current=t;listingControl();
    if(isWalk) {
      const i=Math.min(t.stops.length-1,Math.max(0,Number(stopOrItem||1)-1))||0;
      const j=workIndex && t.stops[i]?.items[+workIndex-1] ? +workIndex-1 : undefined;
      tourWalk(t,i,j);
    } else if(position!==undefined) {
      const i=Number(position)-1;
      if(!Number.isInteger(i)||!t.stops[i]){missing();return}
      reader(t,i,Number(stopOrItem||1)-1);
    } else {
      home(t);
    }
    if(refresh&&!isWalk)enrich(t,t.stops,false);
  } else missing();
  document.title=(current?tourTitle(current):view==='studio'?'Curator studio':view==='saved'?'Saved stops':view==='faq'?'Frequently asked questions':view==='mine'?'My exhibits':'Exhibitions')+' · Plinthy';
  if(changed&&!isWalk){window.scrollTo(0,0);main.focus({preventScroll:true})}
  if(view==='studio')focusEditor();
}
document.addEventListener('click',e=>{if(e.target.closest('.skip')){e.preventDefault();main.focus();main.scrollIntoView();return}const b=e.target.closest('[data-do]');if(!b){if(e.target===dialog)dialog.close();return}const i=Number(b.dataset.i),act=b.dataset.do;
 switch(act){
 case 'listingSettings':modal('Gallery visibility',directoryChoice(current.listed)+'<p class="error" role="status" id="listingStatus"></p><button class="btn fill" data-do="saveVisibility">Save visibility</button>');break;
 case 'saveVisibility':saveVisibility();break;
 case 'settings':showSettings();break;
 case 'intakeAdd':chainAdd($('#intakeLinks'));break;
 case 'pickCover':showCoverPicker(i);break;
 case 'useCover':{
  const stop=draft.stops[i];stop.coverWork=Number(b.dataset.work);stop.coverImage=Number(b.dataset.image);
  persist(draft);dialog.close();chain();document.querySelector('[data-do="pickCover"][data-i="'+i+'"]')?.focus();break;
 }
 case 'account':openAccount();break;
 case 'chooseHandle':$('#handle').value=b.dataset.handle;$('#suggestions').hidden=true;$('#handle').focus();break;
 case 'signOut':auth().then(m=>m.signOut()).then(()=>dialog.close()).catch(()=>notify('Could not sign out. Try again.'));break;
 case 'close':dialog.close();break;
 case 'playMedia':playMedia(b.closest('.media-box'));break;
 case 'shareWalkStop':share(current,i,undefined,true);break;
 case 'shareWork':share(current,i,+b.dataset.j,true);break;
 case 'workUp':case 'workDown':case 'featureWork':arrangeWork(i,+b.dataset.j,act);break;
 case 'publish':showPublication();break;
 case 'publishConfirm':publishCurrent();break;
 case 'enablePublishing':auth().then(m=>m.enablePublishing()).catch(()=>notify('Could not start publishing authorization.'));break;
 case 'downloadCover':downloadCard(publishingTour);break;
 case 'downloadCard':downloadCard(shareTour,shareDesigner);break;
 case 'mineReload':minePage();break;
 case 'mineListing':mineListing(b);break;
 case 'mineDelete':mineDeleteAsk(b);break;
 case 'mineDeleteConfirm':mineDelete(b);break;
 case 'mineCancel':renderMine();break;
 case 'threadPreview':threadPreview();break;
 case 'threadPost':postCurrentThread();break;
 case 'threadReset':write('threads',{...read('threads',{}),[threadJob.key]:undefined});threadPreview();break;
 case 'index':modal('Tour index',current.stops.map((s,n)=>'<a data-do="close" class="indexitem" href="'+link(current,n)+'"><span class="meta">'+pad(n+1)+'</span>'+esc(s.title)+'</a>').join(''));break;
 case 'enlarge':dialog.className='light';$('#dialogbody').innerHTML='<div class="row"><span>'+esc(b.dataset.alt)+'</span>'+closeButton+'</div>'+pic(b.dataset.src,b.dataset.alt);dialog.showModal();break;
 case 'compare':comp=!comp;reader(current,stopNo,recordNo);break;
 case 'layout':layout=b.dataset.layout;write('layout',layout);home(current);break;
 case 'mark':{const t=get(b.dataset.t),s=stopKey(t,i),on=marked(t,i);if(!on&&t===shared&&!locals.some(v=>v.id===t.id)){locals.push(t);write('tours',locals)}saved=saved.filter(m=>!(m.t===t.id&&m.s===s));if(!on)saved.push({t:t.id,s});write('saved',saved);count();b.setAttribute('aria-pressed',String(!on));b.setAttribute('aria-label',(on?'Save ':'Unsave ')+t.stops[i].title);if(location.hash==='#/saved')shelf();notify(on?'Bookmark removed':'Stop saved');break}
 case 'share':share(current);break;case 'shareStop':share(current,stopNo,recordNo);break;case 'shareDraft':share(draft);break;
 case 'copy':$('#shareurl').select();navigator.clipboard?.writeText($('#shareurl').value).then(()=>notify('Link copied')).catch(()=>notify('Select the link and copy it.'));break;
 case 'editTour':case 'copyTour':openEditor(current,i,+b.dataset.j,act==='copyTour');break;
 case 'new':persist(blank());studio();$('[data-field="title"]').select();break;
 case 'fromThread':threadIntake();break;
 case 'threadBreak':threadBreak(i);break;
 case 'threadCreate':threadCreate();break;
 case 'deleteDraft':modal('Delete this tour?','<p class="sub">“'+esc(draft.title||'Untitled exhibition')+'” and its saved stops will be removed from this browser.'
   +(draft.published?' Its published edition stays online; delete that from <a class="textlink" href="#/mine" data-do="close">My exhibits</a>.':'')+'</p>'
   +'<div class="actions"><button class="btn danger" data-do="deleteDraftConfirm">Delete tour</button><button class="btn" data-do="close">Keep it</button></div>');break;
 case 'deleteDraftConfirm':removeDrafts([draft.id]);dialog.close();studio();notify('Tour deleted');break;
 case 'example':addExampleStops();break;
 case 'chainRemove':chainRemove(i,+b.dataset.j);break;
 case 'up':case 'down':case 'remove':{const s=draft.stops;if(act==='remove'){const k=stopKey(draft,i);saved=saved.filter(m=>m.t!==draft.id||m.s!==k);write('saved',saved);s.splice(i,1);count()}else{const n=i+(act==='up'?-1:1);if(n>=0&&n<s.length)[s[i],s[n]]=[s[n],s[i]]}persist(draft);sequence();break}
 }});
document.addEventListener('input',e=>{
 const el=e.target;
 if (el.matches('select[data-stop]')) return;
 if (el.id==='handle') {scheduleSuggestions(el);return}
 if (el.dataset.chainAdd!==undefined) {el.removeAttribute('aria-invalid');el.parentElement.querySelector('.chain-error').textContent='';return}
 if(el.id==='intakeLinks'){el.removeAttribute('aria-invalid');el.parentElement.querySelector('.chain-error').textContent='';return}
 if (el.dataset.chainTitle!==undefined) {const i=+el.dataset.i,s=draft.stops[i];if(!s)return;s.title=el.value;delete s.autoTitle;persist(draft);const row=$('#sequence details[data-stop-index="'+i+'"]');if(row){row.querySelector('summary').textContent=pad(i+1)+'  '+s.title;const f=row.querySelector('[data-stop="title"]');if(f)f.value=s.title}return}
 if (el.dataset.entry) {
  const item=draft.stops[+el.dataset.i]?.items[+el.dataset.j];
  if (!item) return;
  let value=el.value;
  if (el.dataset.entry==='originalUrl') {
   value=value.trim();
   let valid=!value;
   try { valid=new URL(value).protocol==='https:' } catch {}
   el.setCustomValidity(valid?'':'Enter a full HTTPS URL.');
   if (!valid) return;
  }
  item[el.dataset.entry]=value;
  persist(draft);
  return;
 }
if(el.dataset.field){draft[el.dataset.field]=el.value;persist(draft);if(el.dataset.field==='title')studioChoices()}if(el.dataset.stop){const i=+el.dataset.i,s=draft.stops[i];s[el.dataset.stop]=el.value;if(el.dataset.stop==='title'){delete s.autoTitle;el.closest('details').querySelector('summary').textContent=pad(i+1)+'  '+s.title}persist(draft)}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.dataset?.chainAdd!==undefined){e.preventDefault();chainAdd(e.target)}});
// Single-line fields can glue pasted lines together, so a multi-line paste is inserted with the
// line breaks turned into spaces (chainAdd splits on whitespace).
document.addEventListener('paste',e=>{const el=e.target;if(el.dataset?.chainAdd===undefined)return;const text=e.clipboardData?.getData('text')||'';if(/\s/.test(text.trim())){e.preventDefault();el.setRangeText(text.trim().replace(/\s+/g,' '),el.selectionStart,el.selectionEnd,'end')}setTimeout(()=>chainAdd(el))});
document.addEventListener('focusout',e=>{if(e.target.dataset?.chainAdd!==undefined&&e.target.value.trim()&&e.target.isConnected)chainAdd(e.target)});
document.addEventListener('focusout',e=>{if(e.target.dataset.entry==='originalUrl'&&!e.target.validity.valid)e.target.reportValidity()});
document.addEventListener('change',e=>{
 const el=e.target;
 if(el.id==='choose'){write('currentDraft',el.value);studio()}
 if(el.id==='jump-stop' && current) location.hash=walkLink(current,+el.value);
 if(el.dataset.stop==='layout'){draft.stops[+el.dataset.i].layout=el.value;persist(draft)}
 if(el.hasAttribute('data-move-work') && el.value!=='') arrangeWork(+el.dataset.i,+el.dataset.j,'moveWork',+el.value);
});
document.addEventListener('keydown',e=>{if(!$('.reader')||dialog.open||e.altKey||e.ctrlKey||e.metaKey)return;const n=stopNo+({'ArrowRight':1,'ArrowLeft':-1}[e.key]||0);if(n!==stopNo&&current.stops[n]){e.preventDefault();location.hash=link(current,n)}});
let searchTimer;
let pendingSearch;
const auth = () => import('./auth.js');

function openAccount() {
 const button = $('#account');
 if (button.dataset.signed) {
  modal('Bluesky account','<p class="sub">'+esc(button.textContent)+'</p><div class="actions"><a class="btn fill" href="#/mine" data-do="close">My exhibits</a><button class="btn" data-do="signOut">Sign out</button></div>');
  return;
 }
 modal('Sign in with Bluesky', '<form class="sign-in"><label class="field">Bluesky handle'
   +'<input id="handle" name="handle" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="name.bsky.social" aria-controls="suggestions" aria-describedby="handleHint"></label>'
   +'<p class="sub" id="handleHint">Type a handle or a display name, then choose an account.</p>'
   +'<ul id="suggestions" aria-label="Suggested accounts" hidden></ul>'
   +'<p class="error" id="authStatus" role="status"></p>'
   +'<div class="actions"><button type="submit" class="btn fill">Continue to Bluesky</button></div></form>');
 $('#handle').focus();
}

function accountSuggestion(actor) {
 const name=actor.displayName?.trim() || actor.handle;
 const initial=Array.from(name)[0] || '@';
 const photo=typeof actor.avatar==='string' && /^https:\/\//i.test(actor.avatar)
   ? '<img src="'+esc(actor.avatar)+'" alt="" width="40" height="40" referrerpolicy="no-referrer">' : '';
 return '<li><button type="button" data-do="chooseHandle" data-handle="'+esc(actor.handle)+'">'
   +'<span class="suggestion-photo" aria-hidden="true">'+esc(initial)+photo+'</span>'
   +'<span class="suggestion-name"><strong>'+esc(name)+'</strong><span class="sub">@'+esc(actor.handle)+'</span></span>'
   +'</button></li>';
}

function scheduleSuggestions(field) {
 clearTimeout(searchTimer);
 pendingSearch?.abort();
 const list = $('#suggestions');
 list.replaceChildren();
 list.hidden = true;
 const query = field.value.trim().replace(/^@/,'');
 if (query.length < 2) return;
 const controller = new AbortController();
 pendingSearch = controller;
 searchTimer = setTimeout(async () => {
  try {
   const actors = await (await auth()).getSuggestions(query,controller.signal);
   if (controller.signal.aborted || !dialog.open || !list.isConnected) return;
   list.innerHTML = actors.map(accountSuggestion).join('');
   for(const img of list.querySelectorAll('img'))img.addEventListener('error',()=>img.remove(),{once:true});
   list.hidden = !actors.length;
  } catch {
   // A failed lookup still allows the visitor to enter a full handle.
  }
 }, 260);
}

document.addEventListener('plinthy-account', event => {
 const button = $('#account');
 signedHandle = event.detail?.handle || '';
 signedDid = event.detail?.did || '';listingControl();
 if (location.hash==='#/mine' && mineDid!==signedDid) minePage();
 if (current?.editionKey && $('.hero')) home(current);
 button.textContent = signedHandle ? '@'+signedHandle : event.detail ? 'Bluesky account' : 'Bluesky sign-in';
 if (event.detail) button.dataset.signed = 'true';
 else delete button.dataset.signed;
 const curator = $('[data-field="curator"]');
 if (curator && signedHandle && !locals.includes(draft) && draft.curator === 'Independent curator') {
  draft.curator = '@'+signedHandle;
  curator.value = draft.curator;
 }
});
document.addEventListener('submit', event => {
 if (!event.target.matches('.thread-intake')) return;
 event.preventDefault();
 findThread(event.target);
});
document.addEventListener('input', event => { if (event.target.id === 'threadSizes' && threadData) threadSizes(event.target.value); });
document.addEventListener('change', event => {
 if (event.target.id !== 'threadRoot' || !threadData) return;
 threadData.includeRoot = event.target.checked;
 threadSizes($('#threadSizes').value);
});
document.addEventListener('submit', async event => {
 if (!event.target.matches('.sign-in')) return;
 event.preventDefault();
 const field = $('#handle'), status = $('#authStatus'), button = event.submitter;
 button.disabled = true;
 status.textContent = 'Opening Bluesky authorization…';
 try {
  await (await auth()).signIn(field.value);
 } catch (error) {
  status.textContent = error.message === 'Enter your full handle, such as name.bsky.social.'
    ? error.message : 'Bluesky authorization could not start. Check your handle and try again.';
  button.disabled = false;
 }
});
dialog.addEventListener('keydown', event => {
 if (!event.target.closest('.sign-in') || !['ArrowDown','ArrowUp'].includes(event.key)) return;
 const options = Array.from(document.querySelectorAll('#suggestions:not([hidden]) button'));
 if (!options.length) return;
 event.preventDefault();
 const index = options.indexOf(event.target);
 const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
 if (next >= 0 && next < options.length) options[next].focus();
 else $('#handle').focus();
});
dialog.addEventListener('close', () => {
 clearTimeout(searchTimer);
 pendingSearch?.abort();
});

for (const t of built) enrich(t,t.stops,false);
const oauthReturn = /^#(?:code|state|error|iss)=/.test(location.hash);
if (oauthReturn || localStorage.getItem('plinthy.oauthAttempted')) {
 auth().then(m=>m.restoreAccount()).catch(()=>notify('Bluesky sign-in could not be restored.')).finally(route);
} else route();
window.addEventListener('hashchange',route);
