const test = require('node:test');
const assert = require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const emulateWebDirectoryDescriptor=require('./fixtures/web-receipt-directory.cjs');
const { ManagedPhone, phones, usesManagedPhone, knownSystemUiWait, knownHingeAnrWait, BootRecoveryStore } = require('../desktop/managed-phone.cjs');
const systemUiXml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/managed-system-ui-anr.xml'),'utf8');
const hingeAnrXml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/managed-hinge-anr.xml'),'utf8');
const bootId='11111111-1111-4111-8111-111111111111';

function fixture(platform) {
  const calls = [];
  const device = {
    boot: {phase:'waiting'}, installed:false, serial:null,
    async managedBoot(serial, avd) {
      assert.deepEqual({serial, avd}, phones[platform]);
      return this.boot;
    },
    async select(serial) { this.serial = serial; calls.push('select'); },
    async isAppInstalled() { return this.installed; },
    async managedStartupState() { return {ready:true,systemUi:null}; },
    async openStore(app) { calls.push('store ' + app); },
    async openApp(app) { calls.push('open ' + app); }
  };
  return {phone:new ManagedPhone(platform,device), device, calls};
}

test('each managed phone waits for its assigned device and opens the store once until installation', async () => {
  assert.notEqual(phones.hinge.serial, phones.bumble.serial);
  for (const platform of Object.keys(phones)) {
    const {phone,device,calls} = fixture(platform);
    const prepare = () => phone.prepare(() => true);
    assert.equal((await prepare()).ready, false);
    assert.deepEqual(calls, []);
    device.boot = {phase:'ready',bootId:'boot-1'};
    assert.equal((await prepare()).needsInstall, true);
    await prepare();
    assert.deepEqual(calls, ['select', 'store ' + platform]);
    device.installed = true;
    assert.equal((await prepare()).needsInstall, false);
    await prepare();
    assert.deepEqual(calls, ['select', 'store ' + platform, 'open ' + platform]);
    device.boot.bootId = 'boot-2';
    await prepare();
    assert.equal(calls.filter(c => c === 'open ' + platform).length, 2);
  }
});

test('only the complete native System UI startup dialog supplies its Wait target',()=>{
 const dialog=knownSystemUiWait(systemUiXml);
 assert.ok(dialog,'the native single-quoted XML declaration must be accepted');
 assert.match(dialog.key,/^[a-f0-9]{64}$/);
 assert.deepEqual(dialog.wait,{x:50,y:692,width:620,height:96});
 assert.deepEqual(knownSystemUiWait(systemUiXml.replace(/<\?xml[^?]+\?>/,'')),dialog);
 assert.deepEqual(knownSystemUiWait(systemUiXml.replace(/<\?xml[^?]+\?>/,'<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>')),dialog);
 const nodeChange=(id,change)=>systemUiXml.replace(/<node\b[^>]*>/g,tag=>tag.includes('resource-id="android:id/'+id+'"')?change(tag):tag);
 const variants=[
  systemUiXml.replace("System UI isn't responding","Bumble isn't responding"),
  systemUiXml.replace('text="Wait"','text="Close app"'),
  systemUiXml.replace('text="Close app"','text="Restart"'),
  systemUiXml.replace('android:id/aerr_wait','android:id/button1'),
  systemUiXml.replace('package="android"','package="com.bumble.app"'),
  systemUiXml.replace('rotation="0"','rotation="1"'),
  systemUiXml.replace('</hierarchy>','<node package="android" /></hierarchy>'),
  systemUiXml.replace('</hierarchy>',''),
  systemUiXml.replace("version='1.0'",'version=\'1.0"'),
  systemUiXml.replace('class="android.widget.LinearLayout"','class="android.widget.EditText"'),
  nodeChange('aerr_wait',tag=>tag.replace('enabled="true"','enabled="false"')),
  nodeChange('aerr_wait',tag=>tag.replace('clickable="true"','clickable="false"')),
  nodeChange('aerr_wait',tag=>tag.replace('bounds="[50,692][670,788]"','bounds="[50,596][670,692]"')),
  nodeChange('aerr_close',tag=>tag.replace('hint=""','hint="" visible-to-user="false"')),
  nodeChange('parentPanel',tag=>tag.replace('clickable="false"','clickable="true"')),
  nodeChange('parentPanel',tag=>tag.replace('hint=""','hint="Message"')),
  nodeChange('parentPanel',tag=>tag.replace('hint=""','hint="" editable="true"')),
 ];
 for(const xml of variants){assert.notEqual(xml,systemUiXml);assert.equal(knownSystemUiWait(xml),null);}
});

test('only the captured Hinge app ANR supplies its distinct Wait marker',()=>{
 const dialog=knownHingeAnrWait(hingeAnrXml);
 assert.ok(dialog);assert.match(dialog.key,/^[a-f0-9]{64}$/);
 assert.deepEqual(dialog.wait,{x:50,y:692,width:620,height:96});
 assert.notEqual(dialog.key,knownSystemUiWait(systemUiXml).key);
 assert.equal(knownSystemUiWait(hingeAnrXml),null);assert.equal(knownHingeAnrWait(systemUiXml),null);
 const change=(id,edit)=>hingeAnrXml.replace(/<node\b[^>]*>/g,tag=>tag.includes('resource-id="android:id/'+id+'"')?edit(tag):tag);
 for(const bad of [
  hingeAnrXml.replace("Hinge isn't responding","Bumble isn't responding"),
  hingeAnrXml.replace("Hinge isn't responding",'Sign in to Hinge'),
  hingeAnrXml.replace('text="Wait"','text="Sign in"'),
  hingeAnrXml.replace('android:id/aerr_wait','android:id/button1'),
  hingeAnrXml.replace('package="android"','package="co.hinge.app"'),
  hingeAnrXml.replace('</hierarchy>','<node package="android" /></hierarchy>'),
  change('aerr_wait',tag=>tag.replace('[50,692][670,788]','[50,596][670,692]')),
  change('aerr_wait',tag=>tag.replace('enabled="true"','enabled="false"')),
  change('aerr_close',tag=>tag.replace('text="Close app"','text="Reset app"')),
  change('parentPanel',tag=>tag.replace('hint=""','hint="Message"')),
  change('parentPanel',tag=>tag.replace('class="android.widget.LinearLayout"','class="android.widget.EditText"')),
 ]){assert.notEqual(bad,hingeAnrXml);assert.equal(knownHingeAnrWait(bad),null);}
});

function recoveryFixture(t,platform='bumble',emulateDirectory=false){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-boot-recovery-')),dir=path.join(root,'receipts');
 fs.mkdirSync(dir);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32'||emulateDirectory)for(const directory of [dir,root])emulateWebDirectoryDescriptor(t,directory);
 const f=fixture(platform);f.device.boot={phase:'ready',bootId};f.device.installed=true;
 f.phone=new ManagedPhone(platform,f.device,undefined,new BootRecoveryStore(dir));
 const binding={...phones[platform],bootId};let state='dialog',kind='system-ui',nextKind=null,inputs=0,reads=0,uncertain=false,clear=true;
 const inputKinds=[],marker=scope=>scope==='system-ui'?knownSystemUiWait(systemUiXml):{key:'a'.repeat(64),wait:{x:50,y:692,width:620,height:96}};
 f.device.managedStartupState=async(observed,pkg,valid)=>{
  assert.equal(valid(),true);assert.deepEqual(observed,{...binding,bootId:f.device.boot.bootId});assert.equal(pkg,platform==='hinge'?'co.hinge.app':'com.bumble.app');reads++;
  return state==='dialog'?{ready:false,systemUi:kind==='system-ui'?marker(kind):null,...(kind==='hinge-app'?{hingeAnr:marker(kind)}:{})}:{ready:state==='ready',systemUi:null};
 };
 const wait=scope=>async(observed,pkg,key,valid,reserve)=>{
  assert.equal(valid(),true);assert.equal(key,marker(scope).key);assert.equal(scope,kind);
  if(!reserve())return false;
  assert.ok(fs.readdirSync(dir).some(name=>name.endsWith('.json')));inputs++;inputKinds.push(scope);
  if(clear){if(nextKind){kind=nextKind;nextKind=null;}else state='ready';}
  if(uncertain)throw Object.assign(Error('lost acknowledgement'),{code:'ANDROID_COMMAND_FAILED'});
  return true;
 };
 f.device.waitForManagedSystemUi=wait('system-ui');f.device.waitForManagedHingeAnr=wait('hinge-app');
 return {...f,dir,inputs:()=>inputs,reads:()=>reads,setState:value=>state=value,
  setClear:value=>clear=value,setUncertain:value=>uncertain=value,setKind:value=>kind=value,setNextKind:value=>nextKind=value,inputKinds};
}

test('managed Hinge startup recovers its exact app ANR once and observes readiness after lost acknowledgement',async t=>{
 for(const uncertain of [false,true]){
  const f=recoveryFixture(t,'hinge');f.setKind('hinge-app');f.setUncertain(uncertain);
  assert.equal((await f.phone.prepare(()=>true)).ready,true);assert.equal(f.inputs(),1);assert.ok(f.reads()>=2);
  assert.deepEqual(f.calls,['select','open hinge']);
  const file=path.join(f.dir,'hinge-app-'+bootId+'.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{version:1,kind:'hinge-app',package:'co.hinge.app',...phones.hinge,bootId});
  f.setState('dialog');f.setClear(false);f.phone=new ManagedPhone('hinge',f.device,undefined,new BootRecoveryStore(f.dir));
  const blocked=await f.phone.prepare(()=>true);assert.equal(blocked.ready,false);assert.equal(f.inputs(),1);assert.match(blocked.detail,/Hinge/);
 }
});

test('an uncleared Hinge ANR consumes its lost-acknowledgement attempt across restart until a new boot',async t=>{
 // Exercise the Windows directory descriptor fixture on every host.
 const f=recoveryFixture(t,'hinge',true);f.setKind('hinge-app');f.setClear(false);f.setUncertain(true);
 assert.equal((await f.phone.prepare(()=>true)).ready,false);assert.equal(f.inputs(),1);
 f.phone=new ManagedPhone('hinge',f.device,undefined,new BootRecoveryStore(f.dir));
 assert.equal((await f.phone.prepare(()=>true)).ready,false);assert.equal(f.inputs(),1);
 f.setUncertain(false);f.setClear(true);f.device.boot.bootId='22222222-2222-4222-8222-222222222222';
 assert.equal((await f.phone.prepare(()=>true)).ready,true);assert.equal(f.inputs(),2);
 assert.deepEqual(fs.readdirSync(f.dir).filter(name=>name!=='.fixture-directory-handle').sort(),
  [bootId,f.device.boot.bootId].map(id=>'hinge-app-'+id+'.json').sort());
});

test('Hinge ANR metadata cannot trigger recovery for Bumble or Play installation, and storage failure sends no Wait',async t=>{
 for(const [platform,installed]of [['bumble',true],['hinge',false]]){
  const f=recoveryFixture(t,platform);f.device.installed=installed;
  f.device.managedStartupState=async()=>({ready:false,systemUi:null,hingeAnr:{key:'a'.repeat(64),wait:{x:50,y:692,width:620,height:96}}});
  assert.equal((await f.phone.prepare(()=>true)).ready,false);assert.equal(f.inputs(),0);
  assert.deepEqual(fs.readdirSync(f.dir),[]);
 }
 const f=recoveryFixture(t,'hinge');f.setKind('hinge-app');
 f.phone.recoveryStore={reserve(){throw Error('receipt storage unavailable')}};
 await assert.rejects(f.phone.prepare(()=>true),/storage unavailable/);assert.equal(f.inputs(),0);
});

test('System UI and Hinge app ANRs reserve separate attempts on the same managed boot',async t=>{
 for(const [first,second]of [['system-ui','hinge-app'],['hinge-app','system-ui']]){
  const f=recoveryFixture(t,'hinge',true);f.setKind(first);f.setNextKind(second);
  assert.equal((await f.phone.prepare(()=>true)).ready,false);
  assert.equal((await f.phone.prepare(()=>true)).ready,true);
  assert.deepEqual(f.inputKinds,[first,second]);
  assert.deepEqual(fs.readdirSync(f.dir).filter(name=>name!=='.fixture-directory-handle').sort(),
   ['hinge-'+bootId+'.json','hinge-app-'+bootId+'.json'].sort());
  for(const kind of [first,second]){f.setKind(kind);f.setState('dialog');f.setClear(false);assert.equal((await f.phone.prepare(()=>true)).ready,false);}
  assert.equal(f.inputs(),2);
 }
});

test('the Hinge recovery receipt is scope-bound, durable across instances, and independent of legacy System UI receipts',t=>{
 const f=recoveryFixture(t,'hinge'),a=new BootRecoveryStore(f.dir),b=new BootRecoveryStore(f.dir),binding={...phones.hinge,bootId};
 assert.equal(a.reserve(binding),true);const legacy=fs.readFileSync(path.join(f.dir,'hinge-'+bootId+'.json'),'utf8');
 assert.equal(a.reserve(binding,'hinge-app'),true);assert.equal(b.reserve(binding,'hinge-app'),false);
 assert.equal(fs.readFileSync(path.join(f.dir,'hinge-'+bootId+'.json'),'utf8'),legacy);
 assert.throws(()=>a.reserve({...phones.bumble,bootId},'hinge-app'),/Hinge|scope|managed/i);
 for(const invalid of ['unknown','co.hinge.app','../hinge-app'])assert.throws(()=>a.reserve(binding,invalid),/scope|recovery/i);
 const next={...binding,bootId:'22222222-2222-4222-8222-222222222222'};
 fs.writeFileSync(path.join(f.dir,'hinge-app-'+next.bootId+'.json'),'');
 assert.equal(a.reserve(next,'hinge-app'),false,'an incomplete reservation must stay consumed');
 assert.equal(a.reserve(next),true,'an app reservation must not suppress the separate System UI attempt');
});

test('managed startup opens the app first and reports ready only after the reserved Wait clears its blocker',async t=>{
 const f=recoveryFixture(t);
 const result=await f.phone.prepare(()=>true);
 assert.equal(result.ready,true);assert.equal(f.inputs(),1);assert.ok(f.reads()>=2);
 assert.deepEqual(f.calls,['select','open bumble']);
 await f.phone.prepare(()=>true);assert.equal(f.inputs(),1);
});

test('opening the app can clear the startup dialog without sending Wait',async t=>{
 const f=recoveryFixture(t);f.device.openApp=async()=>{f.calls.push('open bumble');f.setState('ready')};
 assert.equal((await f.phone.prepare(()=>true)).ready,true);assert.equal(f.inputs(),0);assert.deepEqual(fs.readdirSync(f.dir),[]);
});

test('an uncertain or unchanged System UI Wait is never replayed on the same boot after process restart',async t=>{
 for(const uncertain of [false,true]){
  const f=recoveryFixture(t);f.setClear(false);f.setUncertain(uncertain);
  assert.equal((await f.phone.prepare(()=>true)).ready,false);assert.equal(f.inputs(),1);
  f.phone=new ManagedPhone('bumble',f.device,undefined,new BootRecoveryStore(f.dir));
  assert.equal((await f.phone.prepare(()=>true)).ready,false);assert.equal(f.inputs(),1);
  f.setUncertain(false);f.setClear(true);f.device.boot.bootId='22222222-2222-4222-8222-222222222222';
  assert.equal((await f.phone.prepare(()=>true)).ready,true);assert.equal(f.inputs(),2);
 }
});

test('uncertain Wait may finish preparation only after a fresh observation proves the dialog cleared',async t=>{
 const f=recoveryFixture(t);f.setUncertain(true);
 assert.equal((await f.phone.prepare(()=>true)).ready,true);assert.equal(f.inputs(),1);assert.ok(f.reads()>=2);
});

test('unknown startup dialogs and reservation failures never send native input or claim readiness',async t=>{
 const f=recoveryFixture(t);f.setState('unknown');
 assert.equal((await f.phone.prepare(()=>true)).ready,false);assert.equal(f.inputs(),0);
 f.setState('dialog');f.phone.recoveryStore={reserve(){throw Error('receipt storage unavailable')}};
 await assert.rejects(f.phone.prepare(()=>true),/storage unavailable/);assert.equal(f.inputs(),0);
});

test('a stable sign-in handoff keeps the phone available for manual setup without app readiness or recovery input',async t=>{
 const f=recoveryFixture(t);
 f.device.managedStartupState=async()=>({ready:false,systemUi:null,attention:true});
 const result=await f.phone.prepare(()=>true);
 assert.equal(result.ready,false);assert.equal(result.previewReady,true);assert.equal(result.phase,'attention');
 assert.equal(result.detail,'Check the phone to continue.');assert.equal(f.inputs(),0);
 assert.deepEqual(fs.readdirSync(f.dir),[]);
});

test('boot recovery receipts reserve one attempt across instances and reject nonmanaged bindings',t=>{
 const f=recoveryFixture(t),a=new BootRecoveryStore(f.dir),b=new BootRecoveryStore(f.dir),binding={...phones.bumble,bootId};
 assert.equal(a.reserve(binding),true);assert.equal(b.reserve(binding),false);
 for(const invalid of [{...binding,serial:'emulator-5590'},{...binding,avd:phones.hinge.avd},{...binding,bootId:'../other'}])
  assert.throws(()=>a.reserve(invalid),/managed|boot|binding/i);
 const receipts=fs.readdirSync(f.dir).filter(name=>name.endsWith('.json'));
 assert.equal(receipts.length,1);
 const file=path.join(f.dir,receipts[0]);if(process.platform!=='win32')assert.equal(fs.statSync(file).mode&0o777,0o600);
 assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{version:1,...binding});
});

test('changing the device while Android starts cancels the pending launch', async () => {
  const {phone,device,calls} = fixture('hinge');
  let current = true;
  device.managedBoot = async () => { current = false; return {phase:'ready',bootId:'1'}; };
  await assert.rejects(phone.prepare(() => current), /selection changed/);
  assert.deepEqual(calls, []);
});

test('reconnecting to the same boot leaves an in-progress sign-in on screen', async () => {
  const {phone,device,calls} = fixture('hinge');
  const prepare = () => phone.prepare(() => true);
  device.boot = {phase:'ready',bootId:'same-boot'};
  await prepare();
  device.boot = {phase:'waiting'};
  assert.equal((await prepare()).ready, false);
  device.boot = {phase:'ready',bootId:'same-boot'};
  assert.equal((await prepare()).ready, true);
  assert.deepEqual(calls, ['select','store hinge']);
});

test('defaults use distinct managed phones and preserve legacy device overrides', () => {
  assert.equal(usesManagedPhone('hinge', undefined, false), false);
  assert.equal(usesManagedPhone('hinge', undefined, true), true);
  assert.equal(usesManagedPhone('hinge', {preferredSerial:'usb-device'}, true), false);
  assert.equal(usesManagedPhone('hinge', {preferredSerial:phones.hinge.serial}, true), true);
  assert.equal(usesManagedPhone('hinge', {deviceChoice:'managed'}, true), true);
  assert.equal(usesManagedPhone('hinge', {deviceChoice:'custom'}, true), false);
});
