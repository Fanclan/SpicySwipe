'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
const id='11111111-1111-4111-8111-111111111111';
async function fixture(invoke){
 const handlers={},events={},sent=[];let context;
 const window={addEventListener:(name,fn)=>events[name]=fn};window.top=window;
 context={window,location:{hostname:'tinder.com',protocol:'https:'},crypto:webcrypto,
  performance:{getEntriesByType:()=>[]},require:name=>{
   if(name==='electron')return {ipcRenderer:{invoke,on:(name,fn)=>handlers[name]=fn,send:(name,data)=>sent.push({name,data})}};
   if(name==='../content/tinder.js')context.SSTinder={init:async()=>context.SSClient.checkpoint.load(),
    subscribe:()=>{},applyCheckpointControl:checkpoint=>{context.saved=checkpoint},snapshot:()=>({connected:true}),request:async()=>({})};
  }};
 vm.runInNewContext(fs.readFileSync('desktop/tinder-preload-source.cjs','utf8'),context);
 await events.DOMContentLoaded();
 return {context,handlers,sent};
}
test('isolated preload uses host document ownership and rejects a reserve ACK superseded by Stop',async()=>{
 let resolve;const writes=[];
 const x=await fixture(async(channel,action,data)=>{
  assert.equal(channel,'tinder:checkpoint');
  if(action==='attach')return {documentId:id,revision:0,checkpoint:null};
  writes.push(data);return new Promise(r=>resolve=r);
 });
 const write=x.context.SSClient.checkpoint.write('reserve',{fixture:true});
 const rejected=assert.rejects(write,/superseded/);
 await x.handlers['tinder:command'](null,{id:'stop-command',action:'applyCheckpointControl',data:{documentId:id,revision:2,checkpoint:{intent:'stopped'}}});
 assert.equal(x.context.saved.intent,'stopped');assert.equal(writes[0].documentId,id);
 resolve({revision:1,checkpoint:{}});await rejected;
 assert.equal(x.sent.find(s=>s.name==='tinder:ready').data.documentId,id);
});
test('a command for another document cannot adopt a new revision or disturb the live ACK',async()=>{
 let resolve;
 const x=await fixture(async(_channel,action)=>action==='attach'?{documentId:id,revision:0,checkpoint:null}:new Promise(r=>resolve=r));
 const write=x.context.SSClient.checkpoint.write('start',{});
 await x.handlers['tinder:command'](null,{id:'stale',action:'applyCheckpointControl',data:{documentId:'22222222-2222-4222-8222-222222222222',revision:9,checkpoint:{}}});
 assert.match(x.sent.find(s=>s.data.id==='stale').data.error,/document changed/i);
 assert.equal(x.context.saved,undefined);resolve({revision:1,checkpoint:{}});
 assert.equal((await write).revision,1);
});
