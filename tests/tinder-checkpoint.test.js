'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const C=require('../shared/core');
const Store=require('../desktop/tinder-checkpoint.cjs');
const emulateWebDirectoryDescriptor=require('./fixtures/web-receipt-directory.cjs');
const first='a'.repeat(32),other='b'.repeat(32);
const document='11111111-1111-4111-8111-111111111111';
const nextDocument='22222222-2222-4222-8222-222222222222';
function checkpoint(count=0){
 const config=C.swipeSettings({maxSwipes:1000,sessionMinutes:null,likeRatio:1,allowBackground:true});
 return {session:{status:'running',phase:'waiting',runId:first,count,limit:1000,endsAt:null,error:'',
  nextActionAt:null,completionReason:'',config,nextBreakAt:50,breakUntil:null},
  lastCard:null,pendingAction:null,nextFeedRefreshAt:0,intent:'running',verifiedThroughCount:0};
}
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tinder-durable-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'tinder.json');
 if(process.platform==='win32')emulateWebDirectoryDescriptor(t,dir);
 const store=new Store(file);
 let ticket=store.attach(document);
 const write=(kind,cp)=>ticket=store.write(document,ticket.revision,kind,cp);
 return {file,store,write,ticket:()=>ticket};
}
function reservation(cp){
 cp=structuredClone(cp);cp.session.count++;
 cp.lastCard=JSON.stringify(['id','fixture-profile']);
 cp.pendingAction={runId:cp.session.runId,key:cp.lastCard,stage:'reserved',at:1000};
 return cp;
}
test('a fresh store has no fabricated legacy checkpoint and durably reserves before input',t=>{
 const x=fixture(t);assert.equal(x.ticket().checkpoint,null);assert.equal(fs.existsSync(x.file),false);
 const initial=checkpoint(999);initial.session.count=0;x.write('start',initial);
 let next=reservation(initial);x.write('reserve',next);
 const replacement=new Store(x.file),saved=replacement.attach(nextDocument).checkpoint;
 assert.equal(saved.session.count,1);assert.equal(saved.pendingAction.stage,'reserved');
 assert.equal(saved.lastCard,next.lastCard);assert.equal(saved.session.runId,first);
 if(process.platform!=='win32')assert.equal(fs.statSync(x.file).mode&0o777,0o600);
});
test('lost reserve acknowledgement and stale documents cannot spend another slot',t=>{
 const x=fixture(t),cp=checkpoint();x.write('start',cp);
 const before=x.ticket().revision;x.write('reserve',reservation(cp));
 assert.throws(()=>x.store.write(document,before,'reserve',reservation(cp)),/revision|changed/i);
 x.store.detach();x.store.attach(nextDocument);
 assert.throws(()=>x.store.write(document,x.ticket().revision,'state',reservation(cp)),/document/i);
 assert.equal(new Store(x.file).record.checkpoint.session.count,1);
});
test('only a persisted issued reservation can be verified; count and cap never expand',t=>{
 const x=fixture(t),cp=checkpoint();x.write('start',cp);
 const reserved=reservation(cp);x.write('reserve',reserved);
 const verified={...reserved,pendingAction:null,verifiedThroughCount:1};
 assert.throws(()=>x.write('verify',verified),/issued/i);
 const issued={...reserved,pendingAction:{...reserved.pendingAction,stage:'issued'}};x.write('issued',issued);
 assert.throws(()=>x.write('state',{...issued,session:{...issued.session,count:0}}),/count|budget|pending/i);
 assert.throws(()=>x.write('state',{...issued,session:{...issued.session,config:{...issued.session.config,maxSwipes:2000}}}),/budget|checkpoint/i);
 x.write('verify',verified);assert.equal(x.ticket().checkpoint.pendingAction,null);
});
test('retry only re-reserves an acknowledged non-click within its original budget and ownership',t=>{
 const x=fixture(t),cp=checkpoint();x.write('start',cp);
 const reserved=reservation(cp);x.write('reserve',reserved);
 const retry=structuredClone(reserved);retry.pendingAction.at+=1000;
 assert.throws(()=>x.write('retry',retry));
 reserved.pendingAction.stage='not-issued';x.write('issued',reserved);
 assert.throws(()=>x.write('verify',{...reserved,pendingAction:null,verifiedThroughCount:1}));
 for(const mutate of [v=>v.session.count++,v=>v.verifiedThroughCount++,v=>v.intent='paused',
  v=>v.session.status='paused',v=>v.pendingAction.at=100,
  v=>v.pendingAction.stage='issued',v=>v.session.config.likeRatio=0.5,
  v=>v.lastCard=v.pendingAction.key=JSON.stringify(['profile','Fixture',''])]){
  const bad=structuredClone(retry);mutate(bad);assert.throws(()=>x.write('retry',bad));
 }
 const {revision}=x.ticket();x.write('retry',retry);
 assert.throws(()=>x.store.write(document,revision,'retry',retry),/revision/);
 assert.equal(x.ticket().checkpoint.session.count,1);assert.equal(x.ticket().checkpoint.verifiedThroughCount,0);
 retry.pendingAction.stage='issued';x.write('issued',retry);retry.pendingAction.stage='reserved';
 assert.throws(()=>x.write('retry',retry));
});
test('explicit Pause and Stop persist before renderer adoption and reject the old writer',t=>{
 const x=fixture(t),cp=checkpoint();x.write('start',cp);x.write('reserve',reservation(cp));
 const old=x.ticket().revision,pause=x.store.control('pause');
 assert.equal(pause.checkpoint.intent,'paused');assert.equal(pause.checkpoint.session.count,1);
 assert.throws(()=>x.store.write(document,old,'issued',reservation(cp)),/revision|changed/i);
 const stopped=x.store.control('stop');
 assert.equal(stopped.checkpoint.intent,'stopped');assert.equal(stopped.checkpoint.pendingAction.stage,'reserved');
 assert.equal(new Store(x.file).record.checkpoint.intent,'stopped');
});
test('write failure blocks reservation and prevents later state from hiding uncertainty',t=>{
 const x=fixture(t);x.write('start',checkpoint());
 fs.renameSync(x.file,x.file+'.backup');fs.mkdirSync(x.file);
 assert.throws(()=>x.write('reserve',reservation(checkpoint())),/save|checkpoint/i);
 assert.throws(()=>x.store.control('pause'),/checkpoint/i);
});
test('a new run cannot erase a pending action and malformed files fail closed',t=>{
 const x=fixture(t);x.write('start',checkpoint());x.write('reserve',reservation(checkpoint()));
 x.store.control('stop');x.store.detach();const restored=x.store.attach(nextDocument);
 const fresh=checkpoint();fresh.session.runId=other;
 assert.throws(()=>x.store.write(nextDocument,restored.revision,'start',fresh),/pending/i);
 fs.writeFileSync(x.file,'{}');assert.throws(()=>new Store(x.file).attach(document),/checkpoint/i);
});
test('expired deadlines and a stopped intent cannot gain a reservation on a fresh revision',t=>{
 const x=fixture(t),initial=checkpoint();initial.session.config.sessionMinutes=5;initial.session.endsAt=Date.now()-1;
 x.write('start',initial);assert.throws(()=>x.write('reserve',reservation(initial)),/deadline|expired/i);
 const y=fixture(t),cp=checkpoint();y.write('start',cp);const stopped=y.store.control('stop');
 assert.throws(()=>y.store.write(document,stopped.revision,'state',cp),/intent|control/i);
});
