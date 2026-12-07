'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Android=require('../desktop/android.cjs');
const {phones}=require('../desktop/managed-phone.cjs');
const {currentBootGnssEvidence}=require('../desktop/managed-framework-recovery.cjs');
const boot='11111111-1111-4111-8111-111111111111',now=Date.UTC(2026,11,6,11,5);
const stamps=['2026-12-06 11:03:29','2026-12-06 11:04:29'];
const header=stamp=>`${stamp} system_server_watchdog (compressed text, 18000 bytes)`;
// Sanitized native watchdog grammar: no device identifiers, profile data or raw
// guest diagnostics. Android may truncate later threads after this complete main.
function report(stamp,pid,uptime,method='native_class_init_once'){
 return `${header(stamp)}\nSystemUptimeMs: ${uptime}\nProcess: system_server\nSubject: Blocked in handler on main thread (main) for 70s\nWatchdog-Type: watchdog\n----- pid ${pid} at ${stamp}.000000000+0000 -----\nCmd line: system_server\n"main" prio=5 tid=1 Native\n  at com.android.server.location.gnss.hal.GnssNative.${method}(Native method)\n  at com.android.server.location.gnss.hal.GnssNative.initializeHal(GnssNative.java:357)\n  at com.android.server.location.LocationManagerService$Lifecycle.onBootPhase(LocationManagerService.java:207)\n"background" prio=5 tid=2 Waiting\n  at java.lang.Object.wait(Native method)\n\n[[TRUNCATED]]\nEnd Data File\n`;
}
const reports={[stamps[0]]:report(stamps[0],'600',509000),[stamps[1]]:report(stamps[1],'700',569000)};
const metadata='Drop box contents: 200 entries\nSearching for: system_server_watchdog\n'+
 Array.from({length:12},(_,i)=>header('2026-12-05 10:'+String(i).padStart(2,'0')+':00')).join('\n')+'\n'+stamps.map(header).join('\n')+'\n';
function sample(watchdog,extra={}){return {bootId:boot,systemServer:'900',uptimeMs:600000,deviceTimeMs:now,offsetMinutes:0,bootComplete:true,responsive:false,frameworkFailure:'not-ready',watchdog,...extra};}
function device(t,options={}){
 const sdk=fs.mkdtempSync(path.join(os.tmpdir(),'framework-dropbox-'));t.after(()=>fs.rmSync(sdk,{recursive:true,force:true}));
 fs.mkdirSync(path.join(sdk,'platform-tools'));fs.writeFileSync(path.join(sdk,'platform-tools','adb'),'');
 let valid=true,bootReads=0,pidReads=0;const calls=[],a=new Android({sdkRoot:sdk,platform:'linux',execFile:(file,args,settings,callback)=>{
  assert.equal(settings.maxBuffer,1024*1024);assert.equal(settings.timeout,15000);
  assert.deepEqual(args.slice(0,2),['-s',phones.bumble.serial]);const cmd=args.slice(2).join(' ');calls.push(cmd);
  let value='',error=null;
  if(cmd==='emu avd name')value=phones.bumble.avd+'\nOK';
  else if(cmd==='shell cat /proc/sys/kernel/random/boot_id')value=options.changedBoot&&++bootReads>1?'22222222-2222-4222-8222-222222222222':boot;
  else if(cmd==='shell cat /proc/uptime')value='600.00 1.00';
  else if(cmd==='shell date +%s')value=String((options.now??now)/1000);
  else if(cmd==='shell date +%z')value=options.zone??'+0000';
  else if(cmd==='shell pidof system_server')value=options.changedPid&&++pidReads>1?'901':'900';
  else if(cmd==='shell getprop sys.boot_completed')value='1';
  else if(cmd==='shell dumpsys window')value='mSafeMode=false mSystemReady=true mSystemBooted='+Boolean(options.healthy);
  else if(cmd==='shell dumpsys dropbox system_server_watchdog')value=options.metadata??metadata;
  else if(cmd==='shell dumpsys dropbox --print system_server_watchdog')error=Object.assign(Error('whole history exceeds buffer'),{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'});
  else if(cmd.startsWith('shell dumpsys dropbox --print system_server_watchdog ')){
   const stamp=cmd.slice('shell dumpsys dropbox --print system_server_watchdog '.length);
   value=options.reports?.[stamp]??reports[stamp];assert.equal(typeof value,'string','Only an exact known timestamp may be queried');
   if(options.reportError)error=Object.assign(Error('observation failed'),{code:1});
  }else assert.fail('Unexpected command '+cmd);
  if(options.driftAfter===cmd){if(options.drift==='serial')a.serial='emulator-5554';else if(options.drift==='epoch')a.inputEpoch++;else valid=false;}
  queueMicrotask(()=>callback(error,value,''));
 }});a.serial=phones.bumble.serial;
 return {a,calls,probe:()=>a.managedFrameworkProbe(phones.bumble,()=>valid,{diagnostics:true}),prints:()=>calls.filter(c=>c.includes('dropbox --print'))};
}

test('oversized watchdog history is replaced by metadata and only two exact recent report reads',async t=>{
 const f=device(t);const s=await f.probe();
 assert.deepEqual(f.prints(),stamps.map(stamp=>'shell dumpsys dropbox --print system_server_watchdog '+stamp));
 assert.ok(Buffer.byteLength(s.watchdog)<=1024*1024);assert.ok(currentBootGnssEvidence(s));
 assert.equal(s.systemServer,'900');assert.equal(s.frameworkFailure,'not-ready');
});

test('observed native class initialization proves only the blocked main thread with its boot lifecycle',()=>{
 const original=reports[stamps[1]];assert.ok(currentBootGnssEvidence(sample(original,{systemServer:'700'})));
 for(const changed of [
  original.replace('native_class_init_once(Native method)','class_init_once(Native method)'),
  original.replace('native_class_init_once(Native method)','native_class_init_onceOther(Native method)'),
  original.replace('"main" prio=5 tid=1 Native','"main" prio=5 tid=1 Runnable'),
  original.replace('"main" prio=5 tid=1 Native','"other" prio=5 tid=1 Native'),
  original.replace('main thread (main)','foreground thread (android.fg)').replace('"main" prio=5 tid=1 Native','"android.fg" prio=5 tid=1 Native'),
  original.replace('Cmd line: system_server','Cmd line: other_process'),
  original.replace('GnssNative.initializeHal','Unrelated.initializeHal'),
  original.replace('LocationManagerService$Lifecycle.onBootPhase','Unrelated.onBootPhase'),
  original.replace('  at com.android.server.location.gnss.hal.GnssNative.native_class_init_once(Native method)','"background" prio=5 tid=2 Native\n  at com.android.server.location.gnss.hal.GnssNative.native_class_init_once(Native method)')
 ])assert.equal(currentBootGnssEvidence(sample(changed,{systemServer:'700'})),null);
 for(const extra of [{deviceTimeMs:now-120000},{uptimeMs:100000},{systemServer:'999'}, {offsetMinutes:null}])
  assert.equal(currentBootGnssEvidence(sample(original,extra)),null);
});

test('metadata must be recent, within the current boot, well formed and unambiguous',async t=>{
 for(const list of ['',header('2026-12-05 11:04:29'),header('2026-12-06 11:06:29'),header('2026-02-30 11:04:29'),
  header(stamps[1])+'\n'+header(stamps[1]),header(stamps[1]).replace('system_server_watchdog','system_server_crash'),
  header(stamps[1]).replace('18000','NaN'),'x'.repeat(1024*1024+1)]){
  const f=device(t,{metadata:list});const s=await f.probe();assert.equal(f.prints().length,0,list.slice(0,80));assert.equal(currentBootGnssEvidence(s),null);
 }
 const f=device(t,{zone:'unknown'});assert.equal(currentBootGnssEvidence(await f.probe()),null);assert.equal(f.prints().length,0);
});

test('wrong, duplicate, incomplete and oversized selected reports cannot supply partial recovery evidence',async t=>{
 const original=reports[stamps[0]];
 for(const changed of ['',original.replace(stamps[0],stamps[1]),original+'\n'+reports[stamps[1]],
  original.replace('system_server_watchdog','system_server_crash'),original.replace('18000','18001'),
  original.replace('End Data File',''),original.slice(0,original.indexOf('GnssNative')),
  original+'x'.repeat(1024*1024)]){
  const f=device(t,{reports:{[stamps[0]]:changed}});assert.equal(currentBootGnssEvidence(await f.probe()),null);
 }
 const padding='x'.repeat(600000)+'\n';const f=device(t,{reports:Object.fromEntries(stamps.map(stamp=>[stamp,reports[stamp].replace('End Data File',padding+'End Data File')]))});
 assert.equal(currentBootGnssEvidence(await f.probe()),null);assert.equal(f.prints().length,2);
 const failure=device(t,{reportError:true});assert.equal(currentBootGnssEvidence(await failure.probe()),null);
});

test('ownership drift stops collection and final boot or process drift rejects the sample',async t=>{
 for(const driftAfter of ['shell dumpsys dropbox system_server_watchdog','shell dumpsys dropbox --print system_server_watchdog '+stamps[0]]){
  for(const drift of ['valid','serial','epoch']){
   const f=device(t,{driftAfter,drift});await assert.rejects(f.probe(),/canceled|changed/);
   assert.ok(f.prints().length<=Number(driftAfter.includes('--print')));
  }
 }
 for(const options of [{changedBoot:true},{changedPid:true}]){const f=device(t,options);await assert.rejects(f.probe(),/rebooted|restarted/);}
 const healthy=device(t,{healthy:true});assert.equal((await healthy.probe()).responsive,true);assert.equal(healthy.calls.some(c=>c.includes('dropbox')),false);
});

test('bounded class-init evidence retains the existing one-reboot pending-action and stable-readiness contract',async t=>{
 const {ManagedFrameworkRecovery}=require('../desktop/managed-framework-recovery.cjs');
 const config=require('../desktop/mobile-config.cjs').normalize({mode:'like',autoSend:false,autoOpeners:false,
  swipe:{maxSwipes:1000,sessionMinutes:null,allowBackground:true,likeRatio:1}});
 for(const lostAck of [false,true]){
  const f=device(t),root=fs.mkdtempSync(path.join(os.tmpdir(),'bounded-framework-recovery-')),directory=path.join(root,'receipts');fs.mkdirSync(directory);
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  if(process.platform==='win32')for(const dir of [root,directory])require('./fixtures/web-receipt-directory.cjs')(t,dir);
  let time=0,reboots=0;const newBoot='22222222-2222-4222-8222-222222222222';
  const checkpoint={version:1,platform:'bumble',binding:{...phones.bumble},config,
   session:{runId:'original-run',status:'paused',phase:'paused',count:94,limit:1000,endsAt:null,config:config.swipe},
   pendingAction:{kind:'like',identity:'example-original',name:'Example',runId:'original-run',count:94,issued:true,sessionEndsAt:null},
   verificationProgress:{runId:'original-run',count:93},verificationArmed:false};
  const before=structuredClone(checkpoint);
  const native={serial:phones.bumble.serial,
   managedFrameworkProbe:async(_binding,current)=>{
    assert.equal(current(),true);
    return reboots?{...sample(undefined),bootId:newBoot,systemServer:'999',uptimeMs:time,deviceTimeMs:now+time,responsive:true,frameworkFailure:null}:
     {...await f.probe(),uptimeMs:600000+time,deviceTimeMs:now+time};
   },
   rebootManagedFramework:async(_binding,expected,current,reserve)=>{
    assert.equal(expected,boot);assert.equal(current(),true);reserve();
    const receipt=JSON.parse(fs.readFileSync(path.join(directory,recovery.scopeKey(checkpoint)+'.json'),'utf8'));
    assert.equal(receipt.bootId,expected);assert.equal(receipt.scope,recovery.scope(checkpoint));reboots++;
    if(lostAck)throw Object.assign(Error('Lost reboot acknowledgment'),{code:'ANDROID_COMMAND_TIMEOUT'});
   }};
  const recovery=new ManagedFrameworkRecovery({platform:'bumble',device:native,directory,now:()=>time,readLocationReceipt:async()=>newBoot});
  const step=()=>recovery.recover({checkpoint:structuredClone(checkpoint),current:()=>true,getCheckpoint:()=>structuredClone(checkpoint),
   wait:async ms=>{time+=ms},prepare:async()=>({ready:true,phase:'app'})});
  assert.equal((await step()).recovering,true);assert.equal(reboots,1);assert.deepEqual(checkpoint,before);
  time+=89999;assert.equal((await step()).recovering,true);assert.equal(reboots,1);
  time++;assert.equal((await step()).recovered,true);assert.equal(reboots,1);assert.deepEqual(checkpoint,before);
  assert.equal((await step()).recovered,false);assert.equal(reboots,1);
 }
});
