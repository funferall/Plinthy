export const COLLECTION = 'site.chatgpt.funferall.plinthy.exhibition';
const LEGACY_COLLECTION = 'site.chatgpt.funferall.vitrine-simcluster.exhibition';
const READ_COLLECTIONS = [COLLECTION, LEGACY_COLLECTION];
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

export function editionUri(value, collection = COLLECTION) {
  const {did,rkey}=editionParts(value);
  return 'at://'+did+'/'+collection+'/'+rkey;
}

async function getJSON(host, method, params, timeout=6500) {
  const url=new URL(host+method);
  url.search=new URLSearchParams(params);
  const res=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(timeout)});
  if (!res.ok) throw Error('Public record service is unavailable.');
  return res.json();
}

function checkRecord(record, uri, collection) {
  if (record.uri !== uri || record.value?.$type !== collection || record.value.edition?.v !== 3) {
    throw Error('Edition not found');
  }
  return record.value;
}

async function readEdition(value, collection) {
  const {did,rkey} = editionParts(value);
  const uri = editionUri(value, collection);
  // Slingshot resolves repository ownership and supports cold reads of old editions.
  // Read the publisher's PDS first so a just-published edition opens immediately.
  try {
    const identity = await getJSON(DIRECTORY,'blue.microcosm.identity.resolveMiniDoc',{identifier:did});
    const pds = new URL(identity.pds);
    if (pds.protocol !== 'https:' || pds.username || pds.password || pds.port || identity.did !== did) {
      throw Error('Invalid PDS');
    }
    const record = await getJSON(pds.origin+'/xrpc/','com.atproto.repo.getRecord',{repo:did,collection,rkey});
    return checkRecord(record,uri,collection);
  } catch {
    const record = await getJSON(DIRECTORY,'blue.microcosm.repo.getRecordByUri',{at_uri:uri});
    return checkRecord(record,uri,collection);
  }
}

export function getEdition(value, collection = COLLECTION) {
  if (!READ_COLLECTIONS.includes(collection)) return Promise.reject(Error('Unsupported exhibition type'));
  const cacheKey = collection+':'+value;
  if (!editions.has(cacheKey)) {
    const task = readEdition(value,collection).catch(error=>{
      editions.delete(cacheKey);
      throw error;
    });
    if (editions.size >= 100) editions.delete(editions.keys().next().value);
    editions.set(cacheKey,task);
  }
  return editions.get(cacheKey);
}

export function getEditionByLink(value) {
  return getEdition(value).catch(()=>getEdition(value,LEGACY_COLLECTION));
}

export async function editionKey(edition) {
  const bytes=new TextEncoder().encode(JSON.stringify(edition));
  if (bytes.length>90000) throw Error('This edition exceeds 90 KB. Split it into two tours.');
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return 'e'+Array.from(new Uint8Array(digest).slice(0,12),n=>n.toString(16).padStart(2,'0')).join('');
}

export function rememberEdition(did,rkey,record) {
  editions.set(COLLECTION+':'+did+'~'+rkey,Promise.resolve(record));
  rows.clear();
}

export function relatedEditions(subject) {
  if (!/^at:\/\/did:/.test(subject || '')) return Promise.resolve([]);
  if (!rows.has(subject)) {
    const lookups = READ_COLLECTIONS.map(collection => getJSON(LINKS,'blue.microcosm.links.getBacklinks',{
      subject,source:collection+':.sourceRefs[]',limit:12
    }));
    const task = Promise.allSettled(lookups).then(async results=>{
      if (results.every(result=>result.status === 'rejected')) throw Error('Backlinks unavailable');
      const records = results.flatMap(result=>result.status === 'fulfilled' ? result.value.records || [] : []);
      const seen = new Set();
      const variants = await Promise.allSettled(records.filter(r=>READ_COLLECTIONS.includes(r.collection)).map(async r=>{
        const record = await getEdition(r.did+'~'+r.rkey,r.collection);
        const stop = record.edition.stops.findIndex(s=>s.items.some(a=>a.sourceRef===subject));
        if (stop === -1) return null;
        const url = editionPath(r.did,r.rkey,stop);
        if (seen.has(url)) return null;
        seen.add(url);
        return {title:String(record.edition.title || 'Exhibition').slice(0,140),url};
      }));
      return variants.flatMap(r=>r.status === 'fulfilled' && r.value ? [r.value] : []);
    }).catch(()=>{rows.delete(subject);return []});
    if(rows.size>=100) rows.delete(rows.keys().next().value);
    rows.set(subject,task);
  }
  return rows.get(subject);
}
