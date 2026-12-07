'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const digest=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const bootPattern=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const transient=error=>['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT','ANDROID_DEVICE_UNAVAILABLE'].includes(error?.code);

// DropBox retains earlier boots. Require a bounded, recent event whose device
// wall clock AND elapsed uptime place it inside this boot, with the observed
// blocked system-server thread actually entering the GNSS HAL.
function currentBootGnssEvidence(sample){
 const {watchdog,deviceTimeMs,uptimeMs,offsetMinutes}=sample||{};
 if(typeof watchdog!=='string'||Buffer.byteLength(watchdog)>1024*1024||!bootPattern.test(sample.bootId||'')||
    !Number.isFinite(deviceTimeMs)||!Number.isFinite(uptimeMs)||uptimeMs<120000||
    !Number.isInteger(offsetMinutes)||Math.abs(offsetMinutes)>840)return null;
 if(!/^[1-9]\d*$/.test(sample.systemServer||''))return null;
 const sections=watchdog.split(/(?=^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d system_server_watchdog\b)/m),events=[];
 for(const section of sections){
  const date=/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) system_server_watchdog\b/.exec(section);
  const elapsed=/^SystemUptimeMs: (\d+)\s*$/m.exec(section);
  const subject=/^Subject: Blocked in handler on (?:foreground thread \((android\.fg)\)|main thread \((main)\)) for \d+s\s*$/m.exec(section);
  if(!date||!elapsed||!subject||!/^Process: system_server\s*$/m.test(section)||!/^Watchdog-Type: watchdog\s*$/m.test(section))continue;
  const at=Date.parse(date[1]+'T'+date[2]+'Z')-offsetMinutes*60000,age=deviceTimeMs-at,elapsedMs=Number(elapsed[1]);
  if(!Number.isFinite(at)||age<0||age>600000||at<deviceTimeMs-uptimeMs+5000||elapsedMs>uptimeMs||elapsedMs<120000||
     Math.abs((uptimeMs-elapsedMs)-age)>30000)continue;
  const expectedThread=subject[1]||subject[2];
  for(const process of section.split(/(?=^----- pid \d+ at )/m)){
   const pid=/^----- pid ([1-9]\d*) at /m.exec(process);
   if(!pid||!/^Cmd line: system_server\s*$/m.test(process))continue;
   const threads=process.split(/(?=^"[^"\n]+" (?:daemon )?prio=)/m);
   if(!threads.some(thread=>{
    if(!thread.startsWith('"'+expectedThread+'" prio=')||!/^"[^"\n]+" prio=\d+ tid=\d+ Native\s*$/m.test(thread))return false;
    return /at com\.android\.server\.location\.gnss\.hal\.GnssNative\.native_(?:init|stop|stop_sv_status_collection)\(Native method\)/.test(thread)||
     (expectedThread==='main'&&/at com\.android\.server\.location\.gnss\.hal\.GnssNative\.native_class_init_once\(Native method\)/.test(thread)&&
      /at com\.android\.server\.location\.gnss\.hal\.GnssNative\.initializeHal\(GnssNative\.java:\d+\)/.test(thread)&&
      /at com\.android\.server\.location\.LocationManagerService\$Lifecycle\.onBootPhase\(LocationManagerService\.java:\d+\)/.test(thread));
   }))continue;
   events.push({at,pid:pid[1],digest:digest(section)});break;
  }
 }
 events.sort((a,b)=>a.at-b.at);const latest=events.at(-1);if(!latest)return null;
 // One current-process hang is direct proof. An advanced PID requires the
 // observed repeated GNSS watchdog sequence, not an unrelated old incident.
 if(latest.pid===sample.systemServer)return latest;
 return events.some(event=>event.at<latest.at&&event.pid!==latest.pid)?{...latest,restarts:events.map(e=>e.pid)}:null;
}

class ManagedFrameworkRecovery{
 constructor({platform,device,directory,readLocationReceipt,now=()=>Date.now()}){
  const phone=require('./managed-phone.cjs').phones[platform];if(!phone)throw Error('Unknown managed phone.');
  Object.assign(this,{platform,device,directory,readLocationReceipt,now});this.binding={...phone};this.queue=Promise.resolve();
 }
 scopeKey(checkpoint){return digest([this.platform,checkpoint?.session?.runId?'run:'+checkpoint.session.runId:'startup']);}
 scope(checkpoint){
  if(!checkpoint||checkpoint.platform!==this.platform||!checkpoint.session||!checkpoint.config)throw Error('The managed recovery checkpoint is unavailable.');
  const {runId}=checkpoint.session;
  if(runId&&(checkpoint.binding?.serial!==this.binding.serial||checkpoint.binding?.avd!==this.binding.avd))throw Error('The managed recovery device binding changed.');
  // Shutdown and scheduled breaks change lifecycle/scheduler state between
  // polls. They do not revoke a consumed recovery receipt or resume its worker.
  // Every per-call checkpoint field still participates in the ownership guard.
  const value=structuredClone(checkpoint);for(const key of ['status','phase','nextActionAt','error','nextBreakAt','breakUntil'])delete value.session[key];
  delete value.verificationArmed;
  return digest(value);
 }
 read(file){
  try{if(!fs.lstatSync(file).isFile())return {invalid:true};const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
   try{const stat=fs.fstatSync(fd);if(stat.size>8192)return {invalid:true};return JSON.parse(fs.readFileSync(fd,'utf8'));}finally{fs.closeSync(fd)}
  }catch(error){if(error.code==='ENOENT')return null;return {invalid:true};}
 }
 writeOnce(file,value){
  let fd;try{
   fs.mkdirSync(this.directory,{recursive:true,mode:0o700});if(!fs.lstatSync(this.directory).isDirectory())throw Error('Invalid recovery directory.');
   try{fd=fs.openSync(file,'wx',0o600)}catch(error){if(error.code==='EEXIST')return false;throw error}
   fs.writeFileSync(fd,JSON.stringify(value));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
   for(const dir of [this.directory,path.dirname(this.directory)]){const d=fs.openSync(dir,'r');try{fs.fsyncSync(d)}finally{fs.closeSync(d)}}return true;
  }catch{throw Object.assign(Error('Android recovery receipt could not be saved. Check local storage before continuing.'),{code:'MOBILE_STORAGE_FAILURE'});}
  finally{if(fd!==undefined)fs.closeSync(fd)}
 }
 writeState(file,value){
  const temporary=file+'.'+require('node:crypto').randomUUID()+'.tmp';
  try{this.writeOnce(temporary,value);fs.renameSync(temporary,file);const fd=fs.openSync(this.directory,'r');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
  catch{throw Object.assign(Error('Android recovery readiness could not be saved.'),{code:'MOBILE_STORAGE_FAILURE'});}
  finally{try{fs.rmSync(temporary,{force:true})}catch{}}
 }
 recover(options){const job=this.queue.then(()=>this.step(options));this.queue=job.catch(()=>{});return job;}
 async step({checkpoint,current,getCheckpoint,wait,prepare,diagnose=true}){
  const expected=JSON.stringify(checkpoint),scope=this.scope(checkpoint),file=path.join(this.directory,this.scopeKey(checkpoint)+'.json');
  const owned=()=>current()===true&&this.device.serial===this.binding.serial&&JSON.stringify(getCheckpoint())===expected;
  const check=()=>{if(!owned())throw Error('Android framework recovery canceled: its run or device changed.');};check();
  const attention={recovered:false,attention:true,reason:'Android framework recovery needs attention. Its reboot allowance will not be repeated for this run.'};
  if(!checkpoint.pendingAction&&checkpoint.session.status==='complete')return {recovered:false};
  const recovering={recovered:false,recovering:true,reason:'Android is recovering. Waiting for a stable framework and the configured phone before continuing.'};
  const diagnostic=async()=>{try{const state=await this.device.managedFrameworkProbe(this.binding,owned,{diagnostics:true});check();return state;}catch(error){check();if(!transient(error))throw error;return null;}};
  let receipt=this.read(file);
  if(receipt&&(receipt.version!==1||receipt.serial!==this.binding.serial||receipt.avd!==this.binding.avd||!bootPattern.test(receipt.bootId||'')||
     !/^[a-f\d]{64}$/.test(receipt.scope||'')||!Number.isFinite(receipt.evidence?.at)||! /^[1-9]\d*$/.test(receipt.evidence?.pid||'')||
     !/^[a-f\d]{64}$/.test(receipt.evidence?.digest||'')||!Number.isFinite(receipt.reservedAt)||receipt.reservedAt<0))return attention;
  if(receipt){
   const outcome=this.read(file+'.result');
   if(outcome){
    if(outcome.scope!==receipt.scope||outcome.recovered!==true||!bootPattern.test(outcome.bootId||'')||outcome.bootId===receipt.bootId)return attention;
    if(!diagnose)return {recovered:false};
    const state=await diagnostic();if(!state)return {recovered:false};
    return !state.responsive&&state.frameworkFailure==='not-ready'&&currentBootGnssEvidence(state)?attention:{recovered:false};
   }
   if(receipt.scope!==scope)return attention;
  }
  if(!receipt&&!diagnose)return {recovered:false};
  if(!receipt){
   const first=await diagnostic();if(!first)return {recovered:false};
   const evidence=currentBootGnssEvidence(first);if(first.responsive||first.frameworkFailure!=='not-ready'||!evidence)return {recovered:false};
   await wait(5000);check();
   const second=await diagnostic();if(!second)return {recovered:false};
   const confirmed=currentBootGnssEvidence(second);
   if(second.responsive||second.frameworkFailure!=='not-ready'||second.bootId!==first.bootId||!confirmed)return {recovered:false};
   receipt={version:1,scope,serial:this.binding.serial,avd:this.binding.avd,bootId:second.bootId,evidence:confirmed,reservedAt:this.now()};
   let reserved=false;
   try{
    await this.device.rebootManagedFramework(this.binding,second.bootId,owned,()=>{
     check();reserved=this.writeOnce(file,receipt);if(!reserved)throw Error('The Android recovery allowance was already reserved.');check();
    });check();
   }catch(error){
    check();if(!reserved){if(error.code==='MOBILE_STORAGE_FAILURE')throw error;if(this.read(file))return attention;throw error}
    // A timed-out reboot can already have reached the guest. Observe only.
    if(!transient(error))throw error;
   }
  }
  const finish=()=>{this.writeOnce(file+'.result',{scope,recovered:false});check();return attention;};
  // A finite wall deadline survives process restart; rollback cannot renew it.
  if(!Number.isFinite(this.now())||this.now()<receipt.reservedAt||this.now()-receipt.reservedAt>=900000)return finish();
  const progressFile=file+'.progress',reset=()=>{this.writeState(progressFile,{scope,candidate:null});check();return recovering;};
  let progress=this.read(progressFile),state;check();
  if(progress&&(progress.scope!==scope||Object.keys(progress).sort().join(',')!=='candidate,scope'||progress.invalid))return finish();
  const previous=progress?.candidate;
  if(previous&&(Object.keys(previous).sort().join(',')!=='bootId,firstUptime,lastUptime,systemServer'||
     !bootPattern.test(previous.bootId||'')||previous.bootId===receipt.bootId||! /^[1-9]\d*$/.test(previous.systemServer||'')||
     !Number.isFinite(previous.firstUptime)||!Number.isFinite(previous.lastUptime)||previous.firstUptime<0||previous.lastUptime<previous.firstUptime))return finish();
  try{state=await this.device.managedFrameworkProbe(this.binding,owned);check();}
  catch(error){check();if(!transient(error))throw error;return reset();}
  const city=!this.readLocationReceipt||await this.readLocationReceipt(this.binding.serial)===state.bootId;check();
  if(!bootPattern.test(state.bootId||'')||state.bootId===receipt.bootId||!state.responsive||!state.bootComplete||
     !/^[1-9]\d*$/.test(state.systemServer||'')||!Number.isFinite(state.uptimeMs)||state.uptimeMs<0||!city)return reset();
  let prepared;
  try{prepared=await prepare(owned);check();}catch(error){check();if(!transient(error))throw error;return reset();}
  if(prepared?.phase==='attention'||prepared?.needsInstall||prepared?.phase==='store')return finish();
  if(!prepared?.ready||prepared.phase!=='app')return reset();
  let candidate=progress?.candidate;
  if(!candidate||candidate.bootId!==state.bootId||candidate.systemServer!==state.systemServer||
     !Number.isFinite(candidate.firstUptime)||!Number.isFinite(candidate.lastUptime)||state.uptimeMs<candidate.lastUptime)
   candidate={bootId:state.bootId,systemServer:state.systemServer,firstUptime:state.uptimeMs,lastUptime:state.uptimeMs};
  if(state.uptimeMs-candidate.firstUptime>=90000){
   check();this.writeOnce(file+'.result',{scope,recovered:true,bootId:state.bootId});check();return {recovered:true,prepared};
  }
  this.writeState(progressFile,{scope,candidate:{...candidate,lastUptime:state.uptimeMs}});check();return recovering;
 }
}
module.exports={ManagedFrameworkRecovery,currentBootGnssEvidence};
