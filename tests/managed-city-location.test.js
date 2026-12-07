'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {phones,ManagedPhone}=require('../desktop/managed-phone.cjs');
const {parseCityLocation,applyCityLocation}=require('../web/managed-city-location.cjs');
const boot1='11111111-1111-4111-8111-111111111111',boot2='22222222-2222-4222-8222-222222222222';

// The worker does two four-command boot checks (15s per command), an 8s geo
// command and may wait 3s after a transient failure. This is a test liveness
// bound, not a seven-second performance requirement on a busy build host.
function waitForWorkerReceipt(child,file,timeoutMs=150000){
 return new Promise((resolve,reject)=>{
  let polling,timer,finished=false;
  const finish=(error,value)=>{
   if(finished)return;finished=true;clearTimeout(timer);clearInterval(polling);
   child.off('exit',onExit);child.off('error',onError);
   if(error)reject(error);else resolve(value);
  };
  const onExit=()=>finish(Error('Managed location worker exited before publishing its boot receipt.'));
  const onError=()=>finish(Error('Managed location worker failed before publishing its boot receipt.'));
  const observe=()=>{
   try{finish(null,fs.readFileSync(file,'utf8'))}
   catch(error){if(error.code!=='ENOENT')finish(error)}
  };
  child.once('exit',onExit);child.once('error',onError);
  if(child.exitCode!==null||child.signalCode!==null){onExit();return}
  try{
   // Keep the receipt directory absent: the real worker must create it. Poll
   // the atomically published file without depending on filesystem events.
   timer=setTimeout(()=>finish(Error('Managed location worker did not publish its boot receipt before the test deadline.')),timeoutMs);
   polling=setInterval(observe,100);
   observe();
  }catch(error){finish(error)}
 });
}

function receiptWaitFixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'managed-city-wait-')),file=path.join(dir,'receipt');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const child=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null});let reads=0;
 const read=fs.readFileSync;t.mock.method(fs,'readFileSync',(candidate,...args)=>{if(candidate===file)reads++;return read(candidate,...args)});
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 return {child,file,reads:()=>reads,publish:()=>fs.writeFileSync(file,boot1)};
}

test('worker receipt readiness tolerates a valid delayed publication beyond the old seven-second deadline',async t=>{
 const f=receiptWaitFixture(t),waiting=waitForWorkerReceipt(f.child,f.file);
 setTimeout(f.publish,8000);t.mock.timers.tick(8100);
 assert.equal(await waiting,boot1);const reads=f.reads();t.mock.timers.tick(150000);assert.equal(f.reads(),reads);
 assert.equal(f.child.listenerCount('exit'),0);assert.equal(f.child.listenerCount('error'),0);
});

test('worker receipt wait fails promptly for exit or spawn failure and remains bounded for a silent worker',async t=>{
 const f=receiptWaitFixture(t);
 for(const event of ['exit','error']){
  const failed=assert.rejects(waitForWorkerReceipt(f.child,f.file),/worker (exited|failed)/);
  f.child.emit(event,event==='error'?Error('synthetic spawn failure'):1);await failed;
 }
 const bounded=assert.rejects(waitForWorkerReceipt(f.child,f.file,1000),/test deadline/);
 t.mock.timers.tick(1000);await bounded;const reads=f.reads();t.mock.timers.tick(150000);assert.equal(f.reads(),reads);
 assert.equal(f.child.listenerCount('exit'),0);assert.equal(f.child.listenerCount('error'),0);
});

test('receipt wait observes an already-published file and rejects an already-exited child or a read error',async t=>{
 const f=receiptWaitFixture(t);fs.writeFileSync(f.file,boot1);
 assert.equal(await waitForWorkerReceipt(f.child,f.file),boot1);
 f.child.exitCode=1;await assert.rejects(waitForWorkerReceipt(f.child,f.file),/worker exited/);
 f.child.exitCode=null;fs.unlinkSync(f.file);fs.mkdirSync(f.file);
 await assert.rejects(waitForWorkerReceipt(f.child,f.file));
});

test('managed city location is optional and accepts only bounded city-level decimal degrees',()=>{
 assert.equal(parseCityLocation(),null);assert.equal(parseCityLocation(''),null);
 assert.deepEqual(parseCityLocation('12.34, -56.78'),{latitude:'12.34',longitude:'-56.78'});
 assert.deepEqual(parseCityLocation('-90,180'),{latitude:'-90',longitude:'180'});
 for(const bad of ['91,0','0,-181','12.345,32','0,1;bad','1e1,30','1,2,3','  '])
  assert.throws(()=>parseCityLocation(bad),error=>!error.message.includes(bad)&&/city location/i.test(error.message));
});

test('only a stable matching boot receives longitude first, and the receipt is reused until the guest reboots',async()=>{
 for(const phone of Object.values(phones)){
  const point=parseCityLocation('12.34,-56.78'),calls=[];let current=boot1,receipt,ready=false;
  const state={
   boot:async(serial,avd)=>{assert.equal(serial,phone.serial);assert.equal(avd,phone.avd);return {phase:ready?'ready':'booting',bootId:current}},
   readReceipt:async()=>receipt,writeReceipt:async(serial,id)=>{assert.equal(serial,phone.serial);receipt=id},
   fix:async args=>{calls.push(args);return 'OK\r\n'},
  };
  assert.equal(await applyCityLocation(phone,null,{boot:()=>assert.fail('unset must not contact ADB')}),true);
  assert.equal(await applyCityLocation(phone,point,state),false);assert.deepEqual(calls,[]);
  ready=true;
  assert.equal(await applyCityLocation(phone,point,state),true);assert.equal(receipt,boot1);
  assert.equal(await applyCityLocation(phone,point,state),true);assert.equal(calls.length,1);
  assert.deepEqual(calls[0],['-s',phone.serial,'emu','geo','fix','-56.78','12.34']);
  current=boot2;assert.equal(await applyCityLocation(phone,point,state),true);assert.equal(calls.length,2);assert.equal(receipt,boot2);
 }
});

test('a wrong managed binding, unstable boot, or rejected GPS command cannot publish readiness',async()=>{
 const phone=phones.bumble;const point=parseCityLocation('12.34,-56.78');
 const state={boot:async()=>({phase:'ready',bootId:boot1}),readReceipt:async()=>null,
  writeReceipt:()=>assert.fail('no receipt'),fix:async()=> 'OK'};
 assert.equal(await applyCityLocation({...phone,serial:phones.hinge.serial},point,{...state,boot:()=>assert.fail('wrong serial')}),false);
 assert.equal(await applyCityLocation(phone,point,{...state,fix:async()=> 'KO: rejected'}),false);
 let reads=0;
 assert.equal(await applyCityLocation(phone,point,{...state,boot:async()=>({phase:'ready',bootId:++reads===1?boot1:boot2})}),false);
});

test('managed preparation waits for the current boot command receipt and never depends on a guest app requesting GPS',async()=>{
 let receipt=boot1;const calls=[];
 const device={serial:phones.bumble.serial,managedBoot:async()=>({phase:'ready',bootId:boot2}),
  managedStartupState:async()=>({ready:true,systemUi:null}),
  isAppInstalled:async()=>true,openApp:async()=>calls.push('app')};
 const managed=new ManagedPhone('bumble',device,async serial=>{assert.equal(serial,device.serial);return receipt});
 assert.equal((await managed.prepare(()=>true)).ready,false);assert.deepEqual(calls,[]);
 receipt=boot2;assert.equal((await managed.prepare(()=>true)).ready,true);assert.deepEqual(calls,['app']);
});

test('Linux supervisor worker uses the verified ADB target and records only its boot ID',{skip:process.platform!=='linux'},async t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'managed-city-test-'));
 let child,closed;
 const stop=async()=>{
  let escalation;
  try{
   if(child&&child.exitCode===null&&child.signalCode===null){
    child.kill();escalation=setTimeout(()=>child.kill('SIGKILL'),1000);escalation.unref();
   }
   if(closed)await closed;
  }finally{clearTimeout(escalation)}
 };
 t.after(async()=>{try{await stop()}finally{fs.rmSync(tmp,{recursive:true,force:true})}});
 const script=require.resolve('../web/managed-city-location.cjs'),phone=phones.bumble;
 const args=[script,phone.avd,phone.serial,String(process.pid)];
 const env={...process.env,ANDROID_HOME:tmp,TMPDIR:tmp,SPICYSWIPE_ANDROID_CITY_LOCATION:''};
 // The unconfigured worker does not need an SDK.
 // Bound startup without imposing a five-second performance limit on a busy host.
 const unconfigured=spawnSync(process.execPath,args,{env,timeout:30000});
 assert.ifError(unconfigured.error);assert.equal(unconfigured.signal,null);assert.equal(unconfigured.status,0);
 env.SPICYSWIPE_ANDROID_CITY_LOCATION='12.34,-56.78';
 fs.mkdirSync(path.join(tmp,'platform-tools'));
 const adb=path.join(tmp,'platform-tools','adb');
 fs.writeFileSync(adb,`#!/bin/sh
if [ "$1" = devices ]; then echo 'emulator-5556 device'; exit; fi
[ "$1" = -s ] && [ "$2" = emulator-5556 ] || exit 1
shift 2
case "$*" in
 'shell getprop sys.boot_completed') echo 1 ;;
 'emu avd name') echo SpicySwipe_Bumble_API_36; echo OK ;;
 'shell cat /proc/sys/kernel/random/boot_id') echo ${boot1} ;;
 'emu geo fix -56.78 12.34') echo OK ;;
 *) exit 1 ;;
esac
`,{mode:0o700});
 const receipt=path.join(tmp,'spicyswipe-managed-city',phone.serial);
 assert.equal(fs.existsSync(path.dirname(receipt)),false);
 child=spawn(process.execPath,args,{env,stdio:['ignore','pipe','pipe']});
 closed=new Promise(resolve=>child.once('close',resolve));
 let output='';child.stdout.on('data',s=>output+=s);child.stderr.on('data',s=>output+=s);
 assert.equal(await waitForWorkerReceipt(child,receipt),boot1);
 assert.equal(child.exitCode,null);assert.equal(child.signalCode,null);
 assert.equal(fs.statSync(path.dirname(receipt)).mode&0o777,0o700);
 assert.equal(fs.statSync(receipt).mode&0o777,0o600);
 await stop(); // Close includes stdout/stderr drain before the privacy check.
 assert.doesNotMatch(output,/12\.34|56\.78/);
});
