'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');

const phones = Object.freeze({
  hinge: { serial: 'emulator-5554', avd: 'SpicySwipe_Phone_API_36' },
  bumble: { serial: 'emulator-5556', avd: 'SpicySwipe_Bumble_API_36' }
});
const bootIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

// Parse only the observed Android startup dialogs. No app content, generic ANR,
// extra action, or partial hierarchy is allowed to supply an input coordinate.
function knownStartupDialog(xml,title,titleHeight=54,bluetoothCrash=false){
 if(typeof xml!=='string'||Buffer.byteLength(xml)>16384)return null;
 const source=xml.trim().replace(/^<\?xml\s+version=(["'])1\.0\1(?:\s+encoding=(["'])UTF-8\2)?(?:\s+standalone=(["'])(?:yes|no)\3)?\s*\?>/,'').trim();
 const root=/^<hierarchy\s+rotation="0"\s*>([\s\S]*)<\/hierarchy>$/.exec(source);
 if(!root)return null;
 const nodes=[],stack=[];let rest=root[1];
 while(rest.trim()){
  rest=rest.trimStart();
  if(rest.startsWith('</node>')){if(!stack.length)return null;stack.pop();rest=rest.slice(7);continue;}
  const tag=/^<node\b((?:\s+[A-Za-z_][\w:.-]*="[^"<>&]*")*)\s*(\/?)>/.exec(rest);
  if(!tag)return null;
  const attrs={};for(const match of tag[1].matchAll(/([A-Za-z_][\w:.-]*)="([^"]*)"/g)){
   if(Object.hasOwn(attrs,match[1]))return null;attrs[match[1]]=match[2];
  }
  const box=/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attrs.bounds||'');
  if(!box)return null;
  const [x,y,right,bottom]=box.slice(1).map(Number);
  if(right<=x||bottom<=y||right>16384||bottom>16384)return null;
  nodes.push({a:attrs,parent:stack.at(-1)??-1,box:{x,y,width:right-x,height:bottom-y}});
  if(nodes.length>12)return null;if(!tag[2])stack.push(nodes.length-1);rest=rest.slice(tag[0].length);
 }
 if(stack.length||nodes.length!==12)return null;
 // The captured Pixel Launcher title is 49px; the other known dialogs are 54px.
 // Each public matcher chooses one exact geometry, never a height range.
 const delta=titleHeight-54,schema=[
  [-1,'android.widget.FrameLayout','','',[-32,-32,684,392+delta]],
  [0,'android.widget.FrameLayout','','',[0,0,620,328+delta]],
  [1,'android.widget.FrameLayout','content','',[0,0,620,328+delta]],
  [2,'android.widget.LinearLayout','parentPanel','',[0,0,620,328+delta]],
  [3,'android.widget.LinearLayout','topPanel','',[0,0,620,90+delta]],
  [4,'android.widget.LinearLayout','title_template','',[0,0,620,90+delta]],
  [5,'android.widget.TextView','alertTitle',title,[48,36,524,titleHeight]],
  [3,'android.widget.FrameLayout','customPanel','',[0,90+delta,620,238]],
  [7,'android.widget.FrameLayout','custom','',[0,90+delta,620,238]],
  [8,'android.widget.LinearLayout','','',[0,90+delta,620,238]],
  [9,'android.widget.Button',bluetoothCrash?'aerr_app_info':'aerr_close',bluetoothCrash?'App info':'Close app',[0,120+delta,620,96]],
  [9,'android.widget.Button',bluetoothCrash?'aerr_close':'aerr_wait',bluetoothCrash?'Close app':'Wait',[0,216+delta,620,96]]
 ];
 const frame=nodes[1].box,scale=frame.width/620;
 for(const [i,[parent,type,id,text,rect]]of schema.entries()){
  const {a,box}=nodes[i];
  if(nodes[i].parent!==parent||a.class!==type||a.package!=='android'||(a['resource-id']||'')!==(id?'android:id/'+id:'')||
     (a.text||'')!==text||a['content-desc']||a.hint||a.enabled!=='true'||a['visible-to-user']==='false'||
     a.clickable!==(i>=10?'true':'false')||a.focusable!==(i>=10?'true':'false')||a.scrollable!=='false'||
     ['checkable','checked','focused','long-clickable','context-clickable','password','selected','editable'].some(k=>a[k]==='true')||
     box.x!==frame.x+rect[0]*scale||box.y!==frame.y+rect[1]*scale||box.width!==rect[2]*scale||box.height!==rect[3]*scale)return null;
 }
 return {key:createHash('sha256').update(JSON.stringify(nodes)).digest('hex'),[bluetoothCrash?'close':'wait']:{...nodes[11].box}};
}
function knownSystemUiWait(xml){return knownStartupDialog(xml,"System UI isn't responding");}
function knownHingeAnrWait(xml){return knownStartupDialog(xml,"Hinge isn't responding");}
function knownBumbleAnrWait(xml){return knownStartupDialog(xml,"Bumble isn't responding");}
function knownPixelLauncherWait(xml){return knownStartupDialog(xml,"Pixel Launcher isn't responding",49);}
function knownBluetoothCrashClose(xml){return knownStartupDialog(xml,'Bluetooth keeps stopping',54,true);}

// A consumed receipt is never replaced or removed, even after an uncertain tap
// or a partially failed write. Separate files make concurrent reservations safe.
class BootRecoveryStore{
 constructor(directory){this.directory=directory;}
 _scope(binding,kind){
  const platform=Object.keys(phones).find(p=>phones[p].serial===binding?.serial&&phones[p].avd===binding?.avd);
  if(!platform||typeof binding.bootId!=='string'||!bootIdPattern.test(binding.bootId))
   throw Error('A current managed phone boot binding is required for startup recovery.');
  if(!['system-ui','hinge-app','bumble-app','pixel-launcher','pixel-launcher-open','bluetooth-crash','reboot-open'].includes(kind)||
     ['hinge-app','bluetooth-crash'].includes(kind)&&platform!=='hinge'||['bumble-app','reboot-open'].includes(kind)&&platform!=='bumble')
   throw Error('The startup recovery scope must match the assigned managed app or Android system component.');
  const suffix=kind==='system-ui'?'':['hinge-app','bumble-app'].includes(kind)?'-app':'-'+kind;
  const metadata=kind==='system-ui'?{}:{kind,package:kind==='bluetooth-crash'?'com.google.android.bluetooth':kind==='pixel-launcher'?'com.google.android.apps.nexuslauncher':
    {hinge:'co.hinge.app',bumble:'com.bumble.app'}[platform]};
  return {file:path.join(this.directory,platform+suffix+'-'+binding.bootId+'.json'),
   receipt:{version:1,...metadata,serial:binding.serial,avd:binding.avd,bootId:binding.bootId}};
 }
 consumed(binding,kind){
  const {file,receipt}=this._scope(binding,kind);let fd;
  try{
   let before;try{before=fs.lstatSync(file)}catch(error){if(error.code==='ENOENT')return false;throw error}
   if(!before.isFile()||before.isSymbolicLink()||before.size>2048)throw Error('Invalid receipt');
   fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
   const opened=fs.fstatSync(fd);
   if(!opened.isFile()||opened.dev!==before.dev||opened.ino!==before.ino||opened.size!==before.size||opened.mtimeMs!==before.mtimeMs)
    throw Error('Changed receipt');
   const saved=JSON.parse(fs.readFileSync(fd,'utf8'));
   if(!saved||Object.keys(saved).length!==Object.keys(receipt).length||Object.keys(receipt).some(key=>saved[key]!==receipt[key]))throw Error('Invalid receipt');
   return true;
  }catch{throw Error('The managed phone startup recovery receipt could not be verified. Check local storage before continuing.');}
  finally{if(fd!==undefined)fs.closeSync(fd)}
 }
 reserve(binding,kind='system-ui'){
  const {file,receipt}=this._scope(binding,kind);let fd;
  try{
   fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
   try{fd=fs.openSync(file,'wx',0o600)}catch(error){if(error.code==='EEXIST')return false;throw error}
   fs.writeFileSync(fd,JSON.stringify(receipt));
   fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
   for(const directory of [this.directory,path.dirname(this.directory)]){
    const dir=fs.openSync(directory,'r');try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}
   }
   return true;
  }catch{throw Error('The managed phone startup recovery receipt could not be saved. Check local storage before continuing.');}
  finally{if(fd!==undefined)fs.closeSync(fd)}
 }
}

function usesManagedPhone(platform, preferences, enabled) {
  if (!enabled) return false;
  if (preferences?.deviceChoice === 'managed') return true;
  if (preferences?.deviceChoice === 'custom') return false;
  // Preserve an external device chosen on a previous installation.
  return !preferences?.preferredSerial || preferences.preferredSerial === phones[platform].serial;
}

class ManagedPhone {
  constructor(platform, device, readLocationReceipt, recoveryStore) {
    this.platform = platform;
    this.device = device;
    this.readLocationReceipt = readLocationReceipt;
    this.recoveryStore = recoveryStore;
    this.opened = null;
  }

  // Running Bumble sessions can outlive their emulator. Never run setup or
  // change the selected phone here. The controller supplies live session ownership.
  async recoverAfterReboot(isCurrent) {
    const {serial,avd}=phones.bumble,{device,opened,recoveryStore:store}=this;
    if(opened?.target!=='app'||!bootIdPattern.test(opened.bootId)||
       typeof store?.consumed!=='function'||typeof store.reserve!=='function'||typeof isCurrent!=='function')return false;
    const owned=()=>this.platform==='bumble'&&this.opened===opened&&this.device===device&&
      device.serial===serial&&this.recoveryStore===store&&isCurrent()===true;
    if(!owned())return false;
    const {phase,bootId}=await device.managedBoot(serial,avd);
    if(!owned()||phase!=='ready'||!bootIdPattern.test(bootId)||bootId===opened.bootId)return false;
    if(this.readLocationReceipt&&(await this.readLocationReceipt(serial)!==bootId||!owned()))return false;
    if(!await device.isAppInstalled('bumble')||!owned())return false;
    const binding={serial,avd,bootId},pkg='com.bumble.app';
    const state=await device.managedStartupState(binding,pkg,owned);
    if(!owned()||state.ready||state.attention||Boolean(state.systemUi)===Boolean(state.launcherHome))return false;

    // Each poll can spend only one receipt. System UI may appear before or
    // after Home, so launching must not disable the independent Wait allowance.
    const {kind,method,key}=state.systemUi?
      {kind:'system-ui',method:'waitForManagedSystemUi',key:state.systemUi.key}:
      {kind:'reboot-open',method:'reopenAfterManagedLauncher',key:state.launcherHome.key};
    if(store.consumed(binding,kind)||store.consumed(binding,'pixel-launcher-open'))return false;
    let reserved=false;
    try{
      await device[method](binding,pkg,key,owned,()=>{
        if(!owned()||reserved)return false;
        reserved=store.reserve(binding,kind)===true;
        return reserved;
      });
    }catch(error){
      if(!reserved||!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT'].includes(error.code))throw error;
    }
    // Even a lost acknowledgement requires a fresh read, never another input.
    return reserved;
  }

  async prepare(isCurrent) {
    const { serial, avd } = phones[this.platform];
    const check = () => {
      if (!isCurrent()) throw Error('Android device selection changed. Reopen the phone to continue.');
    };
    check();
    const boot = await this.device.managedBoot(serial, avd);
    check();
    if (boot.phase !== 'ready') {
      // A framework init hang may precede boot completion. Selecting the exact
      // assigned AVD permits queued read-only diagnosis; it grants no app input.
      if(boot.phase==='booting'&&this.device.serial!==serial&&typeof this.device.deviceIdentity==='function'){
        await this.device.select(serial);check();const identity=await this.device.deviceIdentity();check();
        if(identity.serial!==serial||identity.avd!==avd)throw Error('The assigned Android phone has an unexpected identity.');
      }
      return { ready: false, phase: boot.phase, detail: boot.detail, serial, needsInstall: false };
    }
    if (this.readLocationReceipt) {
      const applied = await this.readLocationReceipt(serial);
      check();
      if (!applied || applied !== boot.bootId) return {ready:false, phase:'booting', serial, needsInstall:false,
        detail:'Waiting for the managed phone to accept its configured city location.'};
    }
    if (this.device.serial !== serial) {
      await this.device.select(serial);
      check();
      this.opened = null;
    }
    const installed = await this.device.isAppInstalled(this.platform);
    check();
    const target = installed ? 'app' : 'store';
    const binding={serial,avd,bootId:boot.bootId},expectedPackage=installed?
      {hinge:'co.hinge.app',bumble:'com.bumble.app'}[this.platform]:'com.android.vending';
    const consumed=kind=>this.recoveryStore?.consumed?.(binding,kind)===true;
    // Unknown receipt contents must stop even an ordinary initial app open.
    if(installed&&this.platform==='hinge')consumed('bluetooth-crash');
    // A recovered launcher must not replay its uncertain target launch through
    // the ordinary, process-local initial-open path after host reconstruction.
    let launcherWaitSpent=installed&&consumed('pixel-launcher');
    const launcherOpenSpent=installed&&consumed('pixel-launcher-open');
    const rebootOpenSpent=installed&&this.platform==='bumble'&&consumed('reboot-open');
    if(launcherOpenSpent&&!launcherWaitSpent)throw Error('The managed phone startup recovery receipt is incomplete.');
    // Polling during Play sign-in must leave the current activity untouched.
    if (!launcherWaitSpent&&!rebootOpenSpent&&(this.opened?.bootId !== boot.bootId || this.opened?.target !== target)) {
      if (installed) await this.device.openApp(this.platform);
      else await this.device.openStore(this.platform);
      check();
      this.opened = { bootId: boot.bootId, target };
    }
    const owned=()=>isCurrent()&&this.device.serial===serial;
    let state=await this.device.managedStartupState(binding,expectedPackage,owned);check();
    const recoveryFor=state=>state.systemUi?{kind:'system-ui',marker:state.systemUi,method:'waitForManagedSystemUi',name:'Android System UI'}:
      installed&&state.pixelLauncher?{kind:'pixel-launcher',marker:state.pixelLauncher,method:'waitForManagedPixelLauncher',name:'Pixel Launcher'}:
      installed&&this.platform==='hinge'&&state.hingeAnr?{kind:'hinge-app',marker:state.hingeAnr,method:'waitForManagedHingeAnr',name:'Hinge'}:
      installed&&this.platform==='bumble'&&state.bumbleAnr?{kind:'bumble-app',marker:state.bumbleAnr,method:'waitForManagedBumbleAnr',name:'Bumble'}:
      installed&&this.platform==='hinge'&&state.bluetoothCrash?{kind:'bluetooth-crash',marker:state.bluetoothCrash,method:'closeManagedBluetoothCrash',name:'Android Bluetooth',action:'Close app'}:null;
    const recovery=recoveryFor(state);let attemptedKind=null;
    if(!state.ready&&recovery&&this.recoveryStore){
      let reserved=false;
      attemptedKind=recovery.kind;
      try{
        await this.device[recovery.method](binding,expectedPackage,recovery.marker.key,owned,()=>{
          check();reserved=this.recoveryStore.reserve(binding,recovery.kind);return reserved;
        });
      }catch(error){
        check();
        // A lost acknowledgment consumes the same durable attempt. A fresh
        // observation may prove success; it can never authorize another input.
        if(!reserved||!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT'].includes(error.code))throw error;
      }
      state=await this.device.managedStartupState(binding,expectedPackage,owned);check();
    }
    launcherWaitSpent=installed&&consumed('pixel-launcher');
    if(!state.ready&&state.launcherHome&&launcherWaitSpent&&!launcherOpenSpent&&!rebootOpenSpent){
      let reserved=false;
      try{
        await this.device.reopenAfterManagedLauncher(binding,expectedPackage,state.launcherHome.key,owned,()=>{
          check();reserved=this.recoveryStore.reserve(binding,'pixel-launcher-open');return reserved;
        });
      }catch(error){
        check();if(!reserved||!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT'].includes(error.code))throw error;
      }
      state=await this.device.managedStartupState(binding,expectedPackage,owned);check();
    }
    if(!state.ready&&state.attention===true)return {ready:false,previewReady:true,phase:'attention',serial,needsInstall:!installed,
      detail:'Check the phone to continue.'};
    const remaining=recoveryFor(state);
    if(!state.ready)return {ready:false,phase:'booting',serial,needsInstall:!installed,
      detail:remaining?(remaining.kind===attemptedKind?
        remaining.name+' still needs attention. Its startup '+(remaining.action||'Wait')+' will not be repeated on this boot.':'Waiting for '+remaining.name+' startup recovery.'):
        'Waiting for the app to become visible. Check the phone if another dialog needs attention.'};
    if(rebootOpenSpent)this.opened={bootId:boot.bootId,target};
    return { ready: true, phase: target, serial, needsInstall: !installed,
      detail: installed ? 'Your app is open.' : 'Sign in to Google Play on this phone and install the app.' };
  }
}

module.exports = { phones, usesManagedPhone, ManagedPhone, knownSystemUiWait, knownHingeAnrWait, knownBumbleAnrWait, knownPixelLauncherWait, knownBluetoothCrashClose, BootRecoveryStore };
