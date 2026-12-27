'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {ManagedPhone,BootRecoveryStore,phones}=require('../desktop/managed-phone.cjs');
const oldBoot='12345678-1234-4234-9234-123456789abc',bootId='12345678-1234-4234-9234-123456789def';
const binding={...phones.bumble,bootId},home={ready:false,launcherHome:{key:'a'.repeat(64)}};
const dialog={ready:false,systemUi:{key:'b'.repeat(64)}};

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'bumble-reboot-')),dir=path.join(root,'receipts');
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32')for(const d of [root,dir])require('./fixtures/web-receipt-directory.cjs')(t,d);
 const store=new BootRecoveryStore(dir),inputs=[],unexpected=[];
 const state={boot:{phase:'ready',bootId},location:bootId,installed:true,current:true,screen:home};
 const forbidden=()=>{unexpected.push('unguarded input');assert.fail('Unexpected setup or device input')};
 t.after(()=>assert.deepEqual(unexpected,[]));
 function check(b,pkg,valid){
  assert.deepEqual(b,binding);assert.equal(pkg,'com.bumble.app');assert.equal(valid(),true);
 }
 const guarded=(kind,key,next)=>async(b,pkg,observed,valid,reserve)=>{
  check(b,pkg,valid);assert.equal(observed,key);
  if(reserve()!==true)return false;
  assert.equal(store.consumed(binding,kind),true);check(b,pkg,valid);
  inputs.push(kind);
  if(state.lost===kind)throw Object.assign(Error('Lost acknowledgement'),{code:'ANDROID_COMMAND_TIMEOUT'});
  state.screen=next;return true;
 };
 const device={serial:binding.serial,openApp:forbidden,openStore:forbidden,select:forbidden,tap:forbidden,tapControl:forbidden,
  async managedBoot(serial,avd){assert.deepEqual({serial,avd},phones.bumble);return state.boot},
  async isAppInstalled(platform){assert.equal(platform,'bumble');return state.installed},
  async managedStartupState(b,pkg,valid){check(b,pkg,valid);state.onRead?.();return state.screen},
  waitForManagedSystemUi:guarded('system-ui',dialog.systemUi.key,home),
  reopenAfterManagedLauncher:guarded('reboot-open',home.launcherHome.key,{ready:true})};
 const location=async serial=>{assert.equal(serial,binding.serial);return state.location};
 const create=()=>{
  const phone=new ManagedPhone('bumble',device,location,store);
  phone.opened={bootId:oldBoot,target:'app'};phone.prepare=forbidden;return phone;
 };
 const phone=create();
 return {phone,device,state,store,inputs,run:(p=phone)=>p.recoverAfterReboot(()=>state.current),create};
}

test('Bumble recovers the new boot from exact Home, optionally after one verified System UI Wait',async t=>{
 for(const screen of [home,dialog]){
  const f=fixture(t);f.state.screen=screen;
  if(screen===home)f.phone.readLocationReceipt=undefined;
  assert.equal(await f.run(),true);
  if(screen===dialog)assert.equal(await f.run(),true);
  assert.equal(await f.run(),false);
  assert.deepEqual(f.inputs,screen===home?['reboot-open']:['system-ui','reboot-open']);
  assert.equal(f.store.consumed({...binding,bootId:oldBoot},'reboot-open'),false);
 }
});

test('reboot recovery leaves other phones, incomplete boots, setup, unknown windows and stale location alone',async t=>{
 for(const change of [
  f=>{f.phone.opened=null},f=>{f.phone.opened.target='store'},f=>{f.phone.opened.bootId=bootId},f=>{f.phone.opened.bootId=''},
  f=>{f.phone.platform='hinge';f.device.serial=phones.hinge.serial},f=>{f.device.serial=phones.hinge.serial},
  f=>{f.state.boot.phase='booting'},f=>{f.state.installed=false},f=>{f.phone.recoveryStore=null},
  f=>{f.state.location=oldBoot},f=>{f.state.location=null},f=>{f.state.current=false},
  f=>{f.state.screen={ready:false,attention:true}},f=>{f.state.screen={ready:false,systemUi:null}},
  f=>{f.state.screen={ready:true}},f=>{f.state.screen={ready:false,bumbleAnr:dialog.systemUi}}
 ]){
  const f=fixture(t);change(f);assert.equal(await f.run(),false,String(change));
  assert.deepEqual(f.inputs,[],String(change));
 }
});

test('losing ownership after observation cannot reserve a Wait or launch',async t=>{
 for(const screen of [dialog,home])for(const change of ['current','serial']){
  const f=fixture(t);f.state.screen=screen;
  f.state.onRead=()=>{if(change==='current')f.state.current=false;else f.device.serial=phones.hinge.serial};
  await f.run().catch(error=>assert.match(error.message,/cancel|changed|selection|ownership/i));
  assert.deepEqual(f.inputs,[]);
  assert.equal(f.store.consumed(binding,screen===home?'reboot-open':'system-ui'),false);
 }
});

test('an uncertain Wait or launch cannot replay after reconstructing the phone on the same boot',async t=>{
 for(const kind of ['system-ui','reboot-open']){
  const f=fixture(t);f.state.screen=kind==='system-ui'?dialog:home;f.state.lost=kind;
  await f.run().catch(error=>assert.equal(error.code,'ANDROID_COMMAND_TIMEOUT'));
  assert.deepEqual(f.inputs,[kind]);
  await f.run(f.create());assert.deepEqual(f.inputs,[kind]);
 }
});

test('receipt refusal or write failure prevents both native inputs',async t=>{
 for(const screen of [dialog,home])for(const fail of [false,true]){
  const f=fixture(t);f.state.screen=screen;
  f.store.reserve=()=>{if(fail)throw Error('storage unavailable');return false};
  await f.run().catch(error=>assert.match(error.message,/storage unavailable/));
  assert.deepEqual(f.inputs,[]);
 }
});

test('a late System UI dialog gets one Wait after launch, never another launch',async t=>{
 const f=fixture(t);assert.equal(await f.run(),true);
 f.state.screen=dialog;assert.equal(await f.run(),true);
 assert.equal(await f.run(),false);
 f.state.screen=dialog;assert.equal(await f.run(),false);
 assert.deepEqual(f.inputs,['reboot-open','system-ui']);
});

test('an uncertain reboot launch excludes normal and Pixel Launcher opens after reconstruction',async t=>{
 const f=fixture(t);f.state.lost='reboot-open';
 assert.equal(await f.run(),true);
 for(const launcher of [false,true]){
  if(launcher)f.store.reserve(binding,'pixel-launcher');
  const restored=new ManagedPhone('bumble',f.device,undefined,f.store);
  assert.equal((await restored.prepare(()=>true)).ready,false);
  assert.deepEqual(f.inputs,['reboot-open']);
 }
 assert.throws(()=>f.store.reserve({...phones.hinge,bootId},'reboot-open'),/scope/);
});

test('a Pixel Launcher open already spent on this boot also excludes a reboot launch',async t=>{
 const f=fixture(t);f.store.reserve(binding,'pixel-launcher');f.store.reserve(binding,'pixel-launcher-open');
 assert.equal(await f.run(),false);assert.deepEqual(f.inputs,[]);
});
