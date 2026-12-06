'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const Config=require('../desktop/mobile-config.cjs');
const {ManagedFrameworkRecovery}=require('../desktop/managed-framework-recovery.cjs');
const {phones}=require('../desktop/managed-phone.cjs');
const boot='11111111-1111-4111-8111-111111111111',newBoot='22222222-2222-4222-8222-222222222222';
const watchdog='2026-12-06 11:04:29 system_server_watchdog (compressed text, 1000 bytes)\nSystemUptimeMs: 569000\nProcess: system_server\nSubject: Blocked in handler on main thread (main) for 70s\nWatchdog-Type: watchdog\n----- pid 600 at 2026-12-06 11:04:18.000000000+0000 -----\nCmd line: system_server\n"main" prio=5 tid=1 Native\n  at com.android.server.location.gnss.hal.GnssNative.native_init(Native method)\n';

// Real Session.run, Controller actions and recovery core. Device/service calls
// are boundary doubles; only this fixture advances the synthetic clock.
async function lifecycle(t,{cancelOnBreak=false,changeOnBreak,changeDuringProbe=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'framework-scheduled-break-')),directory=path.join(root,'receipts');
 fs.mkdirSync(directory);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32')for(const dir of [root,directory])require('./fixtures/web-receipt-directory.cjs')(t,dir);
 let clock=0,currentBoot=boot,reboots=0,taps=0,saved,stage='main',recovered=false,waits=0,c;
 const events=[],attempts=[];
 const wait=async ms=>{
  assert.ok(++waits<=200,'The synthetic lifecycle must terminate within its wait bound.');
  events.push({ms,phase:c?.session.phase,nextBreakAt:c?.session.nextBreakAt,breakUntil:c?.session.breakUntil});
  clock+=ms;
  if(changeDuringProbe&&ms===5000&&c.session.phase==='reviewing')c.session.nextBreakAt+=25;
  if(c.session.phase==='break'){
   if(cancelOnBreak)await c.request('pause');
   if(changeOnBreak==='budget')c.session.config.maxSwipes=999;
   if(changeOnBreak==='config')c.config.autoSend=true;
  }
  // End this fixture before another worker pass after readiness succeeds.
  if(recovered)c.session.pause();
 };
 const control={bounds:{x:100,y:500,width:80,height:80},direction:'right'};
 const main={platform:'bumble',kind:'profile',actionStrategy:'footer',identity:'fixture-old',name:'Example',screenKey:'main',
  photos:[],prompts:[],controls:{like:control},bumbleWheelKey:'e'.repeat(64),bumbleWheelPoint:{x:360,y:650}};
 const footer={...main,identity:null,name:'',screenKey:'footer',controls:{profileLike:control}};
 const android={serial:phones.bumble.serial,inputEpoch:0,cancelInput(){this.inputEpoch++},deviceIdentity:async()=>({...phones.bumble}),
  hierarchy:async()=>{
   if(stage==='failed')throw Object.assign(Error('synthetic framework stall'),{code:'ANDROID_COMMAND_TIMEOUT',diagnostics:{operation:'hierarchy-dump'}});
   return {xml:stage==='main'?main:footer,foreground:'com.bumble.app'};
  },
  wheelBumbleProfile:async(_point,valid)=>{assert.ok(valid());stage='footer'},
  tapControl:async(_bounds,valid,onIssued)=>{assert.ok(valid());taps++;onIssued?.();stage='failed'},
  managedFrameworkProbe:async()=>({bootId:currentBoot,systemServer:currentBoot===boot?'600':'900',uptimeMs:currentBoot===boot?600000+clock:clock,
   deviceTimeMs:Date.UTC(2026,11,6,11,5)+clock,offsetMinutes:0,bootComplete:true,responsive:currentBoot!==boot,
   frameworkFailure:currentBoot===boot?'not-ready':null,watchdog}),
  rebootManagedFramework:async(_binding,_boot,current,reserve)=>{assert.ok(current());reserve();reboots++;currentBoot=newBoot}
 };
 const recovery=new ManagedFrameworkRecovery({platform:'bumble',device:android,directory,readLocationReceipt:async()=>newBoot,now:()=>clock});
 c=new Controller({android,platform:'bumble',isManagedPhone:()=>true,random:()=>0,wait,readScreen:xml=>xml,
  service:{request:async action=>{if(action==='load')return {sidebarConsentGiven:true,mobileConfig:{}};assert.equal(action,'record');return {}}},
  checkpointStore:{read:()=>saved,write:value=>{saved=structuredClone(value)}},
  frameworkRecovery:async options=>{
   const result=await recovery.recover({...options,prepare:async()=>({ready:true,phase:'app'})});
   attempts.push({diagnose:options.diagnose,checkpoint:structuredClone(options.checkpoint),result});
   if(result.recovered)recovered=true;
   return result;
  }});
 t.after(()=>c.shutdown());await c.request('status');
 c.config=Config.normalize({scrollMin:0,scrollMax:0,swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,allowBackground:true,
  delaySeconds:8,randomizeTiming:false,browsePhotos:false,scrollProfile:true,breaksEnabled:true,breakEvery:25,breakMinSeconds:60,breakMaxSeconds:180}});
 Object.assign(c.session,{runId:'a'.repeat(32),status:'running',phase:'waiting',count:24,endsAt:null,config:c.config.swipe,
  nextBreakAt:25,breakUntil:null,now:()=>clock,epoch:1,controller:new AbortController()});
 c.binding={...phones.bumble};c.reservedCount=24;c.verificationProgress={runId:c.session.runId,count:24};c.verificationArmed=true;c.persist();
 await c.session.run(c.session.epoch);
 assert.equal(taps,1);assert.equal(c.session.count,25);assert.equal(c.reservedCount,25);
 assert.equal(c.verificationProgress.count,24);assert.equal(c.lastAction.issued,true);
 return {c,recovery,recovered,reboots,events,attempts,directory};
}

test('scheduled break after issued Like 25 preserves recovery and pending action through framework readiness',async t=>{
 const f=await lifecycle(t);
 assert.equal(f.recovered,true,'The scheduled break must not invalidate the unfinished recovery receipt.');
 assert.equal(f.reboots,1);assert.equal(f.c.session.nextBreakAt,50);assert.equal(f.c.session.breakUntil,null);
 const breaks=f.events.filter(event=>event.phase==='break');assert.equal(breaks.length,1);assert.equal(breaks[0].ms,60000);
 assert.equal(breaks[0].nextBreakAt,25);assert.ok(breaks[0].breakUntil>0);
 const reserved=f.attempts.find(attempt=>attempt.diagnose&&attempt.result.recovering).checkpoint;
 const completed=f.attempts.find(attempt=>attempt.result.recovered).checkpoint;
 assert.equal(reserved.session.nextBreakAt,25);assert.equal(completed.session.nextBreakAt,50);
 for(const key of ['pendingAction','verificationProgress','config','binding'])assert.deepEqual(completed[key],reserved[key]);
 for(const key of ['runId','count','limit','endsAt','config'])assert.deepEqual(completed.session[key],reserved.session[key]);
 assert.equal(fs.readdirSync(f.directory).filter(name=>name.endsWith('.json')).length,1);
 assert.equal(fs.readdirSync(f.directory).filter(name=>name.endsWith('.result')).length,1);
});

test('Pause during the scheduled recovery break stops continuation and retains the issued Like',async t=>{
 const f=await lifecycle(t,{cancelOnBreak:true});
 assert.equal(f.c.session.status,'paused');assert.equal(f.c.verificationArmed,false);assert.equal(f.recovered,false);assert.equal(f.reboots,1);
 assert.equal(f.attempts.filter(attempt=>attempt.result.recovering).length,1);
 assert.equal(fs.readdirSync(f.directory).some(name=>name.endsWith('.result')),false);
});

for(const changeOnBreak of ['budget','config'])test('recovery still rejects changed '+changeOnBreak+' after the scheduled break',async t=>{
 const f=await lifecycle(t,{changeOnBreak});
 assert.equal(f.recovered,false);assert.equal(f.reboots,1);assert.equal(f.c.session.status,'paused');
 assert.ok(f.attempts.at(-1).result.attention);assert.match(f.c.reason,/needs attention/);
 assert.equal(fs.readdirSync(f.directory).some(name=>name.endsWith('.result')),false);
});

test('scheduler changes inside one recovery call still fail its full checkpoint ownership guard',async t=>{
 const f=await lifecycle(t,{changeDuringProbe:true});
 assert.equal(f.recovered,false);assert.equal(f.reboots,0);assert.equal(f.c.session.status,'error');
 assert.match(f.c.session.error,/canceled|changed/);assert.deepEqual(fs.readdirSync(f.directory),[]);
});
