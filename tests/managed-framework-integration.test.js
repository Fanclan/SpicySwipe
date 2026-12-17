'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Android=require('../desktop/android.cjs'),Controller=require('../desktop/mobile-controller.cjs');
const {phones,ManagedPhone}=require('../desktop/managed-phone.cjs');
const boot='11111111-1111-4111-8111-111111111111';
const diagnosticHeader='2026-12-06 11:04:29 system_server_watchdog (compressed text, 1000 bytes)';
const diagnosticReport=diagnosticHeader+'\nprivate watchdog proof\nEnd Data File';
const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
async function controller(options={}){
 let saved,settings={sidebarConsentGiven:true,mobileConfig:{}},recoveries=0;
 const device={serial:phones.bumble.serial,inputEpoch:0,cancelInput(){this.inputEpoch++},deviceIdentity:async()=>({...phones.bumble}),hierarchy:async()=>{throw Object.assign(Error('failed screen observation'),{code:options.code||'ANDROID_COMMAND_TIMEOUT',diagnostics:{operation:'hierarchy-dump'}})}};
 const c=new Controller({android:device,platform:'bumble',isManagedPhone:()=>options.managed!==false,service:{request:async action=>{assert.equal(action,'load');return settings}},checkpointStore:{read:()=>saved,write:value=>{saved=structuredClone(value)}},frameworkRecovery:async scope=>{if(scope.diagnose===false)return options.ongoing?{recovered:false,recovering:true,reason:'Waiting for stable framework'}:{recovered:false};recoveries++;assert.equal(scope.current(),true);assert.deepEqual(scope.getCheckpoint(),scope.checkpoint);await options.recover?.(scope,c);return {recovered:true,prepared:{ready:true,phase:'app'}}},wait:async()=>{}});
 await c.request('status');Object.assign(c.session,{runId:'original',status:'running',phase:'reviewing',count:35,limit:1000,endsAt:null,config:{...c.config.swipe,maxSwipes:1000,sessionMinutes:null,allowBackground:true}});
 c.config.swipe={...c.session.config};c.binding={...phones.bumble};c.reservedCount=35;c.verificationProgress={runId:'original',count:34};c.lastAction={kind:'like',identity:'old',name:'Example',issued:true,runId:'original',count:35,sessionEndsAt:null,createdAt:1000};c.persist();
 return {c,saved:()=>saved,recoveries:()=>recoveries,step:()=>c.sessionStep(c.session.config,()=>c.session.status==='running',()=>assert.fail('Recovery must not commit a Like'),async()=>true,c.token())};
}
test('pending Android failures reach framework recovery without replay or checkpoint changes',async()=>{
 const f=await controller(),before=structuredClone(f.saved());const out=await f.step();assert.equal(f.recoveries(),1);assert.equal(out.phase,'revalidating device');assert.deepEqual(f.saved(),before);assert.equal(f.c.snapshot().lastRecovery.code,'ANDROID_COMMAND_TIMEOUT');
});
for(const options of [{code:'MOBILE_SCREEN_CHANGED'},{code:'MOBILE_SCREEN_UNAVAILABLE'},{managed:false}])test('unsupported profiles and custom devices cannot request framework recovery '+JSON.stringify(options),async()=>{
 const f=await controller(options);await f.step();assert.equal(f.recoveries(),0);assert.equal(f.c.session.count,35);assert.equal(f.c.lastAction.issued,true);
});
test('terminal pending verification can recover its phone without opening another profile slot',async()=>{
 const f=await controller();f.c.session.status='complete';f.c.session.count=f.c.reservedCount=1000;f.c.lastAction.count=1000;f.c.verificationProgress.count=999;f.c.verificationArmed=true;f.c.persist();
 const before=structuredClone(f.saved()),s=f.c.snapshot();
 await f.c.verifyPending({expectedRunId:'original',expectedCount:1000,expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken},f.c.token());
 assert.equal(f.recoveries(),1);assert.deepEqual(f.saved(),before);assert.equal(f.c.session.status,'complete');f.c.shutdown();
});
test('paused manual verification cannot change a pending action during unfinished framework recovery',async()=>{
 const f=await controller({ongoing:true});f.c.session.status='paused';f.c.verificationArmed=false;f.c.persist();
 const before=structuredClone(f.saved()),state=f.c.snapshot();f.c.android.hierarchy=async()=>assert.fail('Readiness must gate manual profile reads');
 const result=await f.c.verifyPending({expectedRunId:'original',expectedCount:35,expectedResumeEpoch:state.resumeEpoch,pendingActionToken:state.pendingActionToken},f.c.token());
 assert.equal(result.session.status,'paused');assert.equal(f.recoveries(),0);assert.deepEqual(f.saved(),before);assert.equal(f.c.verificationArmed,false);
});
test('Pause during framework recovery prevents late continuation and retains the pending action',async()=>{
 const f=await controller({recover:async(scope,c)=>{await c.request('pause');assert.equal(scope.current(),false)}});await assert.rejects(f.step(),/cancel|changed/i);assert.equal(f.c.session.status,'paused');assert.equal(f.c.session.count,35);assert.equal(f.c.lastAction.issued,true);
});
test('managed preparation shares the controller queue and cannot overlap native work',async()=>{
 const f=await controller();assert.equal(typeof f.c.prepareManaged,'function');const busy=gate();let started=false;
 const work=f.c.enqueue(async()=>{await busy.promise});
 const preparation=f.c.prepareManaged(async()=>{started=true;return {ready:true,phase:'app'}},()=>true);
 await new Promise(r=>setImmediate(r));assert.equal(started,false);busy.resolve();await work;assert.equal((await preparation).ready,true);assert.equal(started,true);
});
test('managed startup failure uses the same current checkpoint and recovery callback',async()=>{
 const f=await controller();assert.equal(typeof f.c.prepareManaged,'function');f.c.session.status='paused';f.c.persist();const before=structuredClone(f.saved());
 const result=await f.c.prepareManaged(async()=>({ready:false,phase:'booting'}),()=>true);assert.equal(result.ready,true);assert.equal(f.recoveries(),1);assert.deepEqual(f.saved(),before);
});
test('an unfinished recovery gates native worker reads even when Android begins responding again',async()=>{
 const f=await controller({ongoing:true});f.c.android.hierarchy=async()=>assert.fail('Readiness must finish before profile work resumes');
 const before=structuredClone(f.saved()),out=await f.step();assert.equal(out.phase,'recovering device');assert.deepEqual(f.saved(),before);assert.equal(f.recoveries(),0);
});
test('managed startup cannot report ready while its durable recovery is still stabilizing',async()=>{
 const f=await controller({ongoing:true});const out=await f.c.prepareManaged(async()=>({ready:true,phase:'app'}),()=>true);assert.equal(out.ready,false);assert.equal(out.phase,'booting');assert.equal(f.recoveries(),0);
});
for(const action of ['start','review','act','resetCount'])test('direct '+action+' cannot bypass a pending framework readiness gate',async()=>{
 const f=await controller({ongoing:true});f.c.session.status='paused';f.c.persist();f.c.android.hierarchy=async()=>assert.fail('Readiness gate must precede native app work');
 const data=action==='start'?{resumeRunId:'original',expectedResumeEpoch:f.c.resumeRevision}:action==='resetCount'?{expectedRunId:'original',expectedCount:35,expectedResumeEpoch:f.c.resumeRevision}:{kind:'like'};
 await assert.rejects(f.c.request(action,data),/framework|recovering|stable/i);assert.equal(f.c.session.count,35);assert.equal(f.c.session.runId,'original');assert.equal(f.c.lastAction.issued,true);
});
test('a verified assigned phone can be selected for framework diagnosis before boot completion',async()=>{
 const calls=[],device={serial:null,managedBoot:async()=>({phase:'booting'}),select:async serial=>{device.serial=serial;calls.push('select')},deviceIdentity:async()=>({...phones.bumble})};
 const phone=new ManagedPhone('bumble',device);assert.equal((await phone.prepare(()=>true)).ready,false);assert.equal(device.serial,phones.bumble.serial);assert.deepEqual(calls,['select']);
});
for(const pending of [false,true])test('real pre-reservation diagnostic transport failure retains ordinary retry semantics pending='+pending,async t=>{
 const f=await controller();if(!pending){f.c.lastAction=null;f.c.verificationProgress.count=35;f.c.persist();}
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'framework-diagnostic-failure-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 f.c.android.managedFrameworkProbe=async()=>{throw Object.assign(Error('temporary transport failure'),{code:'ANDROID_COMMAND_TIMEOUT'})};
 const {ManagedFrameworkRecovery}=require('../desktop/managed-framework-recovery.cjs'),recovery=new ManagedFrameworkRecovery({platform:'bumble',device:f.c.android,directory});
 f.c.frameworkRecovery=options=>recovery.recover({...options,prepare:async()=>assert.fail('No reboot/readiness from unavailable diagnostics')});
 const result=await f.step();assert.ok(result.retryAfter>0);assert.equal(f.c.session.status,'running');assert.equal(f.c.session.count,35);assert.equal(fs.readdirSync(directory).length,0);
});
for(const pending of [false,true])test('missing AVD evidence defers recovery without consuming a Like or reboot pending='+pending,async t=>{
 const f=await controller();if(!pending){f.c.lastAction=null;f.c.verificationProgress.count=35;f.c.persist();}
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'framework-missing-avd-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const before=structuredClone(f.saved()),{a,calls}=android(t,{avdReply:pending?' \r\nOK\r\n':''});
 const {ManagedFrameworkRecovery}=require('../desktop/managed-framework-recovery.cjs'),recovery=new ManagedFrameworkRecovery({platform:'bumble',device:a,directory});
 f.c.frameworkRecovery=options=>recovery.recover({...options,prepare:async()=>assert.fail('No readiness check without a phone identity')});
 const result=await f.step();
 assert.ok(result.retryAfter>0);assert.equal(f.c.session.status,'running');assert.equal(f.c.session.count,35);
 for(const key of ['binding','pendingAction','verificationProgress'])assert.deepEqual(f.saved()[key],before[key]);
 assert.deepEqual(calls,[['-s',phones.bumble.serial,'emu','avd','name']]);assert.deepEqual(fs.readdirSync(directory),[]);
});
test('actual controller shutdown and restore preserve recovery without resuming the original run',async t=>{
 const f=await controller(),root=fs.mkdtempSync(path.join(os.tmpdir(),'framework-controller-restore-')),directory=path.join(root,'receipts');fs.mkdirSync(directory);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32')for(const dir of [root,directory])require('./fixtures/web-receipt-directory.cjs')(t,dir);
 const {ManagedFrameworkRecovery}=require('../desktop/managed-framework-recovery.cjs');let time=0,currentBoot=boot,reboots=0;
 const newBoot='22222222-2222-4222-8222-222222222222';
 const watchdog='2026-12-06 11:04:29 system_server_watchdog (compressed text, 1000 bytes)\nSystemUptimeMs: 569000\nProcess: system_server\nSubject: Blocked in handler on main thread (main) for 70s\nWatchdog-Type: watchdog\n----- pid 600 at 2026-12-06 11:04:18.000000000+0000 -----\nCmd line: system_server\n"main" prio=5 tid=1 Native\n  at com.android.server.location.gnss.hal.GnssNative.native_init(Native method)\n';
 f.c.android.managedFrameworkProbe=async()=>({bootId:currentBoot,systemServer:currentBoot===boot?'600':'900',uptimeMs:currentBoot===boot?600000+time:time,deviceTimeMs:Date.UTC(2026,11,6,11,5)+time,offsetMinutes:0,bootComplete:true,responsive:currentBoot!==boot,frameworkFailure:currentBoot===boot?'not-ready':null,watchdog});
 f.c.android.rebootManagedFramework=async(_binding,_boot,current,reserve)=>{assert.equal(current(),true);reserve();reboots++;currentBoot=newBoot;};
 const make=()=>new ManagedFrameworkRecovery({platform:'bumble',device:f.c.android,directory,readLocationReceipt:async()=>newBoot,now:()=>time});
 let recovery=make();f.c.frameworkRecovery=options=>recovery.recover({...options,prepare:async()=>({ready:true,phase:'app'})});f.c.wait=async ms=>{time+=ms};f.c.verificationArmed=true;f.c.persist();
 const original=structuredClone(f.saved());assert.equal((await f.step()).phase,'recovering device');assert.equal(reboots,1);f.c.shutdown();assert.equal(f.saved().verificationArmed,false);
 const restored=new Controller({android:f.c.android,platform:'bumble',service:f.c.service,checkpointStore:f.c.checkpointStore,isManagedPhone:()=>true,frameworkRecovery:options=>recovery.recover({...options,prepare:async()=>({ready:true,phase:'app'})}),wait:async ms=>{time+=ms}});
 recovery=make();await restored.request('status');time+=100000;
 const result=await restored.prepareManaged(async()=>({ready:true,phase:'app'}),()=>true);assert.equal(result.ready,true);assert.equal(restored.session.status,'paused');assert.equal(restored.session.runId,'original');assert.equal(restored.session.count,35);assert.equal(restored.verificationArmed,false);assert.equal(reboots,1);
 const after=restored.checkpoint();for(const key of ['pendingAction','binding','config','verificationProgress'])assert.deepEqual(after[key],original[key]);assert.equal(after.session.limit,1000);assert.equal(after.session.endsAt,null);restored.shutdown();
});

function android(t,{healthy=false,changedBoot=false,avdReply=phones.bumble.avd+'\nOK',windowOverride,platform=process.platform}={}){
 const sdk=fs.mkdtempSync(path.join(os.tmpdir(),'spicyswipe-framework-adb-'));t.after(()=>fs.rmSync(sdk,{recursive:true,force:true}));fs.mkdirSync(path.join(sdk,'platform-tools'));fs.writeFileSync(path.join(sdk,'platform-tools',platform==='win32'?'adb.exe':'adb'),'');const calls=[],executables=[];let bootReads=0;
 const a=new Android({sdkRoot:sdk,platform,execFile:(file,args,_options,callback)=>{
  executables.push(file);calls.push(args);assert.deepEqual(args.slice(0,2),['-s',phones.bumble.serial]);let value='',error=null;const command=args.slice(2).join(' ');
  if(command==='emu avd name')value=avdReply;
  else if(command==='shell cat /proc/sys/kernel/random/boot_id')value=changedBoot&&++bootReads>1?'22222222-2222-4222-8222-222222222222':boot;
  else if(command==='shell cat /proc/uptime')value='600.12 42.3';
  else if(command==='shell date +%s')value='1796555100';
  else if(command==='shell date +%z')value='+0000';
  else if(command==='shell pidof system_server')value='600';
  else if(command==='shell getprop sys.boot_completed')value='1';
  else if(command==='shell dumpsys window')value=windowOverride??'mSafeMode=false mSystemReady=true mSystemBooted='+healthy;
  else if(command.startsWith('shell uiautomator dump ')){if(!healthy)error=Object.assign(Error('framework unavailable'),{code:1});else value='UI hierarchy dumped';}
  else if(command.startsWith('shell cat /data/local/tmp/spicyswipe-framework-'))value='<?xml version="1.0"?><hierarchy rotation="0"></hierarchy>';
  else if(command.startsWith('shell rm -f /data/local/tmp/spicyswipe-framework-'))value='';
  else if(command==='shell dumpsys dropbox system_server_watchdog')value=diagnosticHeader;
  else if(command==='shell dumpsys dropbox --print system_server_watchdog 2026-12-06 11:04:29')value=diagnosticReport;
  else if(command==='reboot')value='';else assert.fail('Unexpected native command: '+command);
  queueMicrotask(()=>callback(error,value,''));
 }});a.serial=phones.bumble.serial;return {a,calls,executables};
}
for(const platform of ['win32','linux'])test('framework probe uses the selected platform executable: '+platform,async t=>{
 for(const healthy of [false,true]){
  const {a,calls,executables}=android(t,{platform,healthy});
  const result=await a.managedFrameworkProbe(phones.bumble,()=>true,{diagnostics:true});
  assert.equal(result.responsive,healthy);assert.equal(result.frameworkFailure,healthy?null:'not-ready');assert.equal(result.bootId,boot);
  assert.ok(executables.length>0);assert.ok(executables.every(file=>path.basename(file)===(platform==='win32'?'adb.exe':'adb')));
  assert.equal(calls.some(args=>args.includes('dropbox')),!healthy);assert.ok(!calls.some(args=>args.includes('reboot')||args.includes('input')||args.includes('kill')));
 }
});
test('framework probe distinguishes a live ADB transport from a failed hierarchy and retains boot scope',async t=>{
 const {a,calls}=android(t);assert.equal(typeof a.managedFrameworkProbe,'function');const result=await a.managedFrameworkProbe(phones.bumble,()=>true,{diagnostics:true});assert.equal(result.responsive,false);assert.equal(result.bootId,boot);assert.equal(result.systemServer,'600');assert.equal(result.uptimeMs,600120);assert.equal(result.watchdog,diagnosticReport);assert.ok(!calls.some(args=>args.includes('reboot')||args.includes('input')||args.includes('kill')));
});
test('a healthy framework probe does not collect historical watchdog logs',async t=>{
 const {a,calls}=android(t,{healthy:true});assert.equal(typeof a.managedFrameworkProbe,'function');assert.equal((await a.managedFrameworkProbe(phones.bumble,()=>true,{diagnostics:true})).responsive,true);assert.ok(!calls.some(args=>args.includes('dropbox')));
});
test('framework health does not depend on login or protected-screen UIAutomator accessibility',async t=>{
 const {a,calls}=android(t,{healthy:true});const result=await a.managedFrameworkProbe(phones.bumble,()=>true,{diagnostics:true});assert.equal(result.responsive,true);assert.equal(result.frameworkFailure,null);assert.ok(!calls.some(args=>args.includes('uiautomator')));
});
for(const windowOverride of ['Window title: mSystemBooted=false','mSafeMode=false mSystemReady=true mSystemBooted=true\nmSafeMode=false mSystemReady=true mSystemBooted=false'])test('unowned or ambiguous window text cannot prove framework failure: '+windowOverride,async t=>{
 const {a}=android(t,{windowOverride});const result=await a.managedFrameworkProbe(phones.bumble,()=>true,{diagnostics:true});assert.equal(result.frameworkFailure,null);assert.equal(result.responsive,false);
});
test('a changed boot invalidates the framework observation',async t=>{const {a}=android(t,{changedBoot:true});assert.equal(typeof a.managedFrameworkProbe,'function');await assert.rejects(a.managedFrameworkProbe(phones.bumble,()=>true),/rebooted/i);});
test('guest reboot is exact-bound and reserved before dispatch; cancellation prevents late input',async t=>{
 const {a,calls}=android(t);assert.equal(typeof a.rebootManagedFramework,'function');let reserved=false;
 await a.rebootManagedFramework(phones.bumble,boot,()=>true,()=>{reserved=true;assert.ok(!calls.some(args=>args.includes('reboot')))});assert.equal(reserved,true);assert.equal(calls.filter(args=>args.includes('reboot')).length,1);
 let valid=true;await assert.rejects(a.rebootManagedFramework(phones.bumble,boot,()=>valid,()=>{valid=false}),/changed|canceled/i);assert.equal(calls.filter(args=>args.includes('reboot')).length,1);
});
test('only a blank or acknowledgement-only AVD reply is transient and neither authorizes reboot',async t=>{
 for(const avdReply of ['',' \r\n','OK','\r\nOK\r\n']){
  const {a,calls}=android(t,{avdReply});
  await assert.rejects(a.managedFrameworkProbe(phones.bumble,()=>true),{code:'ANDROID_DEVICE_UNAVAILABLE'});
  await assert.rejects(a.rebootManagedFramework(phones.bumble,boot,()=>true,()=>assert.fail('No reservation')),/binding/i);
  assert.equal(calls.length,2);assert.ok(calls.every(args=>args.slice(2).join(' ')==='emu avd name'));
 }
});
test('different, partial and ambiguous AVD identities still stop the probe and cannot authorize a reboot',async t=>{
 for(const avdReply of ['Other\nOK','SpicySwipe_Bumble_API_3','SpicySwipe_Bumble_API_3\nOK','OK\nOK','\nOther\nOK']){
  const {a,calls}=android(t,{avdReply});
  await assert.rejects(a.managedFrameworkProbe(phones.bumble,()=>true),/AVD changed/i);
  await assert.rejects(a.rebootManagedFramework(phones.bumble,boot,()=>true,()=>assert.fail('No reservation')),/binding/i);
  assert.equal(calls.length,2);assert.ok(calls.every(args=>args.slice(2).join(' ')==='emu avd name'));
 }
});
