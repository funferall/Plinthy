export const COLLECTION = 'site.chatgpt.funferall.vitrine-simcluster.exhibition';
export const PUBLISH_SCOPE = 'repo:' + COLLECTION + '?action=create';
const DIRECTORY = 'https://slingshot.microcosm.blue/xrpc/';
const LINKS = 'https://constellation.microcosm.blue/xrpc/';
const editions = new Map();
const rows = new Map();

function editionParts(value) {
  const match=/^(did:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9.:%-]+))~([a-zA-Z0-9._-]{1,120})$/.exec(value || '');
  if (!match) throw Error('Invalid edition link');
  return {did:match[1],rkey:match[2]};
}

export function editionPath(did,rkey,stop,work) {
  const params=new URLSearchParams({e:did+'~'+rkey});
  if (Number.isInteger(stop)) params.set('s',String(stop+1));
  if (Number.isInteger(work)) params.set('w',String(work+1));
  return '/?'+params.toString().replace(/%3A/gi,':');
}

export function editionUri(value) {
  const {did,rkey}=editionParts(value);
  return 'at://'+did+'/'+COLLECTION+'/'+rkey;
}

async function getJSON(host, method, params, timeout=6500) {
  const url=new URL(host+method);
  url.search=new URLSearchParams(params);
  const res=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(timeout)});
  if (!res.ok) throw Error('Public record service is unavailable.');
  return res.json();
}

async function publicRecord(uri,did,rkey) {
  try {
    const identity=await getJSON(DIRECTORY,'blue.microcosm.identity.resolveMiniDoc',{identifier:did});
    const pds=new URL(identity.pds);
    if (pds.protocol!=='https:' || pds.username || pds.password || pds.port || identity.did!==did) throw Error('Invalid PDS');
    return await getJSON(pds.origin+'/xrpc/','com.atproto.repo.getRecord',{repo:did,collection:COLLECTION,rkey});
  } catch {
    return getJSON(DIRECTORY,'blue.microcosm.repo.getRecordByUri',{at_uri:uri});
  }
}

export function getEdition(value) {
  if (!editions.has(value)) {
    const {did,rkey}=editionParts(value);
    const uri=editionUri(value);
    const task=publicRecord(uri,did,rkey).then(record=>{
      if (record.uri!==uri || record.value?.$type!==COLLECTION || record.value.edition?.v!==3) throw Error('Edition not found');
      return record.value;
    }).catch(error=>{editions.delete(value);throw error});
    if (editions.size>=100) editions.delete(editions.keys().next().value);
    editions.set(value,task);
  }
  return editions.get(value);
}

export async function editionKey(edition) {
  const bytes=new TextEncoder().encode(JSON.stringify(edition));
  if (bytes.length>90000) throw Error('This edition exceeds 90 KB. Split it into two tours.');
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return 'e'+Array.from(new Uint8Array(digest).slice(0,12),n=>n.toString(16).padStart(2,'0')).join('');
}

export function rememberEdition(did,rkey,record) {
  editions.set(did+'~'+rkey,Promise.resolve(record));
  rows.clear();
}

export function relatedEditions(subject) {
  if (!/^at:\/\/did:/.test(subject || '')) return Promise.resolve([]);
  if (!rows.has(subject)) {
    const task=getJSON(LINKS,'blue.microcosm.links.getBacklinks',{subject,source:COLLECTION+':.sourceRefs[]',limit:12})
      .then(async ({records=[]})=>{
        const variants=await Promise.allSettled(records.filter(r=>r.collection===COLLECTION).map(async r=>{
          const record=await getEdition(r.did+'~'+r.rkey);
          const stop=record.edition.stops.findIndex(s=>s.items.some(a=>a.sourceRef===subject));
          if (stop===-1) return null;
          return {title:String(record.edition.title || 'Exhibition').slice(0,140),url:editionPath(r.did,r.rkey,stop)};
        }));
        return variants.flatMap(r=>r.status==='fulfilled'&&r.value?[r.value]:[]);
      }).catch(()=>{rows.delete(subject);return []});
    if(rows.size>=100) rows.delete(rows.keys().next().value);
    rows.set(subject,task);
  }
  return rows.get(subject);
}
