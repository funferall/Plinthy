import test from 'node:test';
import assert from 'node:assert/strict';
import {continuationTails,confirmTail,postThread} from '../dist/thread.js';

const did='did:plc:abcdefghijklmnopqrstuvwx';
const ref=(key,who=did)=>({uri:'at://'+who+'/app.bsky.feed.post/'+key,cid:'cid-'+key});
const root={...ref('root'),value:{text:'Start'}};
const reply=(key,parent,who=did,base=root)=>({...ref(key,who),value:{text:key,reply:{root:base,parent}}});
const anchor=reply('anchor',root);
const other=reply('visitor',anchor,'did:plc:visitor');
const mine=reply('mine',anchor);
const underVisitor=reply('underVisitor',other);
const tip=reply('tip',mine);
const done=[ref('root'),ref('anchor')];

function mockPDS(t,pages){
  t.mock.method(globalThis,'fetch',async input=>{
    const u=new URL(input);
    if(u.hostname==='plc.directory')return Response.json({id:did,service:[{id:'#atproto_pds',serviceEndpoint:'https://pds.test'}]});
    assert.equal(u.hostname,'pds.test');
    if(u.pathname.endsWith('getRecord'))return Response.json(root);
    assert.equal(u.searchParams.get('repo'),did);
    const page=Number(u.searchParams.get('cursor'));
    return Response.json({records:pages[page],cursor:pages[page+1]?String(page+1):undefined});
  });
}

test('a reply to a visitor and all its descendants are ineligible',async t=>{
  mockPDS(t,[[reply('deeper',underVisitor),underVisitor,other,anchor]]);
  assert.deepEqual((await continuationTails(did,done)).map(p=>p.uri),[anchor.uri]);
  await assert.rejects(confirmTail(did,done,underVisitor),/changed/);
});

test('follow uninterrupted self replies across pages, preserving the root and batch progress',async t=>{
  mockPDS(t,[[underVisitor,tip],[mine,anchor]]);
  const tails=await continuationTails(did,done);
  assert.deepEqual(tails.map(p=>p.uri),[tip.uri]);
  const parent=await confirmTail(did,done,tails[0]);
  const records=[],saved=[...done],sent=[0,1];
  const plan={posts:[{},{},{text:'first'},{text:'second'}]};
  await postThread(plan,{createRecord:async r=>{records.push(r);return ref('new'+records.length)}},
    saved,()=>{},sent,[2,3],parent);
  assert.deepEqual(records[0].reply,{root:done[0],parent:ref('tip')});
  assert.deepEqual(records[1].reply,{root:done[0],parent:ref('new1')});
  assert.deepEqual(sent,[0,1,2,3]);
  assert.equal(saved.length,4);
});

test('offer only the ends of eligible branches and reject a stale selection',async t=>{
  const fork=reply('fork',anchor);
  const pages=[[underVisitor,fork,tip,mine,anchor]];
  mockPDS(t,pages);
  assert.deepEqual((await continuationTails(did,done)).map(p=>p.uri).sort(),[fork.uri,tip.uri]);
  assert.deepEqual(await confirmTail(did,done,fork),ref('fork'));
  await assert.rejects(confirmTail(did,done,fork,1),/changed/);
  pages[0].unshift(reply('later',fork));
  await assert.rejects(confirmTail(did,done,fork),/changed/);
});

test('ignore siblings of the last Plinthy post and mismatched parent or root CIDs',async t=>{
  mockPDS(t,[[reply('sibling',root),reply('badParent',{...anchor,cid:'other'}),
    reply('badRoot',anchor,did,{...root,cid:'other'}),anchor]]);
  assert.deepEqual((await continuationTails(did,done)).map(p=>p.uri),[anchor.uri]);
});

test('first batch of one can be continued and missing anchors stop posting',async t=>{
  mockPDS(t,[[anchor,root]]);
  assert.deepEqual(await confirmTail(did,[ref('root')],anchor),ref('anchor'));
  await assert.rejects(continuationTails(did,[ref('root'),ref('missing')]),/verify/);
});
