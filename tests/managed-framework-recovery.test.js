'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Android=require('../desktop/android.cjs');
const Config=require('../desktop/mobile-config.cjs');
const {phones}=require('../desktop/managed-phone.cjs');
const oldBoot='11111111-1111-4111-8111-111111111111',newBoot='22222222-2222-4222-8222-222222222222';
const now=Date.UTC(2026,11,6,11,5,0);
function watchdog(at='2026-12-06 11:04:29',uptime=569000){return `Drop box contents: 1 entries\n========================================\n${at} system_server_watchdog (compressed text, 1000 bytes)\nSystemUptimeMs: ${uptime}\nProcess: system_server\nSubject: Blocked in handler on main thread (main) for 70s\nWatchdog-Type: watchdog\n----- pid 600 at 2026-12-06 11:04:18.000000000+0000 -----\nCmd line: system_server\n"main" prio=5 tid=1 Native\n  at com.android.server.location.gnss.hal.GnssNative.native_init(Native method)\n`;}
function sample(changes={}){return {bootId:oldBoot,systemServer:'600',uptimeMs:600000,deviceTimeMs:now,offsetMinutes:0,bootComplete:true,responsive:false,frameworkFailure:'not-ready',watchdog:watchdog(),...changes};}
function checkpoint(){const config=Config.normalize({mode:'like',autoSend:false,autoOpeners:false,swipe:{maxSwipes:1000,sessionMinutes:null,allowBackground:true,likeRatio:1}});return {version:1,platform:'bumble',binding:{...phones.bumble},config,session:{runId:'original-run',status:'running',phase:'reviewing',count:676,limit:1000,endsAt:null,config:config.swipe},pendingAction:{kind:'like',identity:'original-profile',name:'Example',runId:'original-run',count:676,issued:true},verificationProgress:{runId:'original-run',count:675},verificationArmed:false};}
function implementation(){assert.equal(typeof Android.prototype.managedFrameworkProbe,'function','Android needs a bounded framework probe, not only an ADB echo');return require('../desktop/managed-framework-recovery.cjs');}
function fixture(t,options={}){
 const {ManagedFrameworkRecovery}=implementation(),root=fs.mkdtempSync(path.join(os.tmpdir(),'spicyswipe-framework-')),dir=path.join(root,'receipts');fs.mkdirSync(dir);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32')for(const folder of [root,dir])require('./fixtures/web-receipt-directory.cjs')(t,folder);
 let cp=checkpoint(),time=0,valid=true,boot=oldBoot,reboots=0,preparations=0,probes=0,city=newBoot,healthy=false;
 const waits=[],device={serial:phones.bumble.serial,inputEpoch:0,
  async managedFrameworkProbe(binding,current,{diagnostics=false}={}){assert.deepEqual(binding,phones.bumble);assert.equal(current(),true);probes++;return options.probe?.({boot,time,probes,diagnostics})||sample({bootId:boot,systemServer:boot===oldBoot?'600':'900',responsive:healthy,watchdog:diagnostics?watchdog():undefined,uptimeMs:boot===oldBoot?600000+time:time,deviceTimeMs:now+time});},
  async rebootManagedFramework(binding,expected,current,reserve){assert.deepEqual(binding,phones.bumble);assert.equal(expected,oldBoot);assert.equal(current(),true);reserve();assert.ok(fs.readdirSync(dir).length);if(options.beforeReboot)options.beforeReboot();assert.equal(current(),true);reboots++;boot=newBoot;healthy=true;if(options.lostAck)throw Object.assign(Error('lost acknowledgment'),{code:'ANDROID_COMMAND_TIMEOUT'});}
 };
 const make=()=>new ManagedFrameworkRecovery({platform:'bumble',device,directory:dir,readLocationReceipt:async()=>city,now:()=>time});
 const advance=async ms=>{waits.push(ms);time+=ms;options.onWait?.({time,setValid:value=>{valid=value},setCity:value=>{city=value},setCheckpoint:fn=>{cp=fn(cp)},setBoot:value=>{boot=value},setHealthy:value=>{healthy=value}});};
 const recovery=make(),step=(instance=recovery)=>instance.recover({checkpoint:structuredClone(cp),current:()=>valid,getCheckpoint:()=>structuredClone(cp),wait:advance,prepare:async current=>{assert.equal(current(),true);preparations++;return options.prepare?.()||{ready:true,phase:'app'};}});
 const invoke=async(instance=recovery)=>{let result=await step(instance);for(let i=0;result.recovering&&i<200;i++){await advance(5000);result=await step(instance);}return result;};
 return {invoke,step,advance,make,recovery,device,dir,waits,cp:()=>cp,setCp:value=>{cp=value},stats:()=>({time,reboots,preparations,probes}),setValid:value=>{valid=value}};
}

test('current-boot GNSS watchdog plus failed framework observations permits one preserved guest recovery',async t=>{
 const f=fixture(t);const before=structuredClone(f.cp());const result=await f.invoke();
 assert.equal(result.recovered,true);assert.ok(f.stats().time>=90000);assert.equal(f.stats().reboots,1);assert.ok(f.stats().preparations>=2);assert.deepEqual(f.cp(),before);
 assert.ok(f.waits.every(ms=>ms<=30000));assert.equal((await f.invoke(f.make())).recovered,false);assert.equal(f.stats().reboots,1);
});
test('lost reboot acknowledgment is consumed and observed without replay',async t=>{
 const f=fixture(t,{lostAck:true});assert.equal((await f.invoke()).recovered,true);await f.invoke(f.make());assert.equal(f.stats().reboots,1);
});
for(const variant of ['healthy','old-boot','future-event','future-uptime','wrong-process','no-gnss','wrong-thread','mismatched-thread','wrong-command','mismatched-pid','malformed-clock','unknown-offset','unreadable-app'])test('no reboot from '+variant+' evidence',async t=>{
 const modify=s=>{
  if(variant==='healthy')s.responsive=true;
  if(variant==='old-boot')s.watchdog=watchdog('2026-12-05 11:04:29');
  if(variant==='future-event')s.watchdog=watchdog('2026-12-06 11:06:29');
  if(variant==='future-uptime')s.watchdog=watchdog(undefined,900000);
  if(variant==='wrong-process')s.watchdog=s.watchdog.replace('Process: system_server','Process: app');
  if(variant==='no-gnss')s.watchdog=s.watchdog.replace('GnssNative.native_init','OtherNative.native_init');
  if(variant==='wrong-thread')s.watchdog=s.watchdog.replace('"main" prio=5','"background" prio=5');
  if(variant==='mismatched-thread')s.watchdog=s.watchdog.replace('main thread (main)','foreground thread (android.fg)');
  if(variant==='wrong-command')s.watchdog=s.watchdog.replace('Cmd line: system_server','Cmd line: other.process');
  if(variant==='mismatched-pid')s.systemServer='900';
  if(variant==='unreadable-app')s.frameworkFailure=null;
  if(variant==='malformed-clock')s.deviceTimeMs=NaN;
  if(variant==='unknown-offset')s.offsetMinutes=null;
  return s;
 };
 const f=fixture(t,{probe:()=>modify(sample())});const result=await f.invoke();assert.equal(result.recovered,false);assert.equal(f.stats().reboots,0);
});
test('timezone offset and boot uptime jointly scope GNSS watchdog evidence',()=>{
 const {currentBootGnssEvidence}=implementation();
 assert.ok(currentBootGnssEvidence(sample({offsetMinutes:-480,watchdog:watchdog('2026-12-06 03:04:29')})));
 assert.equal(currentBootGnssEvidence(sample({offsetMinutes:-480})),null);
});
test('a daemon thread cannot lend its GNSS stack to the blocked main thread',()=>{
 const {currentBootGnssEvidence}=implementation();
 const wrongThread=watchdog().replace('  at com.android.server.location.gnss.hal.GnssNative.native_init(Native method)',
  '  at other.Native.wait(Native method)\n"ReferenceQueueDaemon" daemon prio=5 tid=3 Native\n  at com.android.server.location.gnss.hal.GnssNative.native_init(Native method)');
 assert.equal(currentBootGnssEvidence(sample({watchdog:wrongThread})),null);
});
test('two failing probes must belong to the same boot before reservation',async t=>{
 const f=fixture(t,{probe:({probes})=>sample({bootId:probes===1?oldBoot:newBoot})});assert.equal((await f.invoke()).recovered,false);assert.equal(f.stats().reboots,0);
});
for(const change of ['pause','stop','run','count','verified','pending','config','binding'])test('scope change cancels recovery before reboot: '+change,async t=>{
 const f=fixture(t,{onWait:({setCheckpoint})=>setCheckpoint(cp=>{if(change==='pause'||change==='stop')cp.session.status=change==='pause'?'paused':'idle';if(change==='run')cp.session.runId='replacement';if(change==='count')cp.session.count++;if(change==='verified')cp.verificationProgress.count++;if(change==='pending')cp.pendingAction.identity='other';if(change==='config')cp.config.swipe.likeRatio=0;if(change==='binding')cp.binding.serial='emulator-5554';return cp;})});
 await assert.rejects(f.invoke(),/cancel|changed/i);assert.equal(f.stats().reboots,0);
});
test('cancellation after reservation consumes allowance without a late reboot',async t=>{
 let f;f=fixture(t,{beforeReboot:()=>f.setValid(false)});await assert.rejects(f.invoke());assert.equal(f.stats().reboots,0);f.setValid(true);const result=await f.invoke(f.make());assert.equal(result.recovered,false);assert.equal(f.stats().reboots,0);
});
test('concurrent recovery instances cannot reserve a second reboot',async t=>{
 const f=fixture(t);const results=await Promise.all([f.invoke(),f.invoke(f.make())]);assert.equal(results.filter(x=>x.recovered).length,1);assert.equal(f.stats().reboots,1);
});
for(const variant of ['city','same-boot','framework-churn','attention','store'])test('readiness remains blocked after '+variant,async t=>{
 const f=fixture(t,{onWait:({time,setCity,setBoot,setHealthy})=>{if(time<10000)return;if(variant==='city')setCity(oldBoot);if(variant==='same-boot')setBoot(oldBoot);if(variant==='framework-churn')setHealthy(false);},prepare:()=>variant==='attention'?{ready:false,phase:'attention'}:variant==='store'?{ready:true,phase:'store',needsInstall:true}:{ready:true,phase:'app'}});
 const result=await f.invoke();assert.equal(result.recovered,false);assert.equal(result.attention,true);assert.equal(f.stats().reboots,1);assert.ok(f.stats().time<=910000);await f.invoke(f.make());assert.equal(f.stats().reboots,1);
});
test('an incomplete or symlinked recovery receipt cannot restore action authority',async t=>{
 const f=fixture(t);await f.invoke();const file=path.join(f.dir,fs.readdirSync(f.dir).find(name=>name.endsWith('.json')));fs.writeFileSync(file,'');assert.equal((await f.invoke(f.make())).recovered,false);if(process.platform!=='win32'){fs.rmSync(file);fs.symlinkSync('/dev/null',file);assert.equal((await f.invoke(f.make())).recovered,false);}assert.equal(f.stats().reboots,1);
});
test('startup readiness returns promptly and survives polling through an eight-minute boot',async t=>{
 const f=fixture(t,{probe:({boot,time,diagnostics})=>sample({bootId:boot,systemServer:boot===oldBoot?'600':'900',uptimeMs:boot===oldBoot?600000+time:time,deviceTimeMs:now+time,responsive:boot!==oldBoot&&time>=480000,frameworkFailure:boot!==oldBoot&&time>=480000?null:'not-ready',watchdog:diagnostics?watchdog():undefined})});
 const first=await f.step();assert.equal(first.recovering,true);assert.ok(f.stats().time<=5000);assert.equal(f.stats().reboots,1);
 const result=await f.invoke(f.make());assert.equal(result.recovered,true);assert.ok(f.stats().time>=570000);assert.equal(f.stats().reboots,1);
});
test('transient readiness probe failure restarts the stable observation window',async t=>{
 const f=fixture(t,{probe:({boot,time,probes,diagnostics})=>{if(probes===4)throw Object.assign(Error('transport timeout'),{code:'ANDROID_COMMAND_TIMEOUT'});return sample({bootId:boot,systemServer:boot===oldBoot?'600':'900',uptimeMs:boot===oldBoot?600000+time:time,deviceTimeMs:now+time,responsive:boot!==oldBoot,watchdog:diagnostics?watchdog():undefined});}});
 assert.equal((await f.invoke()).recovered,true);assert.ok(f.stats().time>=100000);assert.equal(f.stats().reboots,1);
});
test('a repeated current-boot GNSS framework restart sequence supports recovery after its PID advances',()=>{
 const {currentBootGnssEvidence}=implementation();const history=watchdog('2026-12-06 11:02:29',449000)+watchdog().replace('pid 600','pid 700');
 assert.ok(currentBootGnssEvidence(sample({systemServer:'900',watchdog:history})));
 assert.equal(currentBootGnssEvidence(sample({systemServer:'900',watchdog:history.replace('Cmd line: system_server','Cmd line: other.process')})),null);
});
test('guest framework identity changes restart the readiness interval across process polling',async t=>{
 const f=fixture(t,{probe:({boot,time,diagnostics})=>sample({bootId:boot,systemServer:boot===oldBoot?'600':time<55000?'900':'901',uptimeMs:boot===oldBoot?600000+time:time,deviceTimeMs:now+time,responsive:boot!==oldBoot,watchdog:diagnostics?watchdog():undefined})});
 assert.equal((await f.invoke()).recovered,true);assert.ok(f.stats().time>=145000);assert.equal(f.stats().reboots,1);
});
test('clock rollback fails closed without granting a renewed reboot or deadline',async t=>{
 const f=fixture(t);assert.equal((await f.step()).recovering,true);await f.advance(-10000);const result=await f.step(f.make());assert.equal(result.attention,true);assert.equal(f.stats().reboots,1);
});
test('a corrupted stable candidate cannot assert ninety seconds of proven readiness',async t=>{
 const f=fixture(t);await f.step();const file=path.join(f.dir,fs.readdirSync(f.dir).find(name=>name.endsWith('.progress')));const record=JSON.parse(fs.readFileSync(file));record.candidate.firstUptime=-100000;fs.writeFileSync(file,JSON.stringify(record));const result=await f.step(f.make());assert.equal(result.recovered,false);assert.equal(result.attention,true);
});
test('reservation storage failure sends no guest reboot',async t=>{
 const f=fixture(t),write=fs.writeFileSync;t.mock.method(fs,'writeFileSync',(file,...args)=>{if(typeof file==='number')throw Error('disk full');return write(file,...args)});await assert.rejects(f.step(),/receipt|storage/i);assert.equal(f.stats().reboots,0);
});
test('recovery receipts omit profile names, raw watchdog text and action details',async t=>{
 const f=fixture(t);await f.invoke();for(const name of fs.readdirSync(f.dir).filter(name=>name!=='.fixture-directory-handle')){const text=fs.readFileSync(path.join(f.dir,name),'utf8');assert.doesNotMatch(text,/Example|original-profile|GnssNative|private watchdog|pendingAction/);}
});
test('an already completed recovery never pauses later legitimate progress in the same run',async t=>{
 const f=fixture(t);await f.invoke();const cp=structuredClone(f.cp());cp.session.count=677;cp.pendingAction=null;cp.verificationProgress.count=677;f.setCp(cp);assert.deepEqual(await f.step(f.make()),{recovered:false});assert.equal(f.stats().reboots,1);
});
test('an incomplete receipt/result pair cannot bypass readiness by omitting scope',async t=>{
 const f=fixture(t);await f.step();const file=path.join(f.dir,fs.readdirSync(f.dir).find(name=>name.endsWith('.json'))),receipt=JSON.parse(fs.readFileSync(file));delete receipt.scope;fs.writeFileSync(file,JSON.stringify(receipt));fs.writeFileSync(file+'.result',JSON.stringify({recovered:true}));const out=await f.step(f.make());assert.equal(out.attention,true);assert.equal(out.recovered,false);
});
test('a transient completed-receipt diagnostic failure does not turn into an account session error',async t=>{
 let fail=false;const f=fixture(t,{probe:({boot,time,diagnostics})=>{if(fail)throw Object.assign(Error('temporary ADB failure'),{code:'ANDROID_COMMAND_TIMEOUT'});return sample({bootId:boot,systemServer:boot===oldBoot?'600':'900',uptimeMs:boot===oldBoot?600000+time:time,deviceTimeMs:now+time,responsive:boot!==oldBoot,watchdog:diagnostics?watchdog():undefined});}});await f.invoke();fail=true;assert.deepEqual(await f.step(f.make()),{recovered:false});assert.equal(f.stats().reboots,1);
});
test('a new original run receives a distinct allowance but a new boot in one run does not',async t=>{
 const f=fixture(t);await f.invoke();f.setCp({...f.cp(),session:{...f.cp().session,runId:'next-original-run'},pendingAction:null,verificationProgress:{runId:'next-original-run',count:676}});
 assert.notEqual(f.recovery.scopeKey(f.cp()),f.recovery.scopeKey(checkpoint()));
});
