'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Android=require('../desktop/android.cjs');
const {ManagedPhone,BootRecoveryStore,phones,knownBumbleAnrWait,knownHingeAnrWait,knownSystemUiWait,knownPixelLauncherWait}=require('../desktop/managed-phone.cjs');
const emulateDirectory=require('./fixtures/web-receipt-directory.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/managed-bumble-anr.xml'),'utf8');
const bootId='12345678-1234-4234-9234-123456789abc',nextBoot='22222222-2222-4222-8222-222222222222';
const pkg='com.bumble.app',main=pkg+'/.ui.main.AppMainActivity';
// Public focused-window metadata only; no unrelated window or activity history.
function windowText(mode='dialog'){
 const component=mode==='home'?'com.google.android.apps.nexuslauncher/.NexusLauncherActivity':mode==='foreign'?'other.app/.Login':main;
 const title=mode==='dialog'?'Application Not Responding: '+pkg:component;
 return ['mCurrentFocus=Window{abc123 u0 '+title+'}',
  'mFocusedApp=ActivityRecord{def456 u0 '+component+' t1}',
  'Window #1 Window{abc123 u0 '+title+'}:',' mDisplayId=0',
  ' mOwnerUid='+(mode==='dialog'?'1000':'10123')+' package='+(mode==='dialog'?'android':component.split('/')[0]),
  ' mAttrs={(0,0)(wrapxwrap) ty='+(mode==='dialog'?'SYSTEM_ALERT':'BASE_APPLICATION'),
  ' pfl='+(mode==='dialog'?'SYSTEM_ERROR':'NONE')+'}',
  ' mHasSurface=true isReadyForDisplay()=true',' Surface: shown=true isOnScreen=true',' isVisible=true'].join('\n');
}
function fixture(t,{hook=()=>{},emulate=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-bumble-anr-')),dir=path.join(root,'receipts');
 fs.mkdirSync(path.join(root,'platform-tools'));fs.writeFileSync(path.join(root,'platform-tools','adb'),'');fs.mkdirSync(dir);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32'||emulate)for(const directory of [root,dir])emulateDirectory(t,directory);
 const binding={...phones.bumble,bootId},state={xml,bootId,avd:binding.avd,mode:'dialog',window:null,
  valid:true,installed:true,afterWait:'ready',lost:false,initialOpens:0,width:720};
 const calls=[],inputs=[],unexpected=[];
 const file=id=>path.join(dir,'bumble-app-'+id+'.json');
 t.after(()=>assert.deepEqual(unexpected,[]));
 const android=new Android({sdkRoot:root,platform:'linux',execFile(_file,args,_options,cb){
  const command=args[0]==='-s'?args.slice(2):args;calls.push(command);hook(command,state,android);
  let output='',error=null;
  if(command.join(' ')==='devices -l')output='List of devices attached\n'+binding.serial+'\tdevice\n';
  else if(args[1]!==binding.serial)assert.fail('Wrong managed device');
  else if(command.join(' ')==='shell getprop sys.boot_completed')output='1';
  else if(command.join(' ')==='emu avd name')output=state.avd+'\nOK';
  else if(command.at(-1)==='/proc/sys/kernel/random/boot_id')output=state.bootId;
  else if(command.join(' ')==='shell dumpsys window')output=state.window||windowText(state.mode);
  else if(command.join(' ')==='shell dumpsys input')output='Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, '+state.width+', 1280], isActive=[1]';
  else if(command.slice(0,3).join(' ')==='shell uiautomator dump')output='UI hierarchy dumped';
  else if(command.slice(0,2).join(' ')==='shell cat'&&command.at(-1).endsWith('.xml'))output=state.xml;
  else if(command.slice(0,3).join(' ')==='shell rm -f')output='';
  else if(command.slice(0,3).join(' ')==='shell input tap'){
   assert.deepEqual(command,['shell','input','tap','360','740'],'Only the captured Wait coordinate is permitted');
   assert.deepEqual(JSON.parse(fs.readFileSync(file(state.bootId),'utf8')),
    {version:1,kind:'bumble-app',package:pkg,...phones.bumble,bootId:state.bootId});
   inputs.push('wait');state.mode=state.afterWait;
   if(state.lost)error=Object.assign(Error('synthetic lost ACK'),{code:'ETIMEDOUT'});
  }else{unexpected.push(command);assert.fail('Unexpected native operation');}
  cb(error,output);
 }});
 android.serial=binding.serial;android.isAppInstalled=async()=>state.installed;
 android.openApp=async()=>{state.initialOpens++};android.openStore=async()=>{state.initialOpens++};
 const store=new BootRecoveryStore(dir),makePhone=()=>new ManagedPhone('bumble',android,async()=>state.bootId,store);
 let phone=makePhone();
 return {android,binding,state,calls,inputs,store,dir,file,root,
  read:()=>android.managedStartupState(binding,pkg,()=>state.valid),
  prepare:()=>phone.prepare(()=>state.valid),restart:()=>{phone=makePhone()}};
}

test('captured Bumble app ANR exposes only its exact native Wait marker',()=>{
 assert.equal(typeof knownBumbleAnrWait,'function');
 const marker=knownBumbleAnrWait(xml);assert.match(marker.key,/^[a-f0-9]{64}$/);
 assert.deepEqual(marker.wait,{x:50,y:692,width:620,height:96});assert.deepEqual(Object.keys(marker).sort(),['key','wait']);
 for(const read of [knownHingeAnrWait,knownSystemUiWait,knownPixelLauncherWait])assert.equal(read(xml),null);
 const change=(id,attrs)=>xml.replace(/<node\b[^>]*>/g,tag=>tag.includes('resource-id="android:id/'+id+'"')?attrs(tag):tag);
 const variants=[
  xml.replace("Bumble isn't responding","Hinge isn't responding"),xml.replace("Bumble isn't responding",'Sign in to Bumble'),
  xml.replace('text="Wait"','text="Close app"'),xml.replace('android:id/aerr_wait','android:id/button1'),
  xml.replace('text="Close app"','text="Reset app"'),xml.replace('package="android"','package="com.bumble.app"'),
  xml.replace('</hierarchy>','<node package="android" /></hierarchy>'),
  change('alertTitle',tag=>tag.replace('[98,512][622,566]','[98,512][622,561]')),
  change('aerr_wait',tag=>tag.replace('[50,692][670,788]','[50,596][670,692]')),
  ...['enabled="false"','clickable="false"','focusable="false"','scrollable="true"','selected="true"','editable="true"','context-clickable="true"'].map(attr=>
   change('aerr_wait',tag=>{const key=attr.split('=')[0],pattern=new RegExp(key+'="[^"]*"');return pattern.test(tag)?tag.replace(pattern,attr):tag.replace(/(\/?>)$/,' '+attr+'$1')})),
  change('parentPanel',tag=>tag.replace('hint=""','hint="Message"')),
 ];
 for(const candidate of variants){assert.notEqual(candidate,xml);assert.equal(knownBumbleAnrWait(candidate),null);}
});

test('real managed startup recognizes only Bumble native ANR on its exact app, device and boot',async t=>{
 const edits=[
  [main,'com.bumble.app/com.bumble.app.ui.main.AppMainActivity',true],
  [main,'com.bumble.app/.OtherActivity'],['Application Not Responding: '+pkg,'Application Error: '+pkg],
  ['Application Not Responding: '+pkg,'Application Not Responding: co.hinge.app'],
  ['mOwnerUid=1000','mOwnerUid=10123'],['package=android','package=com.bumble.app'],
  ['ty=SYSTEM_ALERT','ty=APPLICATION_ATTACHED_DIALOG'],['SYSTEM_ERROR','OTHER_FLAG'],
  ['mDisplayId=0','mDisplayId=1'],['mHasSurface=true','mHasSurface=false'],
  ['isReadyForDisplay()=true','isReadyForDisplay()=false'],['shown=true','shown=false'],['isOnScreen=true','isOnScreen=false'],['isVisible=true','isVisible=false'],
 ];
 for(const edit of [null,...edits]){
  const f=fixture(t);if(edit)f.state.window=windowText().replaceAll(edit[0],edit[1]);
  const state=await f.read();assert.equal(Boolean(state.bumbleAnr),!edit||edit[2]===true);
  assert.equal(state.ready,false);assert.equal(state.systemUi,null);assert.deepEqual(f.inputs,[]);
 }
 for(const mode of ['wrong-title','outside','duplicate-focus','boot','selection','epoch','cancel','changed-window']){
  const f=fixture(t,{hook(command,state,android){if(command.includes('uiautomator')){
   if(mode==='boot')state.bootId=nextBoot;if(mode==='selection')android.serial='other';
   if(mode==='epoch')android.cancelInput();if(mode==='cancel')state.valid=false;
   if(mode==='changed-window')state.window=windowText().replaceAll('abc123','def456');
  }}});
  if(mode==='wrong-title')f.state.xml=xml.replace("Bumble isn't responding","Hinge isn't responding");
  if(mode==='outside')f.state.width=600;
  if(mode==='duplicate-focus')f.state.window=windowText()+'\nmCurrentFocus=Window{def456 u0 Other}';
  const state=await f.read().catch(()=>null);assert.equal(Boolean(state?.bumbleAnr),false,mode);assert.equal(Boolean(state?.ready),false,mode);assert.deepEqual(f.inputs,[]);
 }
});

test('Bumble Wait reserves only after final guarded observation and requires synchronous true',async t=>{
 for(const mode of ['wait','different-key','changed-marker','false','async','storage','cancel','binding','consent','final-window']){
  let windows=0;
  const f=fixture(t,{hook(command,state){if(command.at(-1)==='window'&&++windows===2&&mode==='final-window')state.mode='ready'}});
  if(mode==='changed-marker')f.state.xml=xml.replace('drawing-order="1"','drawing-order="2"');
  const marker=knownBumbleAnrWait(xml);let reservations=0;
  const operation=f.android.waitForManagedBumbleAnr(f.binding,pkg,mode==='different-key'?'f'.repeat(64):marker.key,()=>f.state.valid,()=>{
   reservations++;assert.equal(f.calls.at(-1).at(-1),'window');
   if(mode==='false')return false;if(mode==='async')return Promise.resolve(true);if(mode==='storage')throw Error('storage failed');
   const reserved=f.store.reserve(f.binding,'bumble-app');
   if(mode==='cancel')f.android.cancelInput();if(mode==='binding')f.binding.bootId=nextBoot;if(mode==='consent')f.state.valid=false;
   return reserved;
  });
  if(['storage','cancel','binding','consent'].includes(mode))await assert.rejects(operation);
  else assert.equal(await operation,mode==='wait',mode);
  assert.equal(f.inputs.length,mode==='wait'?1:0,mode);
  if(['different-key','changed-marker','final-window'].includes(mode))assert.equal(reservations,0,mode);
 }
});

test('Bumble app Wait reaches readiness and consumes a lost acknowledgement across reconstruction',async t=>{
 for(const lost of [false,true])for(const next of ['ready','dialog','home','foreign']){
  const f=fixture(t,{emulate:true});f.state.lost=lost;f.state.afterWait=next;
  assert.equal((await f.prepare()).ready,next==='ready');assert.deepEqual(f.inputs,['wait']);
  assert.equal(f.state.initialOpens,1,'Only the existing initial app open occurs, never a recovery relaunch');
  const receipt=fs.readFileSync(f.file(bootId),'utf8');
  if(process.platform!=='win32')assert.equal(fs.statSync(f.file(bootId)).mode&0o777,0o600);
  f.state.mode='dialog';f.state.afterWait='dialog';f.restart();
  assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,['wait']);
  assert.equal(f.state.initialOpens,2,'Reconstruction retains the existing initial-open behavior');
  assert.equal(fs.readFileSync(f.file(bootId),'utf8'),receipt);
  f.state.bootId=nextBoot;f.state.afterWait='ready';f.state.lost=false;
  assert.equal((await f.prepare()).ready,true);assert.deepEqual(f.inputs,['wait','wait']);
  assert.ok(fs.existsSync(f.file(nextBoot)));
 }
});

test('Bumble recovery never crosses app or phone scope and cannot operate during Play installation',async t=>{
 const f=fixture(t),marker=knownBumbleAnrWait(xml);
 for(const binding of [{...phones.hinge,bootId},{...f.binding,serial:'external'},{...f.binding,avd:'other'}]){
  await assert.rejects(f.android.waitForManagedBumbleAnr(binding,pkg,marker.key,()=>true,()=>assert.fail('No reservation')));
  assert.throws(()=>f.store.reserve(binding,'bumble-app'));
 }
 for(const target of ['co.hinge.app','com.android.vending'])await assert.rejects(
  f.android.waitForManagedBumbleAnr(f.binding,target,marker.key,()=>true,()=>assert.fail('No reservation')));
 f.state.installed=false;assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,[]);
 assert.equal(fs.readdirSync(f.dir).filter(name=>name.endsWith('.json')).length,0);
});

test('Bumble app receipts are separate from legacy System UI and launcher receipts and remain consumed when incomplete',async t=>{
 const f=fixture(t);f.store.reserve(f.binding);f.store.reserve(f.binding,'pixel-launcher');f.store.reserve(f.binding,'pixel-launcher-open');
 const old=Object.fromEntries(fs.readdirSync(f.dir).map(file=>[file,fs.readFileSync(path.join(f.dir,file),'utf8')]));
 assert.equal((await f.prepare()).ready,true);assert.deepEqual(f.inputs,['wait']);
 for(const [file,bytes]of Object.entries(old))assert.equal(fs.readFileSync(path.join(f.dir,file),'utf8'),bytes);
 assert.equal(new BootRecoveryStore(f.dir).reserve(f.binding,'bumble-app'),false);
 assert.throws(()=>f.store.reserve(f.binding,'hinge-app'));
 const next={...f.binding,bootId:nextBoot};fs.writeFileSync(f.file(nextBoot),'');
 assert.equal(f.store.reserve(next,'bumble-app'),false);
 assert.throws(()=>f.store.consumed(next,'bumble-app'),/could not be verified/);
 f.state.bootId=nextBoot;f.state.mode='dialog';assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,['wait']);
});

test('Bumble startup storage failures prevent Wait, while concurrent stores allow only one durable input',async t=>{
 const f=fixture(t),reserve=f.store.reserve.bind(f.store);
 f.store.reserve=()=>{throw Error('synthetic storage failure')};await assert.rejects(f.prepare(),/storage failure/);assert.deepEqual(f.inputs,[]);
 f.store.reserve=reserve;const marker=knownBumbleAnrWait(xml),other=new BootRecoveryStore(f.dir);f.state.afterWait='dialog';
 const results=await Promise.all([()=>f.store.reserve(f.binding,'bumble-app'),()=>other.reserve(f.binding,'bumble-app')]
  .map(reserve=>f.android.waitForManagedBumbleAnr(f.binding,pkg,marker.key,()=>true,reserve)));
 assert.deepEqual(results.sort(),[false,true]);assert.deepEqual(f.inputs,['wait']);
});
