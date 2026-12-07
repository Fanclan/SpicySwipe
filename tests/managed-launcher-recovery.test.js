'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Android=require('../desktop/android.cjs');
const {ManagedPhone,BootRecoveryStore,phones,knownPixelLauncherWait,knownSystemUiWait,knownHingeAnrWait}=require('../desktop/managed-phone.cjs');
const emulateDirectory=require('./fixtures/web-receipt-directory.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/managed-pixel-launcher-anr.xml'),'utf8');
const bootId='12345678-1234-4234-9234-123456789abc';
const launcher='com.google.android.apps.nexuslauncher';
const home=launcher+'/.NexusLauncherActivity';
const targets={hinge:'co.hinge.app/.ui.AppActivity',bumble:'com.bumble.app/.ui.main.AppMainActivity'};
// Minimal public window metadata; no activity history or unrelated windows.
function windowText(mode='dialog',platform='bumble'){
 const pkg=mode==='ready'?targets[platform].split('/')[0]:mode==='foreign'?'other.app':launcher;
 const component=mode==='ready'?targets[platform]:mode==='foreign'?'other.app/.Login':home;
 const title=mode==='dialog'?'Application Not Responding: '+launcher:component;
 return ['mCurrentFocus=Window{abc123 u0 '+title+'}',
  'mFocusedApp=ActivityRecord{def456 u0 '+component+' t1}',
  'Window #1 Window{abc123 u0 '+title+'}:',' mDisplayId=0',
  ' mOwnerUid='+(mode==='dialog'?'1000':'10123')+' package='+(mode==='dialog'?'android':pkg),
  ' mAttrs={(0,0)(fillxwrap) ty='+(mode==='dialog'?'SYSTEM_ALERT':'BASE_APPLICATION'),
  ' pfl='+(mode==='dialog'?'SYSTEM_ERROR':'NONE')+'}',
  ' mHasSurface=true isReadyForDisplay()=true',' Surface: shown=true isOnScreen=true',' isVisible=true'].join('\n');
}
function fixture(t,{platform='bumble',hook=()=>{},emulate=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-launcher-')),dir=path.join(root,'receipts');
 fs.mkdirSync(path.join(root,'platform-tools'));fs.writeFileSync(path.join(root,'platform-tools','adb'),'');fs.mkdirSync(dir);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 if(process.platform==='win32'||emulate)for(const directory of [root,dir])emulateDirectory(t,directory);
 const binding={...phones[platform],bootId},pkg=targets[platform].split('/')[0];
 const state={mode:'dialog',xml,bootId,avd:binding.avd,valid:true,installed:true,afterWait:'home',afterLaunch:'ready',
  lostWait:false,lostLaunch:false,window:null,homeResolve:home,targetResolve:targets[platform],initialOpens:0};
 const calls=[],inputs=[],unexpected=[];let reserved=[];
 t.after(()=>assert.deepEqual(unexpected,[]));
 const android=new Android({sdkRoot:root,platform:'linux',execFile(file,args,options,cb){
  const command=args[0]==='-s'?args.slice(2):args;calls.push(command);hook(command,state,android);
  let output='',error=null;
  if(command.join(' ')==='devices -l')output='List of devices attached\n'+binding.serial+'\tdevice\n';
  else if(args[1]!==binding.serial)assert.fail('Wrong managed device');
  else if(command.join(' ')==='shell getprop sys.boot_completed')output='1';
  else if(command.join(' ')==='emu avd name')output=state.avd+'\nOK';
  else if(command.at(-1)==='/proc/sys/kernel/random/boot_id')output=state.bootId;
  else if(command.join(' ')==='shell dumpsys window')output=state.window||windowText(state.mode,platform);
  else if(command.join(' ')==='shell dumpsys input')output='Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 720, 1280], isActive=[1]';
  else if(command.slice(0,3).join(' ')==='shell uiautomator dump')output='UI hierarchy dumped';
  else if(command.slice(0,2).join(' ')==='shell cat'&&command.at(-1).endsWith('.xml'))output=state.xml;
  else if(command.slice(0,3).join(' ')==='shell rm -f')output='';
  else if(command.slice(0,4).join(' ')==='shell cmd package resolve-activity')output=command.includes('android.intent.category.HOME')?state.homeResolve:state.targetResolve;
  else if(command.slice(0,3).join(' ')==='shell input tap'){
   assert.deepEqual(command,['shell','input','tap','360','737']);
   assert.ok(reserved.includes('pixel-launcher'),'Wait must follow its durable receipt');inputs.push('wait');state.mode=state.afterWait;
   if(state.lostWait)error=Object.assign(Error('synthetic lost ACK'),{code:'ETIMEDOUT'});
  }else if(command.slice(0,3).join(' ')==='shell am start'){
   assert.deepEqual(command,['shell','am','start','--user','0','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n',targets[platform]]);
   assert.ok(reserved.includes('pixel-launcher-open'),'Launch must follow its own durable receipt');inputs.push('launch');state.mode=state.afterLaunch;
   if(state.lostLaunch)error=Object.assign(Error('synthetic lost ACK'),{code:'ETIMEDOUT'});
  }else{unexpected.push(command);assert.fail('Unexpected native operation');}
  cb(error,output);
 }});
 android.serial=binding.serial;
 android.isAppInstalled=async()=>state.installed;
 android.openApp=async()=>{state.initialOpens++;};android.openStore=async()=>{state.initialOpens++;};
 const store=new BootRecoveryStore(dir),reserve=store.reserve.bind(store);
 store.reserve=(b,kind)=>{const result=reserve(b,kind);if(result)reserved.push(kind);return result;};
 const makePhone=()=>new ManagedPhone(platform,android,async()=>state.bootId,store);
 let phone=makePhone();
 return {android,binding,pkg,store,dir,state,calls,inputs,root,
  read:()=>android.managedStartupState(binding,pkg,()=>state.valid),
  prepare:()=>phone.prepare(()=>state.valid),restart:()=>{phone=makePhone();},
  receipt:kind=>path.join(dir,platform+'-'+kind+'-'+bootId+'.json'),reserved:()=>reserved};
}

test('captured Pixel Launcher dialog requires its exact shorter native geometry and only exposes Wait',()=>{
 const marker=knownPixelLauncherWait(xml);assert.match(marker.key,/^[a-f0-9]{64}$/);
 assert.deepEqual(marker.wait,{x:50,y:689,width:620,height:96});
 assert.deepEqual(Object.keys(marker).sort(),['key','wait']);
 assert.equal(knownSystemUiWait(xml),null);assert.equal(knownHingeAnrWait(xml),null);
 const old=fs.readFileSync(path.join(__dirname,'fixtures/mobile/managed-system-ui-anr.xml'),'utf8');
 const variants=[old.replace("System UI isn't responding","Pixel Launcher isn't responding"),
  xml.replace("Pixel Launcher isn't responding","System UI isn't responding"),xml.replace('text="Wait"','text="Close app"'),
  xml.replace('android:id/aerr_wait','android:id/button1'),xml.replace('package="android"','package="com.bumble.app"'),
  xml.replace('hint=""','hint="Unsent text"'),xml.replace('hint=""','hint="" editable="true"'),
  xml.replace('hint=""','hint="" context-clickable="true"'),xml.replace('rotation="0"','rotation="1"'),
  xml.replace('[50,689][670,785]','[50,593][670,689]'),xml.replace('[98,514][622,563]','[98,514][622,564]'),
  xml.replace('text="Close app"','text="Restart"'),xml.replace('</hierarchy>','<node/></hierarchy>'),xml.slice(0,-40)];
 for(const candidate of variants)assert.equal(knownPixelLauncherWait(candidate),null);
});

test('real managed startup Wait then canonical Home launch reaches either installed app with independent receipts',async t=>{
 for(const platform of ['hinge','bumble']){
  const f=fixture(t,{platform});const before=await f.read();assert.equal(before.ready,false);assert.ok(before.pixelLauncher);
  assert.equal((await f.prepare()).ready,true);assert.deepEqual(f.inputs,['wait','launch']);assert.equal(f.state.initialOpens,1);
  assert.deepEqual(f.reserved(),['pixel-launcher','pixel-launcher-open']);
  for(const kind of f.reserved())assert.equal(f.store.consumed(f.binding,kind),true);
  f.restart();assert.equal((await f.prepare()).ready,true);assert.deepEqual(f.inputs,['wait','launch']);assert.equal(f.state.initialOpens,1);
 }
});

test('launcher window matching requires exact native owner, activity, display, visibility and installed target',async t=>{
 for(const [from,to]of [['com.google.android.apps.nexuslauncher/.NexusLauncherActivity','com.google.android.apps.nexuslauncher/.OtherActivity'],
  ['Application Not Responding: '+launcher,'Application Error: '+launcher],['mOwnerUid=1000','mOwnerUid=10123'],
  ['package=android','package='+launcher],['ty=SYSTEM_ALERT','ty=APPLICATION'],['pfl=SYSTEM_ERROR','pfl=NONE'],
  ['mDisplayId=0','mDisplayId=1'],['mHasSurface=true','mHasSurface=false'],['isReadyForDisplay()=true','isReadyForDisplay()=false'],
  ['shown=true','shown=false'],['isOnScreen=true','isOnScreen=false'],['isVisible=true','isVisible=false']]){
  const f=fixture(t);f.state.window=windowText().replaceAll(from,to);assert.equal((await f.read()).pixelLauncher,undefined,from);assert.deepEqual(f.inputs,[]);
 }
 const f=fixture(t);assert.equal((await f.android.managedStartupState(f.binding,'com.android.vending',()=>true)).pixelLauncher,undefined);
});

test('Wait disappearing straight into the app needs no extra launch; unknown windows never authorize reopen',async t=>{
 for(const next of ['ready','foreign']){const f=fixture(t);f.state.afterWait=next;
  assert.equal((await f.prepare()).ready,next==='ready');assert.deepEqual(f.inputs,['wait']);assert.equal(f.store.consumed(f.binding,'pixel-launcher-open'),false);}
 const normal=fixture(t);normal.state.mode='home';assert.equal((await normal.prepare()).ready,false);assert.deepEqual(normal.inputs,[]);
});

test('lost Wait ACK is observed, and an uncleared dialog cannot repeat after reconstruction',async t=>{
 for(const next of ['home','dialog']){const f=fixture(t,{emulate:true});f.state.lostWait=true;f.state.afterWait=next;
  assert.equal((await f.prepare()).ready,next==='home');const prior=[...f.inputs];f.restart();await f.prepare();
  assert.deepEqual(f.inputs,prior);assert.equal(f.state.initialOpens,1);}
});

test('restart with Wait consumed and open unspent can finish once, while open spent permits observation only',async t=>{
 for(const spent of [false,true]){const f=fixture(t);f.store.reserve(f.binding,'pixel-launcher');
  if(spent)f.store.reserve(f.binding,'pixel-launcher-open');f.state.mode='home';f.restart();
  assert.equal((await f.prepare()).ready,!spent);assert.deepEqual(f.inputs,spent?[]:['launch']);assert.equal(f.state.initialOpens,0);
  f.state.mode='home';f.restart();assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,spent?[]:['launch']);assert.equal(f.state.initialOpens,0);}
});

test('lost launch ACK never replays, whether or not a later observation proves the app opened',async t=>{
 for(const next of ['ready','home']){const f=fixture(t);f.state.lostLaunch=true;f.state.afterLaunch=next;
  assert.equal((await f.prepare()).ready,next==='ready');f.restart();await f.prepare();
  assert.deepEqual(f.inputs,['wait','launch']);assert.equal(f.state.initialOpens,1);}
});

test('changed boot, selection, input epoch and cancellation after dialog XML prevent Wait',async t=>{
 for(const change of ['boot','phone','epoch','cancel']){const f=fixture(t,{hook(command,state,android){
  if(command[1]==='cat'&&command.at(-1).endsWith('.xml')){
   if(change==='boot')state.bootId='ffffffff-ffff-4fff-9fff-ffffffffffff';
   if(change==='phone')android.serial='emulator-5554';if(change==='epoch')android.inputEpoch++;if(change==='cancel')state.valid=false;
  }}});await assert.rejects(f.prepare());assert.deepEqual(f.inputs,[]);assert.deepEqual(f.reserved(),[]);}
});

test('home reopen rechecks exact Home and target after resolve and respects cancellation at reservation',async t=>{
 for(const mode of ['home','target','foreign','cancel','boot','reserve-cancel']){
  const f=fixture(t,{hook(command,state){if(command.slice(0,4).join(' ')==='shell cmd package resolve-activity'){
   if(mode==='home')state.homeResolve='com.android.launcher3/.Launcher';if(mode==='target')state.targetResolve='other.app/.Activity';
   if(mode==='foreign')state.mode='foreign';if(mode==='cancel')state.valid=false;if(mode==='boot')state.bootId='ffffffff-ffff-4fff-9fff-ffffffffffff';
  }}});f.store.reserve(f.binding,'pixel-launcher');f.state.mode='home';
  if(mode==='reserve-cancel'){const reserve=f.store.reserve;f.store.reserve=(b,kind)=>{const result=reserve(b,kind);if(kind==='pixel-launcher-open')f.state.valid=false;return result;};}
  const result=await f.prepare().catch(()=>({ready:false}));assert.equal(result.ready,false,mode);assert.deepEqual(f.inputs,[],mode);
 }
});

test('foreign, hidden, dialog-shaped and changed final Home windows cannot reserve a launch',async t=>{
 for(const [from,to]of [['ty=BASE_APPLICATION','ty=APPLICATION'],['package='+launcher,'package=android'],
  ['isVisible=true','isVisible=false'],['mDisplayId=0','mDisplayId=1'],[home,launcher+'/.OtherActivity']]){
  const f=fixture(t);f.store.reserve(f.binding,'pixel-launcher');f.state.mode='home';f.state.window=windowText('home').replaceAll(from,to);
  assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,[]);assert.equal(f.store.consumed(f.binding,'pixel-launcher-open'),false);
 }
 let reads=0;const f=fixture(t,{hook(command,state){if(command.join(' ')==='shell dumpsys window'&&++reads%2===0)state.window=windowText('home').replaceAll('abc123','def456');}});
 f.store.reserve(f.binding,'pixel-launcher');f.state.mode='home';assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,[]);
});

test('each receipt storage failure blocks that input, including uncertain fsync after exclusive creation',async t=>{
 for(const kind of ['pixel-launcher','pixel-launcher-open']){const f=fixture(t);const reserve=f.store.reserve;
  f.store.reserve=(b,k)=>{if(k===kind)throw Error('synthetic storage failure');return reserve(b,k);};
  await assert.rejects(f.prepare(),/storage failure/);assert.deepEqual(f.inputs,kind==='pixel-launcher'?[]:['wait']);}
 const f=fixture(t);t.mock.method(fs,'fsyncSync',()=>{throw Error('synthetic fsync failure');});
 await assert.rejects(f.prepare(),/receipt/);assert.deepEqual(f.inputs,[]);f.restart();
 await f.prepare();assert.deepEqual(f.inputs,[]);assert.equal(f.state.initialOpens,1);
});

test('malformed or symlinked receipts and read errors fail closed before initial open',async t=>{
 for(const variant of ['partial','foreign','directory','symlink','orphan-open']){const f=fixture(t);
  const file=f.receipt('pixel-launcher');
  if(variant==='partial')fs.writeFileSync(file,'{');
  if(variant==='foreign'){f.store.reserve(f.binding,'pixel-launcher');fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace(f.binding.avd,'other-avd'));}
  if(variant==='directory')fs.mkdirSync(file);
  if(variant==='symlink'){const target=path.join(f.root,'other');
   if(process.platform==='win32'){fs.mkdirSync(target);fs.symlinkSync(target,file,'junction');}
   else{fs.writeFileSync(target,'{}');fs.symlinkSync(target,file);}}
  if(variant==='orphan-open')f.store.reserve(f.binding,'pixel-launcher-open');
  await assert.rejects(f.prepare(),/receipt/);assert.deepEqual(f.inputs,[]);assert.equal(f.state.initialOpens,0);
 }
 const f=fixture(t),lstat=fs.lstatSync;t.mock.method(fs,'lstatSync',(file,...args)=>{if(file===f.receipt('pixel-launcher'))throw Object.assign(Error('synthetic I/O failure'),{code:'EIO'});return lstat(file,...args);});
 await assert.rejects(f.prepare(),/receipt/);assert.equal(f.state.initialOpens,0);assert.deepEqual(f.inputs,[]);
});

test('launcher attempts are separate from legacy receipts and a fresh boot can attempt again',async t=>{
 const f=fixture(t,{platform:'hinge'});f.store.reserve(f.binding);f.store.reserve(f.binding,'hinge-app');
 const old=fs.readdirSync(f.dir).map(name=>[name,fs.readFileSync(path.join(f.dir,name),'utf8')]);
 assert.equal((await f.prepare()).ready,true);for(const [name,contents]of old)assert.equal(fs.readFileSync(path.join(f.dir,name),'utf8'),contents);
 f.state.bootId='ffffffff-ffff-4fff-9fff-ffffffffffff';f.state.mode='dialog';f.restart();
 assert.equal((await f.prepare()).ready,true);assert.deepEqual(f.inputs,['wait','launch','wait','launch']);assert.equal(f.state.initialOpens,2);
});

test('fresh marker mismatch and refused or asynchronous reservations never dispatch recovery input',async t=>{
 for(const kind of ['wait','launch'])for(const mode of ['mismatch','false','async','cancel','throw']){
  const f=fixture(t);f.state.mode=kind==='wait'?'dialog':'home';const observed=await f.read();
  const marker=kind==='wait'?observed.pixelLauncher:observed.launcherHome;
  let reserves=0;const reserve=()=>{reserves++;if(mode==='throw')throw Error('synthetic storage error');
   if(mode==='cancel'){f.state.valid=false;return true;}return mode==='async'?Promise.resolve(true):false;};
  const method=kind==='wait'?'waitForManagedPixelLauncher':'reopenAfterManagedLauncher';
  const result=await f.android[method](f.binding,f.pkg,mode==='mismatch'?'0'.repeat(64):marker.key,()=>f.state.valid,reserve).catch(()=>false);
  assert.equal(result,false);assert.deepEqual(f.inputs,[]);assert.equal(reserves,mode==='mismatch'?0:1);
 }
});

test('two stores racing each durable recovery reservation produce only one input of each kind',async t=>{
 const f=fixture(t),other=new BootRecoveryStore(f.dir);let loserReserves=0;
 // Both callers hold the same proved marker; the native layer rechecks it.
 const marker=(await f.read()).pixelLauncher.key;f.state.afterWait='dialog';
 const winner=()=>f.store.reserve(f.binding,'pixel-launcher');
 const loser=()=>{loserReserves++;return other.reserve(f.binding,'pixel-launcher');};
 const waits=await Promise.all([winner,loser].map(reserve=>f.android.waitForManagedPixelLauncher(f.binding,f.pkg,marker,()=>true,reserve)));
 assert.equal(waits.filter(Boolean).length,1);assert.equal(loserReserves,1);assert.deepEqual(f.inputs,['wait']);
 f.state.mode='home';f.state.afterLaunch='home';const homeKey=(await f.read()).launcherHome.key;
 const launches=await Promise.all([()=>f.store.reserve(f.binding,'pixel-launcher-open'),()=>other.reserve(f.binding,'pixel-launcher-open')]
  .map(reserve=>f.android.reopenAfterManagedLauncher(f.binding,f.pkg,homeKey,()=>true,reserve)));
 assert.equal(launches.filter(Boolean).length,1);assert.deepEqual(f.inputs,['wait','launch']);
});

test('the final dialog window must still match after XML, and full managed binding is mandatory',async t=>{
 for(const mode of ['token','owner','type','title','activity']){const f=fixture(t,{hook(command,state){
  if(command[1]==='cat'&&command.at(-1).endsWith('.xml')){
   const replacements={token:['abc123','def456'],owner:['mOwnerUid=1000','mOwnerUid=1001'],type:['ty=SYSTEM_ALERT','ty=BASE_APPLICATION'],
    title:['Application Not Responding: '+launcher,'Application Not Responding: co.hinge.app'],activity:[home,'co.hinge.app/.ui.AppActivity']};
   state.window=windowText().replaceAll(...replacements[mode]);
  }}});assert.equal((await f.prepare()).ready,false);assert.deepEqual(f.inputs,[]);assert.deepEqual(f.reserved(),[]);}
 const f=fixture(t);
 for(const binding of [{...f.binding,avd:phones.hinge.avd},{...f.binding,serial:'other-device'},{...f.binding,bootId:'unknown'}]){
  await assert.rejects(f.android.managedStartupState(binding,f.pkg,()=>true));assert.throws(()=>f.store.reserve(binding,'pixel-launcher'));
 }
 for(const target of ['co.hinge.app','com.android.vending']){
  await assert.rejects(f.android.waitForManagedPixelLauncher(f.binding,target,'a'.repeat(64),()=>true,()=>true));
  await assert.rejects(f.android.reopenAfterManagedLauncher(f.binding,target,'a'.repeat(64),()=>true,()=>true));
 }
 assert.deepEqual(f.inputs,[]);
});

test('a receipt replacement during lookup fails closed instead of granting absent or consumed authority',async t=>{
 const f=fixture(t);f.store.reserve(f.binding,'pixel-launcher');const file=f.receipt('pixel-launcher'),open=fs.openSync;
 let replaced=false;
 t.mock.method(fs,'openSync',(candidate,...args)=>{if(candidate===file&&!replaced){replaced=true;fs.renameSync(file,file+'.old');fs.writeFileSync(file,fs.readFileSync(file+'.old'));}
  return open(candidate,...args);});
 await assert.rejects(f.prepare(),/receipt/);assert.equal(f.state.initialOpens,0);assert.deepEqual(f.inputs,[]);
});
