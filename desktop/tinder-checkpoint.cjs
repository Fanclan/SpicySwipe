'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const Session=require('../shared/session');

const runId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
const documentId=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);
const check=(value,message)=>{if(!value)throw Error(message)};
const copy=value=>structuredClone(value);

function cardKey(value){
 if(typeof value!=='string'||value.length>2000)return false;
 try{
  const key=JSON.parse(value);
  return Array.isArray(key)&&((key.length===2&&key[0]==='id'&&typeof key[1]==='string'&&key[1])||
   (key.length===3&&key[0]==='profile'&&typeof key[1]==='string'&&key[1]&&typeof key[2]==='string'));
 }catch{return false}
}

function validate(checkpoint){
 check(checkpoint&&typeof checkpoint==='object'&&!Array.isArray(checkpoint),'Invalid Tinder checkpoint.');
 const {session,lastCard,pendingAction,nextFeedRefreshAt,intent,verifiedThroughCount}=checkpoint;
 check(session&&Number.isInteger(session.count)&&session.count>=0&&
  (session.config?.maxSwipes===null||session.count<=session.config?.maxSwipes)&&
  session.limit===session.config?.maxSwipes&&['running','paused','stopped'].includes(intent)&&
  (lastCard===null||cardKey(lastCard))&&Number.isFinite(nextFeedRefreshAt)&&nextFeedRefreshAt>=0&&
  Number.isInteger(verifiedThroughCount)&&verifiedThroughCount>=0&&verifiedThroughCount<=session.count,
  'Invalid Tinder checkpoint budget or identity.');
 const restored=new Session({});restored.restore(session);
 check(runId(session.runId)||(session.runId===null&&session.status==='idle'&&session.count===0),
  'Invalid Tinder checkpoint run.');
 if(pendingAction!==null){
  check(pendingAction&&['at,key,runId,stage','at,key,previousKey,runId,stage'].includes(Object.keys(pendingAction).sort().join(','))&&
   (!Object.hasOwn(pendingAction,'previousKey')||cardKey(pendingAction.previousKey)&&pendingAction.previousKey!==lastCard)&&
   pendingAction.runId===session.runId&&pendingAction.key===lastCard&&cardKey(pendingAction.key)&&
   ['reserved','issued','not-issued'].includes(pendingAction.stage)&&
   Number.isFinite(pendingAction.at)&&pendingAction.at>=0&&session.count>0,
   'Invalid Tinder pending action.');
 }
 return checkpoint;
}

class TinderCheckpoint{
 constructor(file){
  this.file=file;this.document=null;this.record=null;this.invalid=false;
  try{
   const record=JSON.parse(fs.readFileSync(file,'utf8'));
   check(record?.version===1&&Number.isSafeInteger(record.revision)&&record.revision>0,'Invalid Tinder checkpoint record.');
   validate(record.checkpoint);this.record=record;
  }catch(error){if(error.code!=='ENOENT')this.invalid=true}
 }
 usable(){check(!this.invalid,'Tinder checkpoint needs repair before continuing.')}
 get present(){return Boolean(this.record)||this.invalid}
 ticket(){this.usable();return {revision:this.record?.revision||0,checkpoint:this.record?copy(this.record.checkpoint):null}}
 attach(id){
  this.usable();check(documentId(id)&&(!this.document||this.document===id),'Tinder document ownership changed.');
  this.document=id;return this.ticket();
 }
 detach(){this.document=null}
 save(checkpoint){
  const record={version:1,revision:(this.record?.revision||0)+1,checkpoint:copy(checkpoint)};
  const directory=path.dirname(this.file),temp=this.file+'.'+randomUUID()+'.tmp';
  let fd;
  try{
   fs.mkdirSync(directory,{recursive:true,mode:0o700});fd=fs.openSync(temp,'wx',0o600);
   fs.writeFileSync(fd,JSON.stringify(record));fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
   fs.renameSync(temp,this.file);
   const dir=fs.openSync(directory,'r');try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}
   this.record=record;
  }catch{this.invalid=true;throw Error('Tinder checkpoint could not be saved. Its action remains protected.')}
  finally{if(fd!==undefined)fs.closeSync(fd);try{fs.rmSync(temp,{force:true})}catch{}}
  return this.ticket();
 }
 write(id,revision,kind,checkpoint){
  this.usable();check(id===this.document&&documentId(id),'Tinder document ownership changed.');
  check(revision===(this.record?.revision||0),'Tinder checkpoint revision changed.');
  const next=validate(checkpoint),before=this.record?.checkpoint;
  check(['start','reserve','retry','issued','verify','state'].includes(kind),'Unknown Tinder checkpoint operation.');
  if(!before){
   check(kind==='start'&&next.session.count===0&&next.verifiedThroughCount===0&&next.pendingAction===null&&next.lastCard===null,
    'A new Tinder checkpoint must start with an unused budget.');
   return this.save(next);
  }
  const old=before.session,current=next.session;
  if(kind==='start'&&old.runId!==current.runId){
   check(!before.pendingAction,'The previous Tinder action is pending.');
   const neverStarted=old.status==='idle'&&old.runId===null&&old.count===0&&old.endsAt===null;
   const deadlineReached=Number.isFinite(old.endsAt)&&old.endsAt<=Date.now();
   check((neverStarted||deadlineReached||before.intent==='stopped'||['complete','error'].includes(old.status))&&
    runId(current.runId)&&current.status==='running'&&next.intent==='running'&&current.count===0&&
    next.verifiedThroughCount===0&&next.pendingAction===null&&next.lastCard===null,'The previous Tinder run is still active.');
   return this.save(next);
  }
  check(current.runId===old.runId&&current.endsAt===old.endsAt&&isDeepStrictEqual(current.config,old.config),
   'Tinder checkpoint run or budget changed.');
  check(current.count===old.count+(kind==='reserve'?1:0),'Tinder checkpoint count changed.');
  check(next.verifiedThroughCount===(kind==='verify'?current.count:before.verifiedThroughCount),
   'Tinder verified progress changed.');
  if(kind==='reserve'||kind==='retry'){
   check(old.endsAt===null||old.endsAt>Date.now(),'The Tinder session deadline expired before reservation.');
   check(before.intent==='running'&&old.status==='running'&&next.intent==='running'&&current.status==='running'&&
    next.pendingAction?.stage==='reserved',
    'The Tinder reservation does not own this action.');
   if(kind==='retry'){
    // A pre-click cancellation still owns its original slot. A crash after a
    // reservation, or after input, must never be treated as a cancellation.
    const prior=before.pendingAction,key=JSON.parse(next.lastCard);
    check(prior?.stage==='not-issued'&&before.verifiedThroughCount===old.count-1&&
     next.pendingAction.previousKey===prior.previousKey&&next.pendingAction.at>prior.at&&
     key[0]===JSON.parse(prior.key)[0]&&(key[0]==='id'||key[2]),
     'Only a confirmed Tinder non-click can reuse its reservation.');
   }else{
    check(!before.pendingAction&&before.verifiedThroughCount===old.count&&next.lastCard!==before.lastCard&&
     (next.pendingAction.previousKey??null)===before.lastCard,'The Tinder reservation does not own this action.');
   }
  }else{
   if(kind==='issued'||kind==='verify')check(next.intent===before.intent,'Tinder control intent changed.');
   if(kind==='state'&&before.intent!=='running')check(next.intent!=='running','Only an explicit Start can change the Tinder control intent.');
   check(next.lastCard===before.lastCard,'Tinder last-card protection changed.');
   if(kind==='issued'){
    check(before.pendingAction?.stage==='reserved'&&['issued','not-issued'].includes(next.pendingAction?.stage)&&
     isDeepStrictEqual({...next.pendingAction,stage:'reserved'},before.pendingAction),'Tinder reservation changed before input acknowledgment.');
   }else if(kind==='verify'){
    check(before.pendingAction?.stage==='issued'&&next.pendingAction===null&&
     before.verifiedThroughCount===current.count-1,'Only a sequential issued Tinder action can be verified.');
   }else check(isDeepStrictEqual(next.pendingAction,before.pendingAction),'Tinder pending action changed.');
  }
  return this.save(next);
 }
 control(action){
  this.usable();check(['pause','stop'].includes(action),'Unknown Tinder control.');
  // Fence even a first Start whose write is still in flight. Keeping an idle
  // unused record is safer than allowing that old revision to revive the run.
  const checkpoint=this.record?copy(this.record.checkpoint):{
   session:new Session({}).checkpoint(),lastCard:null,pendingAction:null,nextFeedRefreshAt:0,
   verifiedThroughCount:0,intent:'stopped'
  },s=checkpoint.session;
  checkpoint.intent=action==='pause'?'paused':'stopped';
  if(action==='stop')s.status=s.phase='idle';
  else if(s.status==='running')s.status=s.phase='paused';
  s.nextActionAt=null;
  return this.save(checkpoint);
 }
}
module.exports=TinderCheckpoint;
