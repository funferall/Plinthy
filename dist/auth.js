import {COLLECTION,READ_COLLECTIONS,PUBLISH_SCOPE,DELETE_SCOPES,editionKey,rememberEdition,forgetEdition} from './editions.js';
import {DIRECTORY_LINK} from './discovery.js';
const api = 'https://public.api.bsky.app/xrpc/';
let clientPromise;
let session;
let account;
// Must stay within the scope in oauth-client-metadata.json, or Bluesky rejects sign-in (invalid_scope).
const DIRECTORY_SCOPE='repo:'+COLLECTION+'?action=update';
const READ_POSTS = 'rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview';
const THREAD_SCOPES = ['repo:app.bsky.feed.post?action=create','blob:image/*',READ_POSTS];
const SCOPE = ['atproto',PUBLISH_SCOPE,DIRECTORY_SCOPE,...DELETE_SCOPES,...THREAD_SCOPES].join(' ');

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const { BrowserOAuthClient, XrpcHandleResolver } = await import('./vendor/oauth-client.js');
      const options = {
        handleResolver: new XrpcHandleResolver("https://public.api.bsky.app"),
        onSessionDeleted(did) {
          if (session?.sub === did) setAccount();
        },
      };
      if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
        return new BrowserOAuthClient(options);
      }
      const response = await fetch('./oauth-client-metadata.json', {cache:'no-cache'});
      if (!response.ok) throw Error('OAuth client configuration is unavailable.');
      const clientMetadata = await response.json();
      return new BrowserOAuthClient({...options,clientMetadata});
    })().catch(error => {
      clientPromise = undefined;
      throw error;
    });
  }
  return clientPromise;
}

async function publicApi(method, params, signal) {
  const response = await fetch(api + method + '?' + new URLSearchParams(params), {signal});
  if (!response.ok) throw Error('Bluesky could not complete the lookup.');
  return response.json();
}

function setAccount(nextSession, handle = '') {
  session = nextSession;
  account = session ? {did:session.sub,handle} : undefined;
  document.dispatchEvent(new CustomEvent('plinthy-account', {detail:account}));
}

export async function getSuggestions(query, signal) {
  const results = await publicApi('app.bsky.actor.searchActorsTypeahead', {q:query,limit:6}, signal);
  return results.actors || [];
}

export function currentAccount() { return account; }

export async function restoreAccount() {
  const oauthParams = new URLSearchParams(location.hash.slice(1));
  const isCallback = oauthParams.has('state') && (oauthParams.has('code') || oauthParams.has('error'));
  if (!isCallback && !localStorage.getItem('plinthy.oauthAttempted')) return;
  try {
    const client = await getClient();
    const result = await client.init();
    if (!result) return;
    const {session: nextSession} = result;
    let handle = '';
    try {
      const profile = await publicApi('app.bsky.actor.getProfile',{actor:nextSession.sub},AbortSignal.timeout(5000));
      if (profile.did === nextSession.sub) handle = profile.handle;
    } catch {
      const identity = await client.identityResolver.resolve(nextSession.sub,{signal:AbortSignal.timeout(5000)}).catch(()=>null);
      handle = identity?.handle || '';
    }
    setAccount(nextSession,handle === 'handle.invalid' ? '' : handle);
  } finally {
    if (isCallback) {
      const route = sessionStorage.getItem('plinthy.oauthReturn');
      sessionStorage.removeItem('plinthy.oauthReturn');
      if (route?.startsWith('#/')) location.hash=route;
    }
  }
}

export async function signIn(value) {
  const handle = value.trim().replace(/^@/,'').toLowerCase();
  if (!/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*$/.test(handle) || handle.length>253) {
    throw Error('Enter your full handle, such as name.bsky.social.');
  }
  const client = await getClient();
  localStorage.setItem('plinthy.oauthAttempted','1');
  sessionStorage.setItem('plinthy.oauthReturn',location.hash || '#/');
  // Ask for everything Plinthy does at sign-in (publish editions, post threads), so signing in is
  // the only Bluesky approval a curator sees.
  await client.signInRedirect(handle,{scope:SCOPE,signal:AbortSignal.timeout(15000)});
}

export async function enablePublishing() {
  if (!session || !account) throw Error('Sign in to Bluesky first.');
  const oauth = await getClient();
  localStorage.setItem('plinthy.oauthAttempted','1');
  // The OAuth redirect lands on the site root, so remember an edition opened by ?e= as a hash route.
  const edition=new URLSearchParams(location.search).get('e');
  sessionStorage.setItem('plinthy.oauthReturn',location.hash || (edition ? '#/edition/'+encodeURIComponent(edition) : '#/studio'));
  // Accounts signed in before Plinthy asked for everything at sign-in: one grant covers publishing
  // and thread posting, so re-authorizing for one never drops the other.
  await oauth.signInRedirect(account.did,{scope:SCOPE,signal:AbortSignal.timeout(15000)});
}

// Read through the poster's PDS. Never substitute public data on a failed grant.
export async function readThreadPosts(did, params) {
  const reader=session;
  if (!reader || reader.sub!==did) throw Error('Sign in again before composing this thread.');
  const grantError=()=>Object.assign(Error('Allow Plinthy to look up posts as your signed-in Bluesky account, then reopen the thread preview.'),{needsGrant:true});
  const granted=(await reader.getTokenInfo()).scope.split(/\s+/);
  if (!granted.some(scope=>scope==='transition:generic' || scope===READ_POSTS ||
      scope.split('?')[0]==='rpc:app.bsky.feed.getPosts' &&
      new URLSearchParams(scope.split('?')[1]).get('aud')==='did:web:api.bsky.app#bsky_appview')) throw grantError();
  const response=await reader.fetchHandler('/xrpc/app.bsky.feed.getPosts?'+params,{
    headers:{'atproto-proxy':'did:web:api.bsky.app#bsky_appview'},
    cache:'no-store', signal:AbortSignal.timeout(20000)
  });
  if (response.status===401 || response.status===403)
    throw grantError();
  if (!response.ok) throw Error('Bluesky could not load posts for this account. Please try again.');
  const {posts}=await response.json();
  if (!Array.isArray(posts) || reader!==session) throw Error('Reopen the preview to check these posts again.');
  return posts;
}

// Posting to the curator's own Bluesky account, for thread.js.
export async function threadApi() {
  const signedSession=session;
  if (!signedSession || !account?.handle) throw Error('Sign in with your Bluesky handle first.');
  const granted=(await signedSession.getTokenInfo()).scope.split(/\s+/);
  const canPost=granted.some(s=>s.startsWith('repo:app.bsky.feed.post')||s==='transition:generic');
  const canUpload=granted.some(s=>s.startsWith('blob')||s==='transition:generic');
  if (!canPost || !canUpload) throw Object.assign(Error('Allow Plinthy to post to your Bluesky account first.'),{needsGrant:true});
  const call=async (path,init)=>{
    const res=await signedSession.fetchHandler(path,init);
    if (res.status===401 || res.status===403) throw Object.assign(Error('Allow Plinthy to post to your Bluesky account first.'),{needsGrant:true});
    const body=await res.json().catch(()=>({}));
    if (!res.ok) throw Error(body.message || 'Bluesky did not accept the post. Try again to continue the thread.');
    return body;
  };
  return {
    did:signedSession.sub, handle:account.handle,
    createRecord:record=>call('/xrpc/com.atproto.repo.createRecord',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({repo:signedSession.sub,collection:'app.bsky.feed.post',record})}),
    uploadBlob:async blob=>(await call('/xrpc/com.atproto.repo.uploadBlob',{method:'POST',headers:{'content-type':blob.type||'image/png'},body:blob})).blob,
  };
}

// A listed edition links to Plinthy's directory address; an unlisted one has no `directory` field.
function withListing(value, listed) {
  const {directory, directoryListed, ...rest} = value;
  return listed ? {...rest, directory:DIRECTORY_LINK} : rest;
}

export async function publishEdition(edition, listed=false) {
  const signedSession=session;
  if (!signedSession || !account?.handle) throw Error('Sign in with a Bluesky handle before publishing.');
  const tokens=await signedSession.getTokenInfo();
  if (!tokens.scope.split(/\s+/).includes(PUBLISH_SCOPE)) {
    throw Object.assign(Error('Authorize publishing to your ATProto repository first.'),{needsGrant:true});
  }
  const rkey=await editionKey(edition);
  const sourceRefs=[...new Set(edition.stops.flatMap(stop=>stop.items.map(item=>item.sourceRef).filter(Boolean)))];
  const record=withListing({$type:COLLECTION,edition,sourceRefs,createdAt:new Date().toISOString()},listed);
  const uri='at://'+signedSession.sub+'/'+COLLECTION+'/'+rkey;
  const result=await signedSession.fetchHandler('/xrpc/com.atproto.repo.createRecord',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({repo:signedSession.sub,collection:COLLECTION,rkey,record,validate:false})
  });
  if (!result.ok) {
    if (result.status===401 || result.status===403) throw Object.assign(Error('Authorize publishing to your ATProto repository first.'),{needsGrant:true});
    // The same content was published before (the record key is its hash): keep that record.
    const search=new URLSearchParams({repo:signedSession.sub,collection:COLLECTION,rkey});
    const previous=await signedSession.fetchHandler('/xrpc/com.atproto.repo.getRecord?'+search).catch(()=>null);
    if (!previous?.ok) throw Error('Publication failed. Your draft is saved. Please try again.');
    const existing=await previous.json();
    if (existing.uri!==uri || await editionKey(existing.value?.edition)!==rkey) throw Error('Publication could not be confirmed.');
    if ((existing.value.directory===DIRECTORY_LINK)!==listed) await setDirectoryListing(signedSession.sub,rkey,listed,existing);
    else rememberEdition(signedSession.sub,rkey,existing.value);
  } else {
    const saved=await result.json();
    if (saved.uri!==uri) throw Error('Publication could not be confirmed.');
    rememberEdition(signedSession.sub,rkey,record);
  }
  return {did:signedSession.sub,rkey};
}

// The edition content and its stable link stay unchanged when its owner changes discovery.
export async function setDirectoryListing(did,rkey,listed,existing) {
  const active=session;
  if(!active || active.sub!==did)throw Error('Sign in as the curator of this edition.');
  if(!(await active.getTokenInfo()).scope.split(/\s+/).includes(DIRECTORY_SCOPE)){
    throw Object.assign(Error('Authorize changing directory visibility first.'),{needsGrant:true});
  }
  const params={repo:did,collection:COLLECTION,rkey};
  if(!existing){
    const read=await active.fetchHandler('/xrpc/com.atproto.repo.getRecord?'+new URLSearchParams(params));
    if(!read.ok)throw Error('The published edition could not be read.');
    existing=await read.json();
  }
  if(existing.uri!=='at://'+did+'/'+COLLECTION+'/'+rkey || !existing.cid || existing.value?.$type!==COLLECTION)throw Error('Unexpected edition.');
  const record=withListing(existing.value,listed);
  const result=await active.fetchHandler('/xrpc/com.atproto.repo.putRecord',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({...params,record,swapRecord:existing.cid,validate:false})});
  if(!result.ok)throw Error('Visibility could not be saved. Reopen the edition and try again.');
  rememberEdition(did,rkey,record);
  const saved=await result.json().catch(()=>({}));
  return {value:record,cid:saved.cid||existing.cid};
}

// Deletes one of the signed-in curator's own edition records. cid: the version the curator saw,
// so a record changed in the meantime isn't deleted unseen.
export async function deleteEdition(collection,rkey,cid) {
  const active=session;
  if(!active)throw Error('Sign in to Bluesky first.');
  if(!READ_COLLECTIONS.includes(collection))throw Error('That is not a Plinthy exhibition record.');
  const scope='repo:'+collection+'?action=delete';
  if(!(await active.getTokenInfo()).scope.split(/\s+/).includes(scope)){
    throw Object.assign(Error('Allow Plinthy to delete your exhibitions first.'),{needsGrant:true});
  }
  const result=await active.fetchHandler('/xrpc/com.atproto.repo.deleteRecord',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({repo:active.sub,collection,rkey,...(cid?{swapRecord:cid}:{})})});
  if(result.status===401 || result.status===403)throw Object.assign(Error('Allow Plinthy to delete your exhibitions first.'),{needsGrant:true});
  if(!result.ok){
    const body=await result.json().catch(()=>({}));
    throw Error(body.error==='InvalidSwap'?'This edition changed since the list was loaded. Reload the list and try again.':'The edition could not be deleted. Try again.');
  }
  forgetEdition(active.sub,rkey,collection);
}

export async function signOut() {
  if (session) await session.signOut();
  localStorage.removeItem('plinthy.oauthAttempted');
  setAccount();
}
