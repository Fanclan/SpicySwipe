'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const C=require('../shared/core');
const Store=require('../desktop/tinder-checkpoint.cjs');
const emulateWebDirectoryDescriptor=require('./fixtures/web-receipt-directory.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const plain=value=>JSON.parse(JSON.stringify(value));
const html='<article data-testid="recs-card" data-user-id="fixture-a"><h2>Fixture</h2></article><button data-testid="gamepad-like">Like</button>';
function directory(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tinder-renderer-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));if(process.platform==='win32')emulateWebDirectoryDescriptor(t,dir);return path.join(dir,'checkpoint.json')}
async function setup(t,file,options={}){
 const store=options.store||new Store(file),id=randomUUID();store.detach();let revision;
 const dom=new JSDOM(options.html||html,{url:'https://tinder.com/app/recs',runScripts:'outside-only',pretendToBeVisual:true});
 t.after(()=>dom.window.close());dom.window.HTMLElement.prototype.getClientRects=()=>[{width:10,height:10}];
 const settings=C.publicSettings(C.migrate({sidebarConsentGiven:true,swipeConfig:{maxSwipes:2,sessionMinutes:null,
  likeRatio:1,allowBackground:true,delaySeconds:3,browsePhotos:false,breaksEnabled:false,...options.config},
  messagingConfig:{autoSend:false,autoMessageOnMatch:false}}));
 settings.desktopDurableCheckpoint=options.durable!==false;
 const waits=[];let runtime,clicks=0,now=Date.now();dom.window.Date.now=()=>now;
 const bridge={load:async()=>{const ticket=store.attach(id);revision=ticket.revision;return plain(ticket.checkpoint)},
  write:async(kind,cp)=>{
   const previous=revision;
   if(options.beforeWrite)await options.beforeWrite(kind,plain(cp));
   const ticket=store.write(id,previous,kind,plain(cp));
   if(options.afterWrite)await options.afterWrite(kind,plain(cp));
   if(revision!==previous)throw Error('Tinder control superseded the acknowledgment.');
   revision=ticket.revision;return ticket;
  },adopt:ticket=>{revision=ticket.revision}};
 const intervals=[];
 if(options.captureIntervals)dom.window.setInterval=(callback,ms)=>{intervals.push({callback,ms});return intervals.length};
 dom.window.SSClient={rpc:async(action,data)=>{await options.rpc?.(action,data);return settings},subscribe:()=>{},checkpoint:bridge};
 for(const f of ['shared/core.js','shared/session.js'])dom.window.eval(fs.readFileSync(f,'utf8'));
 const Original=dom.window.SSSession;
 dom.window.SSSession=class extends Original{constructor(args){super({...args,wait:()=>new Promise(resolve=>waits.push(resolve))});runtime=this}};
 dom.window.eval(fs.readFileSync('content/tinder.js','utf8'));
 const api=dom.window.SSTinder;
 dom.window.document.querySelector('button').onclick=()=>{clicks++;options.onClick?.(store,runtime)};
 await api.init();
 return {store,dom,api,waits,runtime,intervals,advance:ms=>now+=ms,clicks:()=>clicks,control:action=>{
  const ticket=store.control(action);bridge.adopt(ticket);api.applyCheckpointControl(plain(ticket.checkpoint));return ticket;
 }};
}
async function step(x){assert.ok(x.waits.length);x.waits.shift()();await tick();await tick()}
async function pollTerminal(x){
 const timer=x.intervals.find(row=>row.ms===15000);assert.ok(timer);
 timer.callback();await tick();await tick();
}
test('a timed run can start a fresh budget after the host deadline passes without pending input',async t=>{
 let now=Date.now();t.mock.method(Date,'now',()=>now);
 const file=directory(t),x=await setup(t,file,{config:{maxSwipes:null,sessionMinutes:1}});
 await x.api.request('start');const previous=x.api.snapshot().session.runId;
 now+=60000;x.advance(60000);await step(x);
 assert.equal(x.api.snapshot().session.status,'complete');assert.equal(x.api.snapshot().session.completionReason,'time');
 assert.equal(x.clicks(),0);assert.equal(x.store.record.checkpoint.pendingAction,null);
 await x.api.request('start');const current=x.api.snapshot();
 assert.equal(current.session.status,'running');assert.notEqual(current.session.runId,previous);
 assert.equal(current.session.count,0);assert.equal(current.verifiedCount,0);assert.equal(x.clicks(),0);
});
test('Tinder saves the reserved slot before input and restores count, last card and deadline',async t=>{
 const file=directory(t);let reserved=false;
 const x=await setup(t,file,{onClick:(store,runtime)=>{
  assert.equal(store.record.checkpoint.session.count,1);assert.equal(runtime.count,0);
  assert.equal(store.record.checkpoint.pendingAction.stage,'reserved');reserved=true;
 }});
 await x.api.request('start');await step(x);assert.equal(reserved,true);assert.equal(x.clicks(),1);
 const id=x.api.snapshot().session.runId;
 const restored=await setup(t,file);assert.equal(restored.api.snapshot().session.runId,id);
 assert.equal(restored.api.snapshot().session.count,1);assert.equal(restored.api.snapshot().session.limit,2);
 await step(restored);assert.equal(restored.clicks(),0);assert.equal(restored.api.snapshot().hasPendingAction,true);
});
const locationReminder=`<div role="dialog"><h2>Unable to connect</h2>
 <p>To use Tinder, you need to enable your location sharing so we can show you who’s around.
 Visit your browser settings or FAQ page to learn how.</p>
 <a href="/faq">Visit FAQ</a><button id="later"><span>Remind me again later</span></button></div>`;
test('a location reminder after reload defers only the reminder and preserves the issued Like until verified',async t=>{
 const file=directory(t),first=await setup(t,file);
 await first.api.request('start');await step(first);
 const issued=first.store.record.checkpoint;
 assert.equal(issued.pendingAction.stage,'issued');
 const x=await setup(t,file,{html:html+locationReminder+'<button>Remind me again later</button>'});
 const d=x.dom.window.document,actions=[];
 d.addEventListener('click',event=>{
  event.preventDefault();actions.push(event.target.id);
  if(event.target.id==='later')d.querySelector('[role=dialog]').remove();
 });
 await step(x);assert.deepEqual(actions,['later']);
 await step(x);assert.equal(x.api.snapshot().session.status,'running');
 assert.equal(x.api.snapshot().session.runId,issued.session.runId);
 assert.deepEqual(x.store.record.checkpoint.pendingAction,issued.pendingAction);
 assert.equal(x.api.snapshot().verifiedCount,0);
 d.querySelector('article').dataset.userId='fixture-b';
 await x.api.verifyPending();assert.equal(x.api.snapshot().verifiedCount,0);
 x.advance(1000);await x.api.verifyPending();
 assert.equal(x.api.snapshot().verifiedCount,1);assert.equal(x.api.snapshot().session.count,1);
 assert.equal(x.api.snapshot().hasPendingAction,false);assert.deepEqual(actions,['later']);
});
test('the location reminder may put the browser instructions in a separate paragraph',async t=>{
 const reminder=locationReminder.replace('around.\n Visit','around.</p><p>Visit');
 assert.notEqual(reminder,locationReminder);
 const x=await setup(t,directory(t),{html:html+reminder});
 const d=x.dom.window.document;
 d.querySelector('#later').onclick=()=>d.querySelector('[role=dialog]').remove();
 await x.api.request('start');await step(x);
 assert.equal(d.querySelector('[role=dialog]'),null);assert.equal(x.clicks(),0);
});
test('unverified location reminders and permission requests require attention without any input',async t=>{
 for(const [from,to] of [
  ['Unable to connect','Verify your account'],['location sharing','notifications'],
  ['Visit FAQ','Allow location'],['Remind me again later','Enable location'],
  ['id="later"','disabled'],['id="later"','aria-disabled="true"'],
  ['id="later"','aria-label="Allow location"'],['id="later"','style="visibility:hidden"'],
  ['</div>','<button>Remind me again later</button></div>'],['</div>','<input></div>'],
  ['</div>','<button>Allow</button></div>'],
  [locationReminder,'<form>'+locationReminder+'</form>'],
  [locationReminder,'<form id="outside"></form>'+locationReminder.replace('id="later"','form="outside"')],
  ['id="later"','aria-disabled="true" role="button"'],['id="later"','style="pointer-events:none"']
 ]){
  const x=await setup(t,directory(t),{html:html+locationReminder.replace(from,to)});
  let clicks=0;x.dom.window.document.addEventListener('click',event=>{event.preventDefault();clicks++});
  await x.api.request('start');await step(x);
  assert.equal(clicks,0,from);assert.equal(x.api.snapshot().session.status,'error',to);
  assert.equal(x.api.snapshot().session.count,0);
 }
});
test('a lost reserve acknowledgment cannot click or verify an ambiguous reservation after restart',async t=>{
 const file=directory(t);const x=await setup(t,file,{afterWrite:kind=>{if(kind==='reserve')throw Error('lost acknowledgment')}});
 await x.api.request('start');await step(x);assert.equal(x.clicks(),0);
 const restored=await setup(t,file,{html:html.replace('fixture-a','fixture-b')});
 assert.equal(restored.api.snapshot().session.count,1);
 await restored.api.verifyPending();assert.equal(restored.api.snapshot().hasPendingAction,true);
 assert.equal(restored.api.snapshot().completionVerified,false);assert.equal(restored.clicks(),0);
});
test('Pause after reserve ACK keeps the charged pending slot and cancels the input',async t=>{
 const file=directory(t);let x;
 x=await setup(t,file,{afterWrite:kind=>{if(kind==='reserve')x.control('pause')}});
 await x.api.request('start');await step(x);
 assert.equal(x.clicks(),0);assert.equal(x.store.record.checkpoint.session.count,1);
 assert.equal(x.store.record.checkpoint.intent,'paused');assert.equal(x.store.record.checkpoint.pendingAction.stage,'reserved');
 const restored=await setup(t,file);assert.equal(restored.api.snapshot().session.status,'paused');assert.equal(restored.waits.length,0);
});
test('failed reservation storage prevents input and does not downgrade the saved counter',async t=>{
 const file=directory(t);const x=await setup(t,file,{beforeWrite:kind=>{if(kind==='reserve')throw Error('write unavailable')}});
 await x.api.request('start');await step(x);assert.equal(x.clicks(),0);
 assert.equal(x.store.record.checkpoint.session.count,0);assert.equal(x.api.snapshot().completionVerified,false);
});
test('final Tinder action stays pending on the same or missing card and verifies two distinct reads without another Like',async t=>{
 const file=directory(t);const x=await setup(t,file,{config:{maxSwipes:1}});
 await x.api.request('start');await step(x);
 assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.count,1);
 assert.equal(x.api.snapshot().completionVerified,false);await x.api.verifyPending();
 assert.equal(x.api.snapshot().hasPendingAction,true);
 const card=x.dom.window.document.querySelector('article');card.remove();await x.api.verifyPending();
 assert.equal(x.api.snapshot().hasPendingAction,true);
 x.dom.window.document.body.prepend(card);card.setAttribute('data-user-id','fixture-b');
 await x.api.verifyPending();assert.equal(x.api.snapshot().completionVerified,false);
 x.advance(1000);await x.api.verifyPending();assert.equal(x.api.snapshot().completionVerified,true);
 assert.equal(x.api.snapshot().verifiedCount,1);
 assert.equal(x.store.record.checkpoint.pendingAction,null);assert.equal(x.clicks(),1);
 await assert.rejects(x.api.request('verifyPending',{expectedRunId:'f'.repeat(32),expectedCount:1}),/changed/i);
});
test('automatic final Tinder verification survives activity logging failure after the issued checkpoint',async t=>{
 let x,failedLogs=0;
 x=await setup(t,directory(t),{config:{maxSwipes:1},captureIntervals:true,rpc:async(action,data)=>{
  if(action==='record'&&data.kind==='like'){
   assert.equal(x.store.record.checkpoint.pendingAction.stage,'issued');
   assert.equal(x.store.record.checkpoint.session.status,'complete');
   failedLogs++;throw Error('Activity storage unavailable');
  }
 }});
 await x.api.request('start');await step(x);
 assert.equal(failedLogs,1);assert.equal(x.clicks(),1);
 assert.equal(x.api.snapshot().session.status,'complete');
 assert.equal(x.api.snapshot().hasPendingAction,true);assert.equal(x.api.snapshot().completionVerified,false);
 const timer=x.intervals.find(row=>row.ms===15000);
 assert.ok(timer);
 const poll=async()=>{timer.callback();await tick();await tick()};
 await poll();x.advance(1000);await poll();
 assert.equal(x.api.snapshot().verifiedCount,0,'the original card still cannot verify the Like');
 x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 await poll();assert.equal(x.api.snapshot().completionVerified,false);
 x.advance(1000);await poll();
 assert.equal(x.api.snapshot().completionVerified,true);assert.equal(x.api.snapshot().verifiedCount,1);
 assert.equal(x.store.record.checkpoint.pendingAction,null);
 assert.equal(x.store.record.checkpoint.verifiedThroughCount,1);
 assert.equal(x.clicks(),1);assert.equal(failedLogs,1,'activity recording is not replayed');
});
test('nonfinal Tinder logging failure keeps verification ahead of the next vote in the original budget',async t=>{
 const x=await setup(t,directory(t),{rpc:async(action,data)=>{
  if(action==='record'&&data.kind==='like')throw Error('Activity storage unavailable');
 }});
 await x.api.request('start');const run=x.api.snapshot().session.runId;await step(x);
 assert.equal(x.api.snapshot().session.status,'running');assert.equal(x.clicks(),1);
 await step(x);await step(x);
 assert.equal(x.clicks(),1,'a logging error cannot replay the pending vote');
 assert.equal(x.api.snapshot().verifiedCount,0);
 x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 for(let i=0;i<2;i++)await step(x);
 assert.equal(x.clicks(),1,'one successor observation cannot authorize another vote');
 x.advance(1000);
 for(let i=0;i<4&&x.clicks()<2;i++)await step(x);
 assert.equal(x.clicks(),2);assert.equal(x.api.snapshot().verifiedCount,1);
 assert.equal(x.api.snapshot().session.runId,run);assert.equal(x.api.snapshot().session.count,2);
 assert.equal(x.store.record.checkpoint.session.count,2);
 assert.equal(x.store.record.checkpoint.pendingAction.stage,'issued');
});
test('a delayed logging rejection cannot undo automatic verified completion at 1000',async t=>{
 const file=directory(t),initial=await setup(t,file,{config:{maxSwipes:1000},captureIntervals:true});
 await initial.api.request('start');
 // Seed a validated prior run in this temporary test store, with 999 settled votes.
 const record=plain(initial.store.record),run=record.checkpoint.session.runId;
 record.checkpoint.session.count=999;record.checkpoint.verifiedThroughCount=999;
 record.checkpoint.lastCard='["id","fixture-before-last"]';
 initial.dom.window.close();fs.writeFileSync(file,JSON.stringify(record));
 let rejectLog;
 const x=await setup(t,file,{config:{maxSwipes:1000},captureIntervals:true,rpc:(action,data)=>{
  if(action==='record'&&data.kind==='like')return new Promise((resolve,reject)=>{rejectLog=reject});
 }});
 assert.equal(x.api.snapshot().session.count,999);await step(x);assert.equal(typeof rejectLog,'function');
 assert.equal(x.store.record.checkpoint.session.count,1000);assert.equal(x.clicks(),1);
 x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 await pollTerminal(x);x.advance(1000);await pollTerminal(x);
 assert.equal(x.api.snapshot().completionVerified,true);
 const proof=plain(x.store.record);
 rejectLog(Error('Late activity acknowledgment failure'));await tick();await tick();
 assert.equal(x.api.snapshot().session.status,'complete');assert.equal(x.api.snapshot().session.runId,run);
 assert.equal(x.api.snapshot().verifiedCount,1000);assert.equal(x.api.snapshot().completionVerified,true);
 assert.deepEqual(x.store.record,proof);x.advance(15000);await pollTerminal(x);
 assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.count,1000);
});
test('late Tinder logging rejection preserves Pause and Stop controls',async t=>{
 for(const control of ['renderer-pause','renderer-stop','host-pause','host-stop'])await t.test(control,async t=>{
  let rejectLog;
  const x=await setup(t,directory(t),{config:{maxSwipes:1},captureIntervals:true,rpc:(action,data)=>{
   if(action==='record'&&data.kind==='like')return new Promise((resolve,reject)=>{rejectLog=reject});
  }});
  await x.api.request('start');await step(x);assert.equal(typeof rejectLog,'function');
  const [source,action]=control.split('-');
  if(source==='host')x.control(action);else await x.api.request(action);
  const before=plain(x.api.snapshot()),saved=plain(x.store.record);
  rejectLog(Error('Late activity acknowledgment failure'));await tick();await tick();
  assert.equal(x.api.snapshot().session.status,before.session.status);
  assert.equal(x.api.snapshot().controlIntent,before.controlIntent);
  x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
  await pollTerminal(x);x.advance(1000);await pollTerminal(x);
  assert.deepEqual(x.store.record,saved);assert.equal(x.api.snapshot().hasPendingAction,true);
  assert.equal(x.api.snapshot().completionVerified,false);assert.equal(x.clicks(),1);
 });
});
test('issued checkpoint failures never enter the nonfatal Tinder activity logging path',async t=>{
 for(const hook of ['beforeWrite','afterWrite'])await t.test(hook,async t=>{
  let recorded=0;
  const x=await setup(t,directory(t),{config:{maxSwipes:1},captureIntervals:true,
   [hook]:kind=>{if(kind==='issued')throw Error('Issued checkpoint acknowledgment failed')},
   rpc:(action,data)=>{if(action==='record'&&data.kind==='like')recorded++}
  });
  await x.api.request('start');await step(x);assert.equal(x.clicks(),1);assert.equal(recorded,0);
  const saved=plain(x.store.record);
  x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
  await pollTerminal(x);x.advance(1000);await pollTerminal(x);
  assert.equal(x.api.snapshot().verifiedCount,0);assert.equal(x.api.snapshot().hasPendingAction,true);
  assert.equal(x.api.snapshot().completionVerified,false);assert.match(x.api.snapshot().reason,/checkpoint acknowledgment failed/);
  assert.deepEqual(x.store.record,saved);assert.equal(x.clicks(),1);
 });
});
test('a logging rejection cannot hide a final Tinder verification checkpoint failure',async t=>{
 let rejectLog;
 const x=await setup(t,directory(t),{config:{maxSwipes:1},captureIntervals:true,
  beforeWrite:kind=>{if(kind==='verify')throw Error('Verification checkpoint failed')},
  rpc:(action,data)=>{if(action==='record'&&data.kind==='like')return new Promise((resolve,reject)=>{rejectLog=reject})}
 });
 await x.api.request('start');await step(x);
 x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 await pollTerminal(x);x.advance(1000);await pollTerminal(x);
 const saved=plain(x.store.record);
 rejectLog(Error('Late activity acknowledgment failure'));await tick();await tick();
 assert.equal(x.api.snapshot().completionVerified,false);assert.equal(x.api.snapshot().verifiedCount,0);
 assert.equal(x.api.snapshot().hasPendingAction,true);assert.match(x.api.snapshot().reason,/Verification checkpoint failed/);
 assert.deepEqual(x.store.record,saved);assert.equal(x.clicks(),1);
});
test('nondurable Tinder logging failures retain their existing error behavior',async t=>{
 const x=await setup(t,directory(t),{config:{maxSwipes:1},durable:false,rpc:(action,data)=>{
  if(action==='record'&&data.kind==='like')throw Error('Activity storage unavailable');
 }});
 await x.api.request('start');await step(x);
 assert.equal(x.api.snapshot().session.status,'error');assert.equal(x.api.snapshot().session.count,1);
 assert.equal(x.api.snapshot().completionVerified,null);assert.equal(x.store.record,null);assert.equal(x.clicks(),1);
});
test('Pause at the Tinder cap reports its durable control intent without losing the pending action',async t=>{
 const x=await setup(t,directory(t),{config:{maxSwipes:1}});
 await x.api.request('start');await step(x);x.control('pause');
 assert.equal(x.api.snapshot().session.status,'complete');assert.equal(x.api.snapshot().controlIntent,'paused');
 assert.equal(x.api.snapshot().hasPendingAction,true);assert.equal(x.clicks(),1);
});
test('Stop during a final verification prevents the stale confirmation from clearing its guard',async t=>{
 const file=directory(t);let x,stop=false;
 x=await setup(t,file,{config:{maxSwipes:1},beforeWrite:kind=>{if(kind==='verify'&&stop)x.control('stop')}});
 await x.api.request('start');await step(x);x.dom.window.document.querySelector('article').setAttribute('data-user-id','fixture-b');
 await x.api.verifyPending();stop=true;x.advance(1000);await x.api.verifyPending();
 assert.equal(x.store.record.checkpoint.intent,'stopped');assert.ok(x.store.record.checkpoint.pendingAction);
 assert.equal(x.api.snapshot().completionVerified,false);
});

test('card changes after reservation never receive a Like or a verified slot',async t=>{
 const file=directory(t);let x;
 x=await setup(t,file,{afterWrite:kind=>{if(kind==='reserve')x.dom.window.document.querySelector('article').dataset.userId='fixture-b'}});
 await x.api.request('start');await step(x);assert.equal(x.clicks(),0);
 assert.equal(x.store.record.checkpoint.session.count,1);assert.equal(x.store.record.checkpoint.pendingAction.stage,'not-issued');
 await x.api.verifyPending();x.advance(1000);await x.api.verifyPending();
 assert.equal(x.api.snapshot().verifiedCount,0);assert.equal(x.api.snapshot().hasPendingAction,true);
});
test('a non-click at the limit gets a fresh review and a new reservation in the same slot',async t=>{
 const file=directory(t),writes=[];let x;
 x=await setup(t,file,{config:{maxSwipes:1},afterWrite:(kind,cp)=>{
  writes.push([kind,cp.session.count,cp.pendingAction?.stage]);
  if(kind==='reserve')x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 }});
 await x.api.request('start');await step(x);
 const before=x.api.snapshot();
 assert.equal(before.session.status,'running');assert.equal(before.session.count,1);
 assert.equal(before.verifiedCount,0);assert.equal(before.completionVerified,false);assert.equal(x.clicks(),0);
 await step(x);assert.equal(x.clicks(),0);assert.equal(x.api.snapshot().session.phase,'waiting');
 x.advance(18000);await step(x);
 assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.count,1);
 assert.equal(x.api.snapshot().session.runId,before.session.runId);assert.equal(x.api.snapshot().verifiedCount,0);
 assert.deepEqual(writes.slice(1),[['reserve',1,'reserved'],['issued',1,'not-issued'],['retry',1,'reserved'],['issued',1,'issued']]);
 assert.equal(x.store.record.checkpoint.lastCard,JSON.stringify(['id','fixture-b']));
 x.dom.window.document.querySelector('article').dataset.userId='fixture-c';
 await x.api.verifyPending();assert.equal(x.api.snapshot().completionVerified,false);
 x.advance(1000);await x.api.verifyPending();assert.equal(x.api.snapshot().completionVerified,true);
 const restored=await setup(t,file,{config:{maxSwipes:1}});
 assert.equal(restored.api.snapshot().completionVerified,true);assert.equal(restored.waits.length,0);
});
async function savedNonClick(t,file,count,limit,paused,settings={}){
 const config={...settings,maxSwipes:limit},source=await setup(t,file,{config});
 await source.api.request('start');
 const record=plain(source.store.record),cp=record.checkpoint;
 cp.session.count=count;cp.verifiedThroughCount=count-1;
 cp.lastCard=JSON.stringify(['id','fixture-a']);
 cp.pendingAction={runId:cp.session.runId,key:cp.lastCard,at:Date.now()-5000,stage:'not-issued'};
 if(count===limit)Object.assign(cp.session,{status:'complete',phase:'complete',completionReason:'limit'});
 if(paused){cp.intent='paused';if(count!==limit)cp.session.status=cp.session.phase='paused'}
 fs.writeFileSync(file,JSON.stringify(record));
 return cp;
}
test('restored non-clicks preserve the guarded count and run even at the legacy cap',async t=>{
 for(const [count,paused] of [[719,true],[1000,true],[1000,false]]){
  const file=directory(t),cp=await savedNonClick(t,file,count,1000,paused);
  const x=await setup(t,file,{config:{maxSwipes:1000}});
  assert.equal(x.api.snapshot().session.count,count);assert.equal(x.api.snapshot().verifiedCount,count-1);
  if(paused){
   assert.equal(x.waits.length,0);
   const resumeRunId=cp.session.runId;
   await assert.rejects(x.api.request('start',{resumeRunId,expectedCount:count-1}),/changed/);
   await x.api.request('start',{resumeRunId,expectedCount:count});
  }
  assert.equal(x.api.snapshot().session.status,'running');assert.equal(x.clicks(),0);
  await step(x);
  assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.count,count);
  assert.equal(x.api.snapshot().session.runId,cp.session.runId);
  assert.equal(x.store.record.checkpoint.pendingAction.stage,'issued');
  assert.equal(x.api.snapshot().verifiedCount,count-1);assert.equal(x.api.snapshot().completionVerified,false);
 }
});
test('a changed card in a restored non-click needs a complete uninterrupted review',async t=>{
 const file=directory(t),config={maxSwipes:1000,browsePhotos:true,maxPhotos:1};
 const cp=await savedNonClick(t,file,719,1000,true,config);
 const x=await setup(t,file,{config,html:html.replace('fixture-a','fixture-b')
  .replace('</article>','<div role="button" aria-label="Next photo"></div></article>')});
 const d=x.dom.window.document;let photos=0;
 d.querySelector('[role="button"]').onclick=()=>photos++;
 await x.api.request('start',{resumeRunId:cp.session.runId,expectedCount:719});
 d.querySelector('button').disabled=true;await step(x);
 assert.equal(photos,0);assert.equal(x.clicks(),0);
 const cooldown=x.store.record.checkpoint.nextFeedRefreshAt;
 x.advance(20000);await step(x);await step(x);
 assert.ok(cooldown>0);assert.equal(x.store.record.checkpoint.nextFeedRefreshAt,cooldown);
 d.querySelector('button').disabled=false;await step(x);await step(x);
 assert.equal(photos,1);assert.equal(x.clicks(),0);
 d.querySelector('article').dataset.userId='fixture-c';await step(x);
 assert.equal(x.api.snapshot().session.status,'running');assert.equal(x.api.snapshot().session.count,719);
 assert.deepEqual(x.store.record.checkpoint.pendingAction,cp.pendingAction);assert.equal(x.clicks(),0);
 await step(x);await step(x);assert.equal(photos,2);assert.equal(x.clicks(),0);await step(x);
 assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().verifiedCount,718);
 assert.equal(x.store.record.checkpoint.pendingAction.key,JSON.stringify(['id','fixture-c']));
});
test('an interrupted retry remains reserved across restart and cannot be replayed',async t=>{
 for(const interrupt of ['pause','stop','lost acknowledgment','click error']){
  const file=directory(t);await savedNonClick(t,file,1,2,false);
  let x; x=await setup(t,file,{afterWrite:kind=>{
   if(kind!=='retry')return;
   if(interrupt==='lost acknowledgment')throw Error('lost');
   if(interrupt==='click error')x.dom.window.document.querySelector('button').click=()=>{throw Error('ambiguous')};
   else x.control(interrupt);
  }});
  await step(x);
  assert.equal(x.clicks(),0);assert.equal(x.store.record.checkpoint.pendingAction.stage,'reserved');
  const restored=await setup(t,file,{html:html.replace('fixture-a','fixture-b')});
  if(restored.waits.length)await step(restored);
  assert.equal(restored.clicks(),0);assert.equal(restored.api.snapshot().verifiedCount,0);
  assert.equal(restored.store.record.checkpoint.pendingAction.stage,'reserved');
 }
});
test('a non-click retains the last real vote across reload and repeated control changes',async t=>{
 const file=directory(t);let x;
 x=await setup(t,file,{afterWrite:(kind,cp)=>{
  if(kind==='reserve'&&cp.session.count===2)x.dom.window.document.querySelector('article').dataset.userId='fixture-a';
 }});
 await x.api.request('start');await step(x);
 x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 await x.api.verifyPending();x.advance(1000);await x.api.verifyPending();await step(x);
 assert.equal(x.clicks(),1);assert.equal(x.store.record.checkpoint.pendingAction.stage,'not-issued');
 const restored=await setup(t,file);
 await step(restored);assert.equal(restored.clicks(),0);
 const d=restored.dom.window.document;
 d.querySelector('article').dataset.userId='fixture-b';d.querySelector('button').setAttribute('aria-disabled','true');
 await step(restored);await step(restored);
 assert.equal(restored.clicks(),0);assert.equal(restored.api.snapshot().verifiedCount,1);
 d.querySelector('button').removeAttribute('aria-disabled');
 restored.advance(30000);await step(restored);await step(restored);
 assert.equal(restored.clicks(),1);assert.equal(restored.api.snapshot().session.count,2);
});
test('a validated never-started saved checkpoint permits guarded fresh Start, but a stopped run does not',async t=>{
 const file=directory(t),x=await setup(t,file,{config:{maxSwipes:1000}});
 await x.api.request('pause');assert.equal(x.api.snapshot().session.runId,null);
 const store=new Store(file),doc=randomUUID();store.attach(doc);
 const cp={session:plain(x.runtime.checkpoint()),lastCard:null,pendingAction:null,nextFeedRefreshAt:0,intent:'paused',verifiedThroughCount:0};
 store.write(doc,0,'start',cp);
 const restored=await setup(t,file,{config:{maxSwipes:1000}});
 const guard={budgetGuard:{previousStatus:'idle',previousRunId:null,previousCount:0,maxSwipes:1000}};
 await restored.api.request('start',guard);assert.equal(restored.api.snapshot().session.count,0);
 restored.control('stop');await assert.rejects(restored.api.request('start',guard),/changed/i);
});
test('simultaneous Start requests preserve one run and cannot expand or replay its budget',async t=>{
 const x=await setup(t,directory(t));
 const results=await Promise.all([x.api.request('start'),x.api.request('start')]);
 assert.equal(results[0].session.runId,results[1].session.runId);
 await step(x);assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.count,1);
});

test('host Stop before the first Start write is durable and cancels that stale start',async t=>{
 const file=directory(t);let x,finish,entered;
 const waiting=new Promise(resolve=>entered=resolve);
 x=await setup(t,file,{beforeWrite:async kind=>{if(kind==='start'){entered();await new Promise(resolve=>finish=resolve)}}});
 const starting=x.api.request('start');const rejected=assert.rejects(starting,/revision|changed|superseded/);
 await waiting;x.control('stop');finish();await rejected;
 const restored=await setup(t,file);assert.equal(restored.api.snapshot().session.status,'idle');assert.equal(restored.clicks(),0);
 assert.equal(restored.waits.length,0);assert.equal(restored.store.record.checkpoint.intent,'stopped');
});
test('a pathname change after reserve ACK cannot click stale Discover controls',async t=>{
 const file=directory(t);let x;
 x=await setup(t,file,{afterWrite:kind=>{if(kind==='reserve')x.dom.window.history.pushState({},'', '/app/messages/fixture')}});
 await x.api.request('start');await step(x);assert.equal(x.clicks(),0);
 assert.equal(x.store.record.checkpoint.session.count,1);assert.ok(x.store.record.checkpoint.pendingAction);
});
test('an issued pending card gets bounded reload checks without spending another slot',async t=>{
 const x=await setup(t,directory(t));let refresh=0;
 x.dom.window.SSClient.refreshEmpty=()=>refresh++;
 await x.api.request('start');await step(x);assert.equal(x.clicks(),1);
 await x.api.verifyPending();x.advance(300001);await x.api.verifyPending();await tick();
 assert.equal(refresh,1);assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.count,1);
});
test('final verification dismisses only the recognized empty match and can refresh a held terminal card',async t=>{
 const x=await setup(t,directory(t),{config:{maxSwipes:1}});let refresh=0;
 x.dom.window.SSClient.refreshEmpty=()=>refresh++;
 await x.api.request('start');await step(x);
 const overlay=x.dom.window.document.createElement('div');
 overlay.innerHTML='<div data-testid="match-overlay"><h2>You matched with Fixture</h2><textarea></textarea><button title="Back to Tinder">Close</button></div>';
 x.dom.window.document.body.append(overlay);overlay.querySelector('button').onclick=()=>overlay.remove();
 await x.api.verifyPending();assert.equal(overlay.isConnected,false);
 x.advance(300001);await x.api.verifyPending();await tick();assert.equal(refresh,1);
 const capture=x.api.prepareEmptyRefresh(x.api.snapshot().session.runId);
 assert.equal(capture.session.count,1);assert.equal(capture.session.status,'complete');assert.equal(x.clicks(),1);
});
test('a final verification storage failure cannot publish success and the issued guard survives reload',async t=>{
 const file=directory(t),x=await setup(t,file,{config:{maxSwipes:1},beforeWrite:kind=>{if(kind==='verify')throw Error('verification save failed')}});
 await x.api.request('start');await step(x);x.dom.window.document.querySelector('article').dataset.userId='fixture-b';
 await x.api.verifyPending();x.advance(1000);await x.api.verifyPending();
 assert.equal(x.api.snapshot().completionVerified,false);assert.equal(x.api.snapshot().hasPendingAction,true);
 const restored=await setup(t,file,{config:{maxSwipes:1}});
 assert.equal(restored.api.snapshot().verifiedCount,0);assert.equal(restored.api.snapshot().hasPendingAction,true);
 assert.equal(restored.clicks(),0);
});
test('weak loading identity waits and can become eligible without a new run',async t=>{
 const x=await setup(t,directory(t),{html:html.replace(' data-user-id="fixture-a"','')});
 await x.api.request('start');await step(x);
 assert.equal(x.clicks(),0);assert.equal(x.api.snapshot().session.status,'running');const run=x.api.snapshot().session.runId;
 x.dom.window.document.querySelector('article').dataset.userId='fixture-a';
 await step(x);await step(x);assert.equal(x.clicks(),1);assert.equal(x.api.snapshot().session.runId,run);
});
test('explicit Tinder diagnostics describe missing age and card selection without changing the pending action',async t=>{
 const x=await setup(t,directory(t));
 await x.api.request('start');await step(x);x.control('pause');
 const d=x.dom.window.document;
 d.querySelector('article').outerHTML='<article data-keyboard-gamepad="true" aria-hidden="false"><span itemprop="name">Morgan</span><div class="bio">Private biography</div><img src="https://private.example/photo.jpg"></article>';
 d.body.insertAdjacentHTML('beforeend','<article data-keyboard-gamepad="true" aria-hidden="true" inert><span itemprop="name">Queued</span><span itemprop="age">30</span></article>');
 const before=plain(x.store.record),ordinary=plain(await x.api.request('context'));
 assert.equal(Object.hasOwn(ordinary,'diagnostics'),false);
 assert.equal(Object.hasOwn(await x.api.request('context',{diagnostics:'true'}),'diagnostics'),false);
 const result=plain(await x.api.request('context',{diagnostics:true}));
 assert.ok(result.diagnostics,'explicit diagnostics must report the observed card structure');
 assert.equal(result.diagnostics.candidateCount,2);
 assert.equal(result.diagnostics.selectedCandidate,0);assert.equal(result.diagnostics.uniqueSelectedCandidate,0);
 const active=result.diagnostics.candidates[0],queued=result.diagnostics.candidates[1];
 assert.deepEqual(active.names,[{selector:'[itemprop="name"]',text:'Morgan'}]);
 assert.deepEqual(active.ages,[]);assert.equal(active.identityKind,'profile');assert.equal(active.canRebind,false);
 assert.equal(active.rectCount,1);assert.equal(active.visibility,'visible');assert.equal(active.hiddenAncestor,false);
 assert.equal(queued.ariaHidden,'true');assert.equal(queued.inert,true);assert.equal(queued.hiddenAncestor,true);
 assert.deepEqual(x.store.record,before);assert.equal(x.clicks(),1);
 assert.equal(JSON.stringify(result.diagnostics).includes('Private biography'),false);
 assert.equal(JSON.stringify(result.diagnostics).includes('private.example'),false);
});
test('Tinder diagnostic card metadata is bounded and exposes ambiguity without issuing input',async t=>{
 const x=await setup(t,directory(t));const d=x.dom.window.document;
 d.querySelector('article').remove();
 for(let i=0;i<30;i++)d.body.insertAdjacentHTML('beforeend',`<article data-testid="recs-card" data-profile-id="${'i'.repeat(500)}"><span itemprop="name">${'n'.repeat(500)}</span><span itemprop="age">${'2'.repeat(100)}</span></article>`);
 const result=plain(await x.api.request('context',{diagnostics:true}));
 assert.ok(result.diagnostics,'explicit diagnostics must return bounded evidence');
 assert.equal(result.diagnostics.candidateCount,30);assert.equal(result.diagnostics.truncated,true);
 assert.equal(result.diagnostics.candidates.length,12);assert.equal(result.diagnostics.selectedCandidate,0);
 assert.equal(result.diagnostics.uniqueSelectedCandidate,null);
 assert.equal(result.diagnostics.candidates[0].profileId.length,120);
 assert.equal(result.diagnostics.candidates[0].names[0].text.length,80);
 assert.equal(result.diagnostics.candidates[0].ages[0].text.length,16);
 assert.ok(JSON.stringify(result.diagnostics).length<16000);
 assert.equal(x.clicks(),0);assert.equal(x.store.record,null);
});

const semanticProfile=(name,age)=>`<article data-testid="recs-card"><span itemprop="name">${name}</span>${age?`<span itemprop="age">${age}</span>`:''}</article><button data-testid="gamepad-like">Like</button>`;
async function ageLessPending(t,config={}){
 const file=directory(t),x=await setup(t,file,{html:semanticProfile('Taylor','24'),config});let refreshes=0;
 x.dom.window.SSClient.refreshEmpty=()=>refreshes++;
 await x.api.request('start');await step(x);
 const card=x.dom.window.document.querySelector('article');
 card.querySelector('[itemprop="name"]').textContent='Morgan';card.querySelector('[itemprop="age"]').remove();
 if(x.api.snapshot().session.status==='running')await step(x);else await x.api.verifyPending();
 return {...x,file,card,refreshes:()=>refreshes};
}
async function observePending(x){
 if(x.api.snapshot().session.status==='running'){await step(x);await step(x)}
 else await x.api.verifyPending();
 await tick();
}
test('an age-less successor triggers bounded pending recovery without changing the original issued action',async t=>{
 const x=await ageLessPending(t),before=plain(x.store.record.checkpoint),runId=before.session.runId;
 assert.equal(x.api.snapshot().session.phase,'verifying previous action');assert.equal(x.refreshes(),0);
 x.advance(299999);await observePending(x);assert.equal(x.refreshes(),0);
 x.advance(2);await observePending(x);assert.equal(x.refreshes(),1);
 const saved=x.api.prepareEmptyRefresh(runId);
 assert.ok(saved,'an unchanged age-less successor can safely reload for better evidence');
 assert.equal(saved.session.runId,runId);assert.equal(saved.session.count,1);assert.equal(saved.lastCard,before.lastCard);
 assert.deepEqual(x.store.record.checkpoint.pendingAction,before.pendingAction);
 assert.equal(x.store.record.checkpoint.verifiedThroughCount,0);assert.equal(x.clicks(),1);
 const restored=await setup(t,x.file,{html:semanticProfile('Casey','27')});
 assert.equal(restored.api.snapshot().session.runId,runId);assert.equal(restored.api.snapshot().session.count,1);
 assert.equal(restored.api.snapshot().verifiedCount,0);assert.equal(restored.api.snapshot().hasPendingAction,true);
 await restored.api.verifyPending();assert.equal(restored.api.snapshot().hasPendingAction,true);
 restored.advance(1000);await restored.api.verifyPending();
 assert.equal(restored.api.snapshot().verifiedCount,1);assert.equal(restored.api.snapshot().hasPendingAction,false);
 assert.equal(restored.clicks(),0);
});
test('an age-less terminal successor preserves the reload cooldown through a new document',async t=>{
 const x=await ageLessPending(t,{maxSwipes:1});
 x.advance(300001);await x.api.verifyPending();await tick();assert.equal(x.refreshes(),1);
 assert.ok(x.api.prepareEmptyRefresh(x.api.snapshot().session.runId));
 const restored=await setup(t,x.file,{html:semanticProfile('Morgan',''),config:{maxSwipes:1}});let refreshes=0;
 restored.dom.window.SSClient.refreshEmpty=()=>refreshes++;
 await restored.api.verifyPending();await tick();assert.equal(refreshes,0);
 restored.advance(600001);await restored.api.verifyPending();await tick();assert.equal(refreshes,1);
 assert.ok(restored.api.prepareEmptyRefresh(restored.api.snapshot().session.runId));
 assert.equal(restored.api.snapshot().verifiedCount,0);assert.equal(restored.api.snapshot().session.count,1);
 assert.equal(restored.api.snapshot().completionVerified,false);assert.equal(restored.clicks(),0);
});
test('a pending weak-card reload is cancelled by changed controls, card identity, location or blockers',async t=>{
 for(const change of ['pause','stop','redraw','identity','new card','draft','modal','location','run']){
  const x=await ageLessPending(t),d=x.dom.window.document,runId=x.api.snapshot().session.runId;
  x.advance(300001);await observePending(x);assert.equal(x.refreshes(),1,change);
  assert.ok(x.api.snapshot().session.nextActionAt-x.dom.window.Date.now()>=1000,change);
  if(change==='pause'||change==='stop')x.control(change);
  if(change==='redraw')x.card.replaceWith(x.card.cloneNode(true));
  if(change==='identity')x.card.insertAdjacentHTML('beforeend','<span itemprop="age">28</span>');
  if(change==='new card')x.card.querySelector('[itemprop="name"]').textContent='Casey';
  if(change==='draft')d.body.insertAdjacentHTML('beforeend','<textarea>Unsent draft</textarea>');
  if(change==='modal')d.body.insertAdjacentHTML('beforeend','<div role="dialog">Needs attention</div>');
  if(change==='location')x.dom.window.history.pushState({},'', '/app/messages/fixture');
  assert.equal(x.api.prepareEmptyRefresh(change==='run'?'f'.repeat(32):runId),null,change);
  assert.equal(x.clicks(),1,change);assert.equal(x.api.snapshot().verifiedCount,0,change);
  assert.equal(x.api.snapshot().hasPendingAction,true,change);
 }
});
test('weak pending cards remain ineligible for recovery when hidden or ambiguous',async t=>{
 for(const change of ['hidden','ambiguous']){
  const x=await ageLessPending(t);
  if(change==='hidden')x.card.style.visibility='hidden';
  if(change==='ambiguous')x.card.after(x.card.cloneNode(true));
  x.advance(300001);await observePending(x);
  assert.equal(x.api.prepareEmptyRefresh(x.api.snapshot().session.runId),null,change);
  assert.equal(x.clicks(),1,change);
  assert.equal(x.api.snapshot().verifiedCount,0,change);assert.equal(x.api.snapshot().hasPendingAction,true,change);
 }
});
