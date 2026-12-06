'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');

const phones = Object.freeze({
  hinge: { serial: 'emulator-5554', avd: 'SpicySwipe_Phone_API_36' },
  bumble: { serial: 'emulator-5556', avd: 'SpicySwipe_Bumble_API_36' }
});

// Parse only the observed Android startup dialogs. No app content, generic ANR,
// extra action, or partial hierarchy is allowed to supply a Wait coordinate.
function knownStartupAnrWait(xml,title){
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
 const schema=[
  [-1,'android.widget.FrameLayout','','',[-32,-32,684,392]],
  [0,'android.widget.FrameLayout','','',[0,0,620,328]],
  [1,'android.widget.FrameLayout','content','',[0,0,620,328]],
  [2,'android.widget.LinearLayout','parentPanel','',[0,0,620,328]],
  [3,'android.widget.LinearLayout','topPanel','',[0,0,620,90]],
  [4,'android.widget.LinearLayout','title_template','',[0,0,620,90]],
  [5,'android.widget.TextView','alertTitle',title,[48,36,524,54]],
  [3,'android.widget.FrameLayout','customPanel','',[0,90,620,238]],
  [7,'android.widget.FrameLayout','custom','',[0,90,620,238]],
  [8,'android.widget.LinearLayout','','',[0,90,620,238]],
  [9,'android.widget.Button','aerr_close','Close app',[0,120,620,96]],
  [9,'android.widget.Button','aerr_wait','Wait',[0,216,620,96]]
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
 return {key:createHash('sha256').update(JSON.stringify(nodes)).digest('hex'),wait:{...nodes[11].box}};
}
function knownSystemUiWait(xml){return knownStartupAnrWait(xml,"System UI isn't responding");}
function knownHingeAnrWait(xml){return knownStartupAnrWait(xml,"Hinge isn't responding");}

// A consumed receipt is never replaced or removed, even after an uncertain tap
// or a partially failed write. Separate files make concurrent reservations safe.
class BootRecoveryStore{
 constructor(directory){this.directory=directory;}
 reserve(binding,kind='system-ui'){
  const platform=Object.keys(phones).find(p=>phones[p].serial===binding?.serial&&phones[p].avd===binding?.avd);
  if(!platform||typeof binding.bootId!=='string'||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(binding.bootId))
   throw Error('A current managed phone boot binding is required for startup recovery.');
  if(!['system-ui','hinge-app'].includes(kind)||kind==='hinge-app'&&platform!=='hinge')
   throw Error('The startup recovery scope must match the managed Hinge app or Android System UI.');
  const file=path.join(this.directory,platform+(kind==='hinge-app'?'-app':'')+'-'+binding.bootId+'.json');let fd;
  try{
   fs.mkdirSync(this.directory,{recursive:true,mode:0o700});
   try{fd=fs.openSync(file,'wx',0o600)}catch(error){if(error.code==='EEXIST')return false;throw error}
   fs.writeFileSync(fd,JSON.stringify({version:1,...(kind==='hinge-app'?{kind,package:'co.hinge.app'}:{}),serial:binding.serial,avd:binding.avd,bootId:binding.bootId}));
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
    // Polling during Play sign-in must leave the current activity untouched.
    if (this.opened?.bootId !== boot.bootId || this.opened?.target !== target) {
      if (installed) await this.device.openApp(this.platform);
      else await this.device.openStore(this.platform);
      check();
      this.opened = { bootId: boot.bootId, target };
    }
    const binding={serial,avd,bootId:boot.bootId},expectedPackage=installed?
      {hinge:'co.hinge.app',bumble:'com.bumble.app'}[this.platform]:'com.android.vending';
    const owned=()=>isCurrent()&&this.device.serial===serial;
    let state=await this.device.managedStartupState(binding,expectedPackage,owned);check();
    const recoveryFor=state=>state.systemUi?{kind:'system-ui',marker:state.systemUi,method:'waitForManagedSystemUi',name:'Android System UI'}:
      installed&&this.platform==='hinge'&&state.hingeAnr?{kind:'hinge-app',marker:state.hingeAnr,method:'waitForManagedHingeAnr',name:'Hinge'}:null;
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
        // observation may prove success; it can never authorize another Wait.
        if(!reserved||!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT'].includes(error.code))throw error;
      }
      state=await this.device.managedStartupState(binding,expectedPackage,owned);check();
    }
    if(!state.ready&&state.attention===true)return {ready:false,previewReady:true,phase:'attention',serial,needsInstall:!installed,
      detail:'Check the phone to continue.'};
    const remaining=recoveryFor(state);
    if(!state.ready)return {ready:false,phase:'booting',serial,needsInstall:!installed,
      detail:remaining?(remaining.kind===attemptedKind?
        remaining.name+' still needs attention. Its startup Wait will not be repeated on this boot.':'Waiting for '+remaining.name+' startup recovery.'):
        'Waiting for the app to become visible. Check the phone if another dialog needs attention.'};
    return { ready: true, phase: target, serial, needsInstall: !installed,
      detail: installed ? 'Your app is open.' : 'Sign in to Google Play on this phone and install the app.' };
  }
}

module.exports = { phones, usesManagedPhone, ManagedPhone, knownSystemUiWait, knownHingeAnrWait, BootRecoveryStore };
