import test from 'node:test';
import assert from 'node:assert/strict';
import {planThread, selectContexts, postThread} from '../dist/thread.js';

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

test('original precedes response, with heading and note only once',async t=>{
  const p = await prepare(t,[response()]);
  assert.deepEqual(p.posts.slice(1).map(x=>x.embed.uri),[uri('old'),uri('new')]);
  assert.match(p.posts[1].text,/Babel.*1a.*Say it again/s);
  assert.match(p.posts[2].text,/1b.*Review new/s);
  assert.doesNotMatch(p.posts[2].text,/Say it again/);
  assert.equal(p.changed,false);
  const compact = selectContexts(p,[]);
  assert.equal(compact.posts.length,2);
  assert.match(compact.posts[1].text,/Babel.*Say it again.*Review new/s);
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
