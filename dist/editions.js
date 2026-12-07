import {getRecord} from './atproto.js';

export const COLLECTION = 'party.funferall.plinthy.exhibition';
// Editions published before the move to plinthy.funferall.party stay readable.
const LEGACY_COLLECTIONS = ['site.chatgpt.funferall.plinthy.exhibition','site.chatgpt.funferall.vitrine-simcluster.exhibition'];
const READ_COLLECTIONS = [COLLECTION, ...LEGACY_COLLECTIONS];
export const PUBLISH_SCOPE = 'repo:' + COLLECTION + '?action=create';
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

function checkRecord(record, uri, collection) {
  if (record.uri !== uri || record.value?.$type !== collection || record.value.edition?.v !== 3) {
    throw Error('Edition not found');
  }
  return record.value;
}

async function readEdition(value, collection) {
  const uri = editionUri(value, collection);
  const record = await getRecord(uri, AbortSignal.timeout(6500));
  return checkRecord(record, uri, collection);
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

export async function getEditionByLink(value) {
  let lastError;
  for (const collection of READ_COLLECTIONS) {
    try { return await getEdition(value, collection); }
    catch (error) { lastError = error; }
  }
  throw lastError;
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

// Ask Plinthy's index to read a just-published edition from its owner's PDS.
// The scheduled Jetstream sync would find it within minutes anyway.
export function announceEdition(did, rkey) {
  return fetch('/api/notify',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({uri:'at://'+did+'/'+COLLECTION+'/'+rkey})}).catch(()=>{});
}

// Other published editions that exhibit the same source record, from Plinthy's own index.
export function relatedEditions(subject) {
  if (!/^at:\/\/did:/.test(subject || '')) return Promise.resolve([]);
  if (!rows.has(subject)) {
    const task = fetch('/api/backlinks?'+new URLSearchParams({subject}),{signal:AbortSignal.timeout(6500)})
      .then(res=>{ if (!res.ok) throw Error('Index unavailable'); return res.json(); })
      .then(data=>{
        const seen = new Set();
        return (data.editions || []).flatMap(row=>{
          if (!READ_COLLECTIONS.includes(row.collection)) return [];
          let url;
          try { url = editionPath(row.did,row.rkey,Number.isInteger(row.stop) ? row.stop : undefined); } catch { return []; }
          if (seen.has(url)) return [];
          seen.add(url);
          return [{title:String(row.title || 'Exhibition').slice(0,140),url}];
        });
      })
      .catch(()=>{rows.delete(subject);return []});
    if(rows.size>=100) rows.delete(rows.keys().next().value);
    rows.set(subject,task);
  }
  return rows.get(subject);
}
