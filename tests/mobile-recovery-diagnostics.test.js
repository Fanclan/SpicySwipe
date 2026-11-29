'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Controller=require('../desktop/mobile-controller.cjs');

async function fixture(){
 let settings={sidebarConsentGiven:true,mobileConfig:{}},saved,reads=0;
 const profile={platform:'bumble',kind:'profile',name:'Example',identity:'example',screenKey:'example',photos:[],prompts:[],controls:{},context:{}};
 const android={serial:'emulator-1',inputEpoch:0,hierarchy:async()=>{reads++;return {xml:profile,foreground:'com.bumble.app'}}};
 const service={request:async(action,data)=>{
  if(action==='load')return settings;
  if(action==='save')return settings={...settings,...data};
  assert.fail('Diagnostics must not perform a service action');
 }};
 const c=new Controller({platform:'bumble',android,service,readScreen:xml=>xml,wait:async()=>{},
  checkpointStore:{read:()=>saved,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{swipe:{maxSwipes:1000,sessionMinutes:null}});
 Object.assign(c.session,{status:'running',phase:'reviewing',runId:'diagnostic-run',count:33,endsAt:null,config:{...c.config.swipe}});
 c.reservedCount=33;c.verificationProgress={runId:'diagnostic-run',count:33};c.persist();
 c.act=async()=>assert.fail('Recovery diagnostics must not dispatch an action');
 const step=error=>{c.review=async()=>{throw error};return c.sessionStep(c.config.swipe,()=>true,()=>assert.fail('No count change'),async()=>true,c.token())};
 return {c,step,reads:()=>reads,saved:()=>saved};
}
const failure=(code,operation)=>Object.assign(Error('Private profile text must never become diagnostics'),{
 code,stack:'private stack and URL',diagnostics:{operation,args:['private command argument'],stdout:'private native output'}
});

test('recovery diagnostics retain each known transient code across successful reads without altering checkpoints or backoff',async()=>{
 for(const code of ['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT','ANDROID_DEVICE_UNAVAILABLE','ANDROID_FOREGROUND_UNAVAILABLE',
  'COMMENT_FIELD_UNREADABLE','OCR_TIMEOUT','MOBILE_SCREEN_UNAVAILABLE','MOBILE_SCREEN_CHANGED','MOBILE_REVIEW_INTERRUPTED']){
  const x=await fixture();let now=123456;x.c.session.now=()=>now;
  assert.equal(x.c.snapshot().lastRecovery,null);
  const checkpoint=structuredClone(x.c.checkpoint());
  assert.deepEqual(await x.step(failure(code,'hierarchy-dump')),{retryAfter:5000,phase:'recovering screen'});
  const expected={at:123456,code,operation:'hierarchy-dump'};
  assert.deepEqual((await x.c.request('status')).lastRecovery,expected);
  const reads=x.reads();now++;
  assert.equal((await x.c.request('context')).screen.kind,'profile');assert.equal(x.reads(),reads+1);
  assert.deepEqual(x.c.snapshot().lastRecovery,expected,'successful observation retains the last recovery cause');
  const copy=x.c.snapshot().lastRecovery;copy.code='private mutation';copy.operation='private mutation';
  assert.deepEqual(x.c.snapshot().lastRecovery,expected,'status does not expose the retained object by reference');
  assert.deepEqual(x.c.checkpoint(),checkpoint);assert.deepEqual(x.saved(),checkpoint);
  const restored=await fixture();restored.c.restoreCheckpoint(checkpoint);
  assert.equal(restored.c.snapshot().lastRecovery,null,'diagnostics are not persisted or restored');
 }
});

test('recovery diagnostics replace the last event but omit unknown or free-text operations',async()=>{
 for(const operation of [undefined,'Profile Example at https://example.invalid/private','hierarchy-dump --private-argument','unknown-operation',
  {toString:()=> 'hierarchy-dump'},new String('hierarchy-dump')]){
  const x=await fixture();let now=1000;x.c.session.now=()=>now;
  await x.step(failure('ANDROID_COMMAND_TIMEOUT','foreground-read'));now=2000;
  assert.deepEqual(await x.step(failure('MOBILE_SCREEN_CHANGED',operation)),{retryAfter:10000,phase:'recovering screen'});
  assert.deepEqual(x.c.snapshot().lastRecovery,{at:2000,code:'MOBILE_SCREEN_CHANGED'});
 }
 for(const operation of ['screenshot','swipe','android-command']){
  const x=await fixture();x.c.session.now=()=>3000;await x.step(failure('ANDROID_COMMAND_FAILED',operation));
  assert.deepEqual(x.c.snapshot().lastRecovery,{at:3000,code:'ANDROID_COMMAND_FAILED',operation});
 }
});

test('unknown recovery codes remain fatal and never overwrite the allowlisted diagnostic',async()=>{
 const x=await fixture();x.c.session.now=()=>1000;
 await x.step(failure('ANDROID_COMMAND_TIMEOUT','hierarchy-read'));
 const previous=x.c.snapshot().lastRecovery,checkpoint=structuredClone(x.c.checkpoint());
 for(const code of ['PRIVATE_PROFILE_TEXT','ANDROID_COMMAND_TIMEOUT private data',undefined]){
  const error=failure(code,'hierarchy-dump');await assert.rejects(x.step(error),e=>e===error);
  assert.deepEqual(x.c.snapshot().lastRecovery,previous);assert.deepEqual(x.c.checkpoint(),checkpoint);
 }
});
