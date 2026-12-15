import test from 'node:test';
import assert from 'node:assert/strict';
import {planThread, selectContexts, postThread, batchIndices, resumeThread} from '../dist/thread.js';

const did = 'did:plc:abcdefghijklmnopqrstuvwx';
const uri = key => 'at://' + did + '/app.bsky.feed.post/' + key;
const author = {did, handle:'poster.test'};
const post = key => ({uri:uri(key), cid:'cid-'+key, author});
const original = {$type:'app.bsky.embed.record#viewRecord', ...post('old'), value:{text:'Original'}};
function response(q = original, media = false) {
  const record = {$type:'app.bsky.embed.record#view', record:q};
  return {...post('new'), embed:media ? {$type:'app.bsky.embed.recordWithMedia#view', record} : record};
}

async function prepare(t, views, keys = ['new'], gate = '', status) {
  t.mock.method(globalThis, 'fetch', async input => {
    const u = new URL(input);
    if (u.pathname.endsWith('getPosts')) return Response.json({posts:views});
    if (u.hostname === 'plc.directory') return Response.json({id:did,service:[{id:'#atproto_pds',serviceEndpoint:'https://pds.test'}]});
    assert.equal(u.hostname,'pds.test');
    if (u.searchParams.get('rkey') === gate) return Response.json({value:{embeddingRules:[{$type:'app.bsky.feed.postgate#disableRule'}]}});
    return Response.json({error:'RecordNotFound'}, {status:400});
  });
  const items = keys.map(k => ({atUri:uri(k), url:'https://bsky.app/profile/poster.test/post/'+k, commentary:'Review '+k, sourceStatus:status}));
  return planThread({title:'Vertigo',stops:[{title:'Babel',note:'Say it again.',items}]}, {url:'https://example.org'}, {did});
}

test('original precedes response, with only curator text',async t=>{
  const p = await prepare(t,[response()]);
  assert.deepEqual(p.posts.slice(1).map(x=>x.embed.uri),[uri('old'),uri('new')]);
  assert.equal(p.posts[0].text,'Vertigo\n\nhttps://example.org');
  assert.equal(p.posts[1].text,'Say it again.');
  assert.equal(p.posts[2].text,'Review new');
  assert.doesNotMatch(p.posts[2].text,/Say it again/);
  assert.equal(p.changed,false);
  const compact = selectContexts(p,[]);
  assert.equal(compact.posts.length,2);
  assert.equal(compact.posts[1].text,'Say it again.\n\nReview new');
  assert.equal(selectContexts(compact,p.contexts).posts.length,3);
});

test('recordWithMedia produces native quote records in a self-thread',async t=>{
  const plan = await prepare(t,[response(original,true)]);
  const records = [];
  await postThread(plan,{createRecord:async record=>{records.push(record);return post('r'+records.length)}},[],()=>{});
  assert.deepEqual(records.slice(1).map(x=>x.embed.record.cid),['cid-old','cid-new']);
  assert.equal(records[2].reply.root.uri,uri('r1'));
  assert.equal(records[2].reply.parent.uri,uri('r2'));
});

test('an adjacent original is not duplicated',async t=>{
  const p = await prepare(t,[post('old'),response()],['old','new']);
  assert.equal(p.contexts.length,0);
  assert.equal(p.posts.length,3);
});

for (const [name,overrides] of Object.entries({
  detached:{$type:'app.bsky.embed.record#viewDetached'},
  blocked:{$type:'app.bsky.embed.record#viewBlocked'},
  missing:{$type:'app.bsky.embed.record#viewNotFound'},
  label:{labels:[{val:'!warn'}]},
  account:{author:{...author,labels:[{val:'!no-unauthenticated'}]}},
  other:{uri:'at://'+did+'/app.bsky.graph.list/old'},
  malformed:{cid:undefined},
})) test('skip '+name+' original',async t=>{
  const plan = await prepare(t,[response({...original,...overrides})]);
  assert.equal(plan.posts.length,2);
  assert.equal(plan.posts[1].embed.uri,uri('new'));
  assert.ok(!JSON.stringify(plan).includes(uri('old')));
});

test('withheld response cannot promote its original',async t=>{
  const p = await prepare(t,[response()],['new'],'','withheld');
  assert.equal(p.posts.length,2);
  assert.equal(p.posts[1].embed,undefined);
});

test('quote-disabled original uses a clickable link with UTF-8 offsets',async t=>{
  const p = await prepare(t,[response()],['new'],'old');
  const context = p.posts[1];
  assert.equal(context.embed,undefined);
  const [{index,features}] = context.facets;
  assert.equal(Buffer.from(context.text).subarray(index.byteStart,index.byteEnd).toString(),features[0].uri);
  assert.match(features[0].uri,/post\/old$/);
});

test('a changed expansion cannot shift a resumed thread',async t=>{
  const plan = await prepare(t,[post('new')]);
  const resumed = selectContexts(plan,['1|'+uri('new')+'|'+uri('old')]);
  assert.equal(resumed.changed,true);
  await assert.rejects(postThread(resumed,{},[],()=>{}),/Review/);
});

test('per-work choices can bring an expanded thread back within the cap',async t=>{
  const plan = await prepare(t,[response()],Array(75).fill('new'));
  assert.equal(plan.posts.length,151);
  assert.ok(plan.tooLong);
  await assert.rejects(postThread(plan,{},[],()=>{}),/Review/);
  const reduced = selectContexts(plan,plan.contexts.slice(1));
  assert.equal(reduced.posts.length,150);
  assert.equal(reduced.tooLong,false);
  assert.equal(reduced.changed,false);
});


test('manual batches append skipped rows after the actual last reply across reloads',async t=>{
  const base=await prepare(t,[response(),post('end')],['new','end']);
  let job=resumeThread(base);
  const records=[];
  const api={createRecord:async record=>{records.push(record);return {uri:uri(records.length),cid:String(records.length)}}};
  const send=indices=>postThread(job.plan,api,job.done,()=>{},job.sent,indices);
  assert.deepEqual(batchIndices(base,[],[]),[0]);
  await send([3,1,3]);
  assert.deepEqual(job.sent,[0,1,3]);
  const saved=JSON.parse(JSON.stringify({posts:job.done,indices:job.sent,total:4,contexts:base.contexts,layout:base.layout}));
  job=resumeThread(base,saved);
  await send([]);
  assert.equal(records.length,3);
  await send([0,1,2,3]);
  assert.deepEqual(job.sent,[0,1,3,2]);
  assert.deepEqual(records[3].reply,{root:saved.posts[0],parent:saved.posts[2]});
  assert.equal(records[3].embed.record.uri,uri('new'));
  assert.equal(resumeThread(base,{...saved,layout:[[]]}).plan.changed,true);
});

test('legacy progress, failed sends and retries keep the same root',async t=>{
  const base=await prepare(t,[response(),post('end')],['new','end']);
  const root={uri:uri('first'),cid:'first'};
  const {plan,done,sent}=resumeThread(base,{posts:[root],total:3});
  assert.deepEqual(sent,[0]);
  let attempts=0;
  const api={createRecord:async record=>{
    if(++attempts===2)throw Error('offline');
    assert.deepEqual(record.reply,{root,parent:done.at(-1)});
    return post('r'+attempts);
  }};
  const send=()=>postThread(plan,api,done,()=>{},sent,[1,2]);
  await assert.rejects(send(),/offline/);
  assert.deepEqual(sent,[0,1]);
  await send();
  assert.deepEqual(sent,[0,1,2]);
  assert.equal(attempts,3);
});

test('bare quotes have empty text across stops and preserve authored numbers',async t=>{
  await prepare(t,[response(),post('end')]);
  const items=['new','end'].map(k=>({atUri:uri(k)}));
  const tour={title:'Vertigo',stops:[{title:'Hidden',items},{title:'Other',items:[{...items[1],commentary:'2026'}]}]};
  const plan=await planThread(tour,{url:'https://example.org'},{did});
  assert.deepEqual(plan.posts.slice(1).map(p=>p.text),['','','','2026']);
  assert.deepEqual(plan.posts.slice(1).map(p=>p.embed.uri),['old','new','end','end'].map(uri));
  const {describeCard}=await import('../dist/card.js');
  assert.equal(describeCard(tour,null,'',false).label,'Exhibition');
  assert.equal(describeCard(tour,null).label,'Exhibition · 2 stops');
});

test('no opening card: arbitrary first selection becomes the root, even after reload',async t=>{
  const base=await prepare(t,[response(),post('end')],['new','end']);
  const plan=selectContexts(base,base.contexts,true);
  assert.deepEqual(batchIndices(plan,[],[]),[]);
  assert.deepEqual(batchIndices(plan,[],[0]),[0]);
  const records=[],done=[],sent=[];
  const api={createRecord:async record=>{
    records.push(record);
    return {uri:uri('r'+records.length),cid:String(records.length)};
  }};
  await postThread(plan,api,done,()=>{},sent,[2]);
  assert.equal(records.length,1);
  assert.equal(records[0].reply,undefined);
  assert.equal(records[0].embed.record.uri,uri('end'));
  const saved={posts:done,indices:sent,omitOpening:true,total:3,contexts:plan.contexts,layout:plan.layout};
  const job=resumeThread(base,saved);
  assert.equal(job.plan.changed,false);
  assert.equal(job.plan.posts.length,3);
  assert.deepEqual(batchIndices(job.plan,job.sent,[2]),[]);
  await postThread(job.plan,api,job.done,()=>{},job.sent,[1,0]);
  assert.deepEqual(records.map(r=>r.embed.record.uri),['end','old','new'].map(uri));
  assert.deepEqual(records[2].reply,{root:done[0],parent:job.done[1]});
  assert.deepEqual(job.sent,[2,0,1]);
});

test('omitting the opening card frees one slot and respects compact quotes',async t=>{
  const base=await prepare(t,[response()],Array(150).fill('new'));
  assert.equal(selectContexts(base,[]).tooLong,true);
  const plan=selectContexts(base,[],true);
  assert.equal(plan.tooLong,false);
  assert.equal(plan.posts.length,150);
  assert.equal(plan.posts[0].embed.uri,uri('new'));
});

const signedOnly=[{val:'!no-unauthenticated'}];
async function signedPlan(t, views, gate='') {
  await prepare(t,[],[],gate);
  const items=views.map(p=>({atUri:p.uri,sourceStatus:'withheld'}));
  items.push({atUri:uri('missing'),sourceStatus:'gone'});
  return planThread({title:'Vertigo',stops:[{items}]},{url:'https://example.org'},{did},async params=>{
    assert.deepEqual(params.getAll('uris'),items.map(a=>a.atUri));
    return views;
  });
}

test('private composer can quote signed-in-only posts and originals without copying text',async t=>{
  const gatedAuthor={...author,labels:signedOnly};
  const p=await signedPlan(t,[{...response({...original,author:gatedAuthor}),author:gatedAuthor,record:{text:'Private preview'}}]);
  assert.deepEqual(p.posts.slice(1,3).map(x=>x.embed.uri),[uri('old'),uri('new')]);
  assert.equal(p.posts[2].preview,'Private preview');
  const records=[];
  await postThread(selectContexts(p,p.contexts,true),{createRecord:async r=>{records.push(r);return post('r'+records.length)}},[],()=>{});
  assert.deepEqual(records.map(r=>r.text),['','']);
  assert.deepEqual(records.map(r=>r.embed.record.cid),['cid-old','cid-new']);
  assert.ok(!JSON.stringify(records).includes('Private preview'));
});

test('blocked, missing, and other restricted sources can never send placeholders',async t=>{
  const p=await signedPlan(t,[
    {...post('a'),author:{...author,viewer:{blockedBy:true}}},
    {...post('b'),author:{...author,viewer:{blocking:'at://block'}}},
    {...post('c'),labels:[...signedOnly,{val:'!warn'}]},
    {...post('d'),record:{labels:{values:[{val:'!hide'}]}}},
  ]);
  const noCard=selectContexts(p,[],true);
  assert.ok(noCard.posts.every(x=>x.disabled&&!x.text));
  assert.deepEqual(batchIndices(noCard,[],noCard.posts.keys()),[]);
  await postThread(noCard,{createRecord:()=>assert.fail('must skip')},[],()=>{});
});

test('disabled quotes stay clickable links using the canonical DID',async t=>{
  const p=await signedPlan(t,[{...post('a'),labels:signedOnly}],'a');
  assert.equal(p.posts[1].embed,undefined);
  assert.equal(p.posts[1].text,'https://bsky.app/profile/'+did+'/post/a');
  assert.equal(p.posts[1].facets[0].features[0].uri,p.posts[1].text);
});

test('signed lookup errors do not silently fall back to public data',async()=>{
  await assert.rejects(planThread({stops:[{items:[{atUri:uri('a')}]}]},{url:'https://example.org'},{did},
    async()=>{throw Error('authorization required')}),/authorization required/);
});
