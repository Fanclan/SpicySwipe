'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Android=require('../desktop/android.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const fixtureXml=name=>fs.readFileSync(path.join(__dirname,'fixtures/mobile',name),'utf8');
const supported=fixtureXml('bumble-premium-chat-reminder.xml');
const observed=fixtureXml('bumble-premium-likes-reminder.xml');
const binding={serial:'emulator-5556',avd:'SpicySwipe_Bumble_API_36',bootId:'12345678-1234-4234-9234-123456789abc'};
const component='com.bumble.app/com.bumble.app.ui.promocard.PromoCardActivity';
// Public native window metadata only, retaining the observed APPLICATION type.
const windowText=()=>[
 'mCurrentFocus=Window{abc123 u0 '+component+'}',
 'mFocusedApp=ActivityRecord{def456 u0 com.bumble.app/.ui.promocard.PromoCardActivity t80}',
 'Window #7 Window{abc123 u0 '+component+'}:',
 ' mDisplayId=0 taskId=80 mSession=Session{ff123 1234:u0a10217}',
 ' mOwnerUid=10217 showForAllUsers=false package=com.bumble.app appop=NONE',
 ' mAttrs={(0,0)(fillxwrap) gr=CENTER sim={adjust=pan} ty=APPLICATION fmt=TRANSPARENT',
 '  fl=DIM_BEHIND SPLIT_TOUCH HARDWARE_ACCELERATED}',
 ' Requested w=720 h=1184 mLayoutSeq=74',
 ' mHasSurface=true isReadyForDisplay()=true mWindowRemovalAllowed=false',
 ' Surface: shown=true isOnScreen=true',
 ' isVisible=true'
].join('\n');

function fixture(t,{xml=supported,window=windowText(),width=720,height=1280,hook=()=>{},dump='UI hierarchy dumped',target='com.bumble.app'}={}){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'bumble-promo-startup-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 fs.mkdirSync(path.join(home,'platform-tools'));fs.writeFileSync(path.join(home,'platform-tools','adb'),'');
 const calls=[],unexpected=[],state={xml,window,width,height,boot:binding.bootId,avd:binding.avd,valid:true,windowReads:0,bootReads:0,dump};
 t.after(()=>assert.deepEqual(unexpected,[],'Readiness must never send input or an unexpected command'));
 const android=new Android({sdkRoot:home,platform:'linux',execFile(file,args,options,callback){
  calls.push(args);hook(args,state,android);
  let value;
  if(args.join(' ')==='devices -l')value='List of devices attached\n'+binding.serial+'\tdevice\n';
  else if(args.slice(0,2).join(' ')!=='-s '+binding.serial)assert.fail('Unexpected phone');
  else if(args.slice(2).join(' ')==='shell getprop sys.boot_completed')value='1';
  else if(args.slice(2).join(' ')==='emu avd name')value=state.avd+'\nOK';
  else if(args.at(-1)==='/proc/sys/kernel/random/boot_id'){state.bootReads++;value=state.boot;}
  else if(args.slice(2).join(' ')==='shell dumpsys window'){state.windowReads++;value=state.window;}
  else if(args.slice(2).join(' ')==='shell dumpsys input')value=`Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, ${state.width}, ${state.height}], isActive=[1]`;
  else if(args.slice(2,5).join(' ')==='shell uiautomator dump')value=state.dump;
  else if(args.slice(2,4).join(' ')==='shell cat'&&/^\/data\/local\/tmp\/spicyswipe-[a-f0-9-]+\.xml$/.test(args.at(-1)))value=state.xml;
  else if(args.slice(2,5).join(' ')==='shell rm -f'&&/^\/data\/local\/tmp\/spicyswipe-[a-f0-9-]+\.xml$/.test(args.at(-1)))value='';
  else{unexpected.push(args.slice(2,5));assert.fail('Readiness attempted an unexpected command');}
  callback(null,value);
 }});
 android.serial=binding.serial;
 return {android,state,calls,run:()=>android.managedStartupState({...binding},target,()=>state.valid),
  dumps:()=>calls.filter(args=>args.includes('uiautomator')).length,
  cleanups:()=>calls.filter(args=>args.includes('rm')).length};
}

test('managed Bumble PromoCard startup proves a supported Close-only sheet without sending input',async t=>{
 assert.equal(readScreen(supported,{platform:'bumble',foreground:'com.bumble.app'}).kind,'promoOffer');
 const f=fixture(t),result=await f.run();
 assert.deepEqual(result,{ready:true,systemUi:null});
 assert.equal(f.dumps(),1);assert.equal(f.cleanups(),1);
 assert.equal(f.state.windowReads,2);assert.equal(f.state.bootReads,2);
 assert.deepEqual(f.calls.at(-1).slice(2),['shell','dumpsys','window']);
});

test('managed Bumble startup accepts the observed short Premium likes sheet using the same read-only path',async t=>{
 const f=fixture(t,{xml:observed}),result=await f.run();
 assert.deepEqual(result,{ready:true,systemUi:null});assert.equal(f.dumps(),1);assert.equal(f.cleanups(),1);
});

test('managed Bumble startup accepts the observed single expiring-chat sheet without input',async t=>{
 const f=fixture(t,{xml:fixtureXml('bumble-premium-single-chat.xml')});
 assert.deepEqual(await f.run(),{ready:true,systemUi:null});
 assert.equal(f.dumps(),1);assert.equal(f.cleanups(),1);
 assert.equal(f.state.windowReads,2);assert.equal(f.state.bootReads,2);
});

test('PromoCard readiness rejects ambiguous, foreign, hidden and wrong-type native ownership before dumping',async t=>{
 const edits=[
  ['com.bumble.app/.ui.promocard.PromoCardActivity t80','com.bumble.app/.ui.main.AppMainActivity t80'],
  ['u0 '+component,'u0 com.bumble.app/com.bumble.app.ui.main.AppMainActivity'],
  ['ty=APPLICATION','ty=APPLICATION_ATTACHED_DIALOG'],['ty=APPLICATION','ty=SYSTEM_ALERT'],
  ['mOwnerUid=10217','mOwnerUid=1000'],['mOwnerUid=10217','mOwnerUid=10217 mOwnerUid=10218'],
  ['package=com.bumble.app','package=other.app'],['appop=NONE','appop=SYSTEM_ALERT_WINDOW'],
  ['mDisplayId=0','mDisplayId=1'],['mHasSurface=true','mHasSurface=false'],
  ['isReadyForDisplay()=true','isReadyForDisplay()=false'],['shown=true','shown=false'],
  ['isOnScreen=true','isOnScreen=false'],['isVisible=true','isVisible=false'],
  ['Requested w=720 h=1184','Requested w=0 h=1184'],['mAttrs=','otherAttrs='],
 ];
 for(const [from,to]of edits){
  const f=fixture(t,{window:windowText().replace(from,to)});
  assert.equal((await f.run()).ready,false,from);assert.equal(f.dumps(),0,from);
 }
 for(const extra of ['\nmCurrentFocus=Window{fed321 u0 '+component+'}',
  '\nmFocusedApp=ActivityRecord{fed321 u0 com.bumble.app/.ui.promocard.PromoCardActivity t81}',
  '\nWindow #8 Window{abc123 u0 '+component+'}:']){
  const f=fixture(t,{window:windowText()+extra});assert.equal((await f.run()).ready,false);assert.equal(f.dumps(),0);
 }
 const wrongTarget=fixture(t,{target:'com.android.vending'});assert.equal((await wrongTarget.run()).ready,false);assert.equal(wrongTarget.dumps(),0);
});

test('PromoCard readiness requires the parser-proved Close and rejects unknown, editable, foreign or oversized sheets',async t=>{
 const variants=[
  supported.replace('You’re shining with Premium+','An unknown offer'),
  supported.replace('content-desc="Close"','content-desc="Continue"'),
  supported.replace('content-desc="Close"','content-desc="Close" editable="true"'),
  supported.replace('android.widget.TextView','android.widget.EditText'),
  supported.replace('</hierarchy>','<node class="android.widget.EditText" package="com.bumble.app" text="Example unsent draft" bounds="[40,1100][680,1200]"/></hierarchy>'),
  supported.replace('</hierarchy>','<node class="android.view.View" package="android" bounds="[0,0][720,1280]"/></hierarchy>'),
  supported.slice(0,-20),'x'.repeat(1024*1024+1),
  fixtureXml('bumble-add-bio-promo.xml'), // Dismiss is not this activity's verified Close.
 ];
 for(const xml of variants){const f=fixture(t,{xml});assert.equal((await f.run()).ready,false);assert.equal(f.dumps(),1);assert.equal(f.cleanups(),1);}
 const failed=fixture(t,{dump:'ERROR: could not get idle state'});assert.equal((await failed.run()).ready,false);assert.equal(failed.cleanups(),1);
 const small=fixture(t,{width:620});assert.equal((await small.run()).ready,false);assert.equal(small.cleanups(),1);
});

test('PromoCard readiness rejects a changed final window, layout, boot, phone or cancellation after the hierarchy',async t=>{
 for(const mode of ['token','activity','type','owner','position','size','visibility','boot','avd','phone','cancel']){
  const f=fixture(t,{hook(args,state,android){
   if(args.slice(2,4).join(' ')==='shell cat'&&args.at(-1).endsWith('.xml')){
    if(mode==='token')state.window=state.window.replaceAll('abc123','fed321');
    if(mode==='activity')state.window=state.window.replaceAll('ui.promocard.PromoCardActivity','ui.main.AppMainActivity');
    if(mode==='type')state.window=state.window.replace('ty=APPLICATION','ty=BASE_APPLICATION');
    if(mode==='owner')state.window=state.window.replace('mOwnerUid=10217','mOwnerUid=10218');
    if(mode==='position')state.window=state.window.replace('(0,0)(fillxwrap)','(1,0)(fillxwrap)');
    if(mode==='size')state.window=state.window.replace('Requested w=720','Requested w=719');
    if(mode==='visibility')state.window=state.window.replace('isVisible=true','isVisible=false');
    if(mode==='boot')state.boot='ffffffff-ffff-4fff-9fff-ffffffffffff';
    if(mode==='avd')state.avd='other-avd';
    if(mode==='phone')android.serial='emulator-5554';
    if(mode==='cancel')state.valid=false;
   }
  }});
  const state=await f.run().catch(()=>({ready:false}));assert.equal(state.ready,false,mode);
  if(!['phone','cancel'].includes(mode))assert.equal(f.cleanups(),1,mode);
 }
});

test('a regular Bumble base application keeps its existing readiness path without a hierarchy read',async t=>{
 const f=fixture(t,{window:windowText().replace('ty=APPLICATION','ty=BASE_APPLICATION'),xml:'not a hierarchy'});
 assert.deepEqual(await f.run(),{ready:true,systemUi:null});assert.equal(f.dumps(),0);assert.equal(f.cleanups(),0);
});
