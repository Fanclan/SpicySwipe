'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const Session=require('../shared/session.js');
const Config=require('./mobile-config.cjs');
const {sameClippedPhoto,sameScrollPhoto,samePhotoFrame,overlapsPhotoPatch,profileOverlay,hasSourcePreviewProof,samePreviewSourceFrame,samePreviewPhoto,previewSourceOverlaysClear}=require('./mobile-vision.cjs');
// Keep comparison samples out of renderer snapshots, event streams and saved sessions.
const photoPatches = new WeakMap();
const scrollPhotos = new WeakMap();
const previewPhotos = new WeakMap();
const dismissibleBumbleScreens=new Set(['chatReminder','promoOffer','feedbackPrompt','matchNotice']);
const transientRead=new Set(['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT','ANDROID_DEVICE_UNAVAILABLE','ANDROID_FOREGROUND_UNAVAILABLE','COMMENT_FIELD_UNREADABLE','OCR_TIMEOUT','MOBILE_SCREEN_UNAVAILABLE','MOBILE_SCREEN_CHANGED','MOBILE_REVIEW_INTERRUPTED']);
// Fixed Android diagnostic labels only; never retain command arguments or messages.
const recoveryOperations=new Set(['device-list','avd-list','launcher-resolve','app-stop','app-launch','foreground-read','display-read',
 'screenshot','hierarchy-dump','hierarchy-read','hierarchy-cleanup','package-list','text-input','key-input','tap','swipe',
 'emulator-identity','emulator-stop','boot-status','health-check','android-command']);
const transientError=(message,code='MOBILE_REVIEW_INTERRUPTED')=>Object.assign(Error(message),{code});
const delay=(ms,signal)=>new Promise(resolve=>{const done=()=>{clearTimeout(timer);signal?.removeEventListener('abort',done);resolve()};const timer=setTimeout(done,ms);signal?.addEventListener('abort',done,{once:true});if(signal?.aborted)done()});
const hashDistance=(a,b)=>{if(!a||!b||a.length!==b.length)return Infinity;let n=0;for(let i=0;i<a.length;i++){let x=parseInt(a[i],16)^parseInt(b[i],16);while(x){n+=x&1;x>>=1}}return n};
const nameDigest=name=>createHash('sha256').update(name).digest('hex');
const photoFingerprint=value=>typeof value==='string'&&/^[a-f0-9]{16}$/.test(value);
const matchesFingerprint=(p,visual,tolerance=6)=>photoFingerprint(visual)&&[p.visual,p.visualSquare].some(v=>photoFingerprint(v)&&hashDistance(v,visual)<=tolerance);
const visibleFingerprint=(s,visual)=>s.photos?.some(p=>matchesFingerprint(p,visual));
function uniqueNativePrompt(card){
 if(card.kind!=='profile'||!card.identity||!card.name||card.controls?.skip?.label!=='Skip '+card.name)return null;
 const prompts=card.prompts||[];
 const actionable=prompts.filter(p=>p.key&&p.text&&p.like?.key&&p.like.label==='Like prompt');
 if(actionable.length!==1)return null;
 const target=actionable[0];
 return prompts.filter(p=>p.text===target.text).length===1?target:null;
}
function exactRejectedSource(card,hint){
 const photo=card.photos?.[0];
 return card.identity===hint.sourceIdentity&&card.controls?.skip?.label==='Skip '+card.name&&
  card.photos?.length===1&&photo.visual===hint.visual&&!photo.revealDirection&&['Like photo','Like photo prompt'].includes(photo.like?.label)&&
  photo.bounds?.width>0&&photo.bounds.width===photo.bounds.height;
}
function exactRejectedEntry(card,hint){
 return hint.entryIdentity!==hint.sourceIdentity&&card.identity===hint.entryIdentity&&
  card.controls?.skip?.label==='Skip '+card.name&&card.photos?.length===1&&
  photoFingerprint(hint.entryVisual)&&card.photos[0].visual===hint.entryVisual;
}
function sameSessionRun(session,runId,endsAt){
 if(endsAt!==session.endsAt)return false;
 if(runId!==undefined)return typeof runId==='string'&&runId.length>0&&runId===session.runId;
 // Only legacy timed receipts lack an ID. A new run can have the same numeric deadline.
 return Number.isFinite(endsAt)&&(!session.runId||session.runId==='legacy:'+endsAt);
}
const alternativeUnavailable=()=>transientError('The reviewed photo could not be verified. Waiting for another profile or a manual review.','MOBILE_ALTERNATE_UNAVAILABLE');
const promptMoveLimit=8;
function wheelLandmarks(frame){
 if(!frame?.ownerKey||!frame.chromeKey||!Array.isArray(frame.landmarks))return null;
 const points=new Map();
 for(const mark of frame.landmarks){
  if(!mark?.key||points.has(mark.key)||!['x','y','width','height'].every(k=>Number.isInteger(mark[k]))||mark.width<=0||mark.height<=0)return null;
  points.set(mark.key,mark);
 }
 return points.size>=2?points:null;
}
function wheelAdvanced(before,after,direction=1){
 if(!before||!after||before.ownerKey!==after.ownerKey||before.chromeKey!==after.chromeKey)return false;
 const a=wheelLandmarks(before),b=wheelLandmarks(after),offsets=[],rows=new Set();
 if(!a||!b)return false;
 for(const [key,start] of a){
  const end=b.get(key);if(!end)continue;
  if(start.x!==end.x||start.width!==end.width||start.height!==end.height)return false;
  offsets.push((start.y-end.y)*direction);rows.add(start.y);
 }
 return rows.size>=2&&Math.min(...offsets)>=4&&Math.max(...offsets)-Math.min(...offsets)<=2;
}
// Pixel changes alone cannot establish a new same-name Bumble profile.
const distinctBumbleProfile=(before,after)=>after.kind==='profile'&&Boolean(after.identity)&&after.identity!==before.identity&&after.name===before.name&&Boolean(before.profileDiscriminator)&&Boolean(after.profileDiscriminator)&&after.profileDiscriminator!==before.profileDiscriminator&&after.controls?.like?.direction==='right';
const anonymousBumbleFooter=s=>s?.kind==='profile'&&s.actionStrategy==='footer'&&!s.name&&!s.identity&&!s.footerScrollSurface&&
 /^[a-f0-9]{64}$/.test(s.bumbleWheelKey||'')&&Number.isInteger(s.bumbleWheelPoint?.x)&&Number.isInteger(s.bumbleWheelPoint?.y)&&
 !s.controls?.composer&&!s.controls?.sendLike&&!s.controls?.sendMessage&&!s.composerText?.trim();
class MobileController{
 constructor({android,service,platform,changed=()=>{},random=Math.random,wait=delay,readScreen,photoHashes,readEvidence,checkpointStore,recoverDevice,recoverAfterReboot,frameworkRecovery,isManagedPhone=()=>false}){
  if(!['hinge','bumble'].includes(platform))throw Error('Unknown mobile platform.');
  Object.assign(this,{android,service,platform,changed,random,wait,photoHashes,readEvidence,checkpointStore,recoverDevice,recoverAfterReboot,frameworkRecovery,isManagedPhone});this.readFailures=0;this.nextFeedRefreshAt=0;this.nextFeedRetryAt=0;this.nextHomeLaunchAt=0;this.loadingFeedRelaunched=false;this.binding=null;this.reservedCount=0;this.recoveryAttempts=0;this.readScreen=readScreen||require('./mobile-screen.cjs').readScreen;
  this.config=Config.normalize();this.screen=null;this.draft=null;this.selectedPhoto=null;this.selectedPrompt=null;this.queue=Promise.resolve();this.epoch=0;this.busy=false;this.loaded=false;this.loading=null;this.reviewContext=null;this.visible=true;this.lastAction=null;this.openerAttempts=new Set();this.openerArmed=false;this.watchPending=false;this.abort=new AbortController();
  this.resumeRevision=0;this.coldControl=null;this.verificationArmed=false;this.verificationTimer=null;this.verificationQueued=false;this.completionVerification=null;this.verificationProgress=null;
  this.verificationInstance=randomUUID();this.shuttingDown=false;this.freshVerificationStart=null;this.lastRecovery=null;
  this.session=new Session({random,wait,act:(c,valid,commit,sleep)=>this.enqueue(token=>this.sessionStep(c,valid,commit,sleep,token),{session:true}),changed:()=>this.notify()});
 }
 snapshot(){
  const offer=this.currentSkipOffer(),session=this.session.snapshot(),hasPendingAction=Boolean(this.lastAction);
  if(hasPendingAction)session.count=Math.max(session.count,this.reservedCount);
  const pendingAgeMs=hasPendingAction&&Number.isFinite(this.lastAction.createdAt)?Math.max(0,this.session.now()-this.lastAction.createdAt):null;
  const receipt=this.completionVerification;
  const verifiedCount=this.verificationProgress?.runId===session.runId?this.verificationProgress.count:null;
  const completionVerified=!this.storageError&&!hasPendingAction&&session.status==='complete'&&session.completionReason==='limit'&&
   Boolean(receipt&&receipt.runId===session.runId&&receipt.count===session.count&&receipt.limit===session.limit&&receipt.endsAt===session.endsAt&&session.count===session.limit&&verifiedCount===session.count);
  const verificationStatus=hasPendingAction?(pendingAgeMs>=120000?'stalled':'pending'):completionVerified?'verified':session.status==='complete'?'unverified':'none';
  let reason=this.reason||'';
  if(!this.storageError&&this.platform==='hinge'&&this.screen?.kind==='accountLimit')
   reason=this.screen.reason+(hasPendingAction?' The last recorded Like is still unconfirmed.':'');
  if(hasPendingAction&&['complete','error'].includes(session.status)){
   // A terminal worker can still own a slot reserved before native dispatch.
   session.count=Math.max(session.count,this.reservedCount);
   reason=this.storageError||session.error||reason||'The session ended. The final action is unconfirmed.';
  }else if(hasPendingAction&&!reason&&session.phase==='verifying previous action'){
   reason='The previous action is still being verified. No duplicate Like will be sent.';
  }
  if(hasPendingAction&&!reason)reason=this.screen?.reason||'The previous action is unconfirmed. Waiting for two matching observations of the next profile; no Like will be repeated.';
  if(!hasPendingAction&&!completionVerified&&session.status==='complete'&&!this.storageError)
   reason=verifiedCount===null?'This saved run has no verified action history. Its recorded count is preserved.':
    verifiedCount<session.count?'Some recorded actions remain unverified. The profile budget is exhausted; no replacement Likes will be sent.':reason;
  return {hasPendingAction,pendingActionToken:this.pendingActionToken(),pendingAgeMs,verificationStatus,completionVerified,verifiedCount,canResetCount:!this.busy&&this.resetCountReady(),pendingSkipOffer:offer?{token:offer.token,name:offer.name,expiresAt:offer.expiresAt}:null,platform:this.platform,resumeEpoch:this.resumeRevision,session,screen:this.screen,config:this.config,draft:this.draft,selectedPhoto:this.selectedPhoto,selectedPrompt:this.selectedPrompt||null,busy:this.busy,openerArmed:this.openerArmed,reason,lastRecovery:this.lastRecovery?{...this.lastRecovery}:null};
 }
 pendingActionToken(){return this.lastAction?createHash('sha256').update(JSON.stringify([this.verificationInstance,this.lastAction,this.binding])).digest('hex'):null}
 canRestoreVerification(){return this.loaded&&!this.shuttingDown&&this.verificationArmed&&!this.storageError&&Boolean(this.checkpointStore&&this.lastAction&&this.binding?.serial)&&
  this.session.status==='complete'&&(this.session.reachedProfileLimit()||this.session.timeExpired())&&(this.visible||this.config.swipe.allowBackground)}
 canVerifyAutomatically(){return this.canRestoreVerification()&&this.binding.serial===this.android.serial}
 async restoreVerification(){
  await this.load();if(!this.canRestoreVerification())return null;
  const s=this.snapshot();return {binding:{...this.binding},expectedRunId:s.session.runId,expectedCount:s.session.count,expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken};
 }
 async activateVerification(candidate){
  if(!this.canRestoreVerification()||!isDeepStrictEqual(candidate?.binding,this.binding))throw Error('Saved verification device binding changed.');
  this.assertVerification(candidate);
  return this.enqueue(async t=>{
   this.assertVerification(candidate);if(!this.canRestoreVerification())throw Error('Saved verification intent changed.');
   const identity=await this.android.deviceIdentity();this.assert(t);this.assertVerification(candidate);
   if(identity.serial!==this.binding.serial||(identity.avd||null)!==(this.binding.avd||null))throw Error('Saved verification device binding changed.');
   this.scheduleVerification();
  });
 }
 shutdown(){
  if(this.shuttingDown)return;
  const terminal=this.lastAction&&(this.session.reachedProfileLimit(this.reservedCount)||this.session.timeExpired());
  this.verificationArmed=this.verificationArmed&&Boolean(terminal);this.shuttingDown=true;
  clearTimeout(this.verificationTimer);this.verificationTimer=null;this.epoch++;this.invalidateResume();
  this.abort.abort();this.abort=new AbortController();this.android.cancelInput();this.openerArmed=false;
  this.session.pause();this.notify();
 }
 scheduleVerification(){
  if(!this.canVerifyAutomatically()){clearTimeout(this.verificationTimer);this.verificationTimer=null;return}
  if(this.verificationTimer||this.verificationQueued)return;
  this.verificationTimer=setTimeout(async()=>{
   this.verificationTimer=null;
   if(!this.canVerifyAutomatically())return;
   if(this.busy){this.scheduleVerification();return}
   this.verificationQueued=true;
   const s=this.snapshot(),data={expectedRunId:s.session.runId,expectedCount:s.session.count,expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken};
   try{await this.request('verifyPending',data)}catch(error){if(!this.storageError&&this.canVerifyAutomatically())this.reason='Final action verification is waiting for the original phone and a supported screen.';}
   finally{this.verificationQueued=false;this.scheduleVerification()}
  },30000);this.verificationTimer.unref?.();
 }
 assertVerification(data){
  const s=this.session;
  if(!data||typeof data.expectedRunId!=='string'||!data.expectedRunId||!Number.isSafeInteger(data.expectedCount)||
   !Number.isSafeInteger(data.expectedResumeEpoch)||typeof data.pendingActionToken!=='string'||
   !['paused','complete','error'].includes(s.status)||!this.lastAction||!this.loaded||this.shuttingDown||!this.checkpointStore||this.storageError||this.draft||
   !this.binding?.serial||this.binding.serial!==this.android.serial||data.expectedRunId!==s.runId||data.expectedCount!==Math.max(s.count,this.reservedCount)||
   data.expectedResumeEpoch!==this.resumeRevision||data.pendingActionToken!==this.pendingActionToken())
   throw Error('The observed pending action changed. Read the current verification receipt before checking it.');
 }
 async verifyPending(data,t){
  this.assertVerification(data);this.session.count=Math.max(this.session.count,this.reservedCount);this.persist();
  const pending=this.lastAction,epoch=this.session.epoch;
  const scope=()=>JSON.stringify([this.session.runId,this.session.count,this.session.endsAt,this.session.status,this.session.config,this.config,this.binding,
   {...pending,refreshAttempted:undefined}]);const expected=scope();
  const owned=()=>this.session.epoch===epoch&&this.resumeRevision===data.expectedResumeEpoch&&this.lastAction===pending&&scope()===expected&&!this.storageError&&!this.draft;
  let resolved;
  try{
   if(await this.recoverManagedFramework(t,owned,null,{continuation:true}))return this.snapshot();
   await this.consent(t);this.assert(t,owned);await this.verifyBinding(t);this.assert(t,owned);
   resolved=await this.reconcilePending(pending,t,owned,true);this.assert(t);
  }catch(error){
   if(['MOBILE_STORAGE_FAILURE','MOBILE_DEVICE_CHANGED'].includes(error.code)||this.storageError)throw error;
   this.assert(t,owned);this.recordReadFailure(error);
   if(this.canVerifyAutomatically()&&await this.recoverManagedFramework(t,owned,error))return this.snapshot();
   throw error;
  }
  this.reason=resolved?'Previous action transition verified.':this.lastAction?.confirmation?.issued===false?
   'A required confirmation remains unacknowledged. No confirmation was retried.':this.screen?.reason||'The previous action is still unconfirmed. Two matching transition observations are required; no Like was repeated.';
  this.persist();return this.snapshot();
 }
 markActionIssued(action=this.lastAction){if(action&&this.lastAction===action){action.issued=true;this.persist()}}
 observeRequiredConfirmation(screen){
  const action=this.lastAction;if(!action||!screen)return false;
  const required=this.platform==='hinge'?screen.kind==='likeOffer':screen.kind==='swipeConfirm'&&
   screen.swipeDirection===(action.kind==='like'?'right':action.kind==='pass'?'left':null);
  if(!required)return false;
  // A directly submitted Like-offer control is already the guarded input. An
  // additional offer discovered later must be recorded before any future proof.
  if(screen.kind==='likeOffer'&&action.offerKey===screen.screenKey&&!action.confirmation)return true;
  if(action.confirmation?.screenKey!==screen.screenKey){
   action.confirmation={screenKey:screen.screenKey,issued:false};
   if(screen.kind==='likeOffer')action.offerKey=screen.screenKey;
   this.persist();
  }
  return true;
 }
 async confirmPendingAction(expected,control,t,valid){
  const action=this.lastAction;if(!action)throw Error('The pending confirmation changed.');
  const confirmation={screenKey:expected.screenKey,issued:false};
  if(expected.kind==='likeOffer')action.offerKey=expected.screenKey;
  action.confirmation=confirmation;this.persist();
  const owned=()=>valid()&&this.lastAction===action&&action.confirmation===confirmation;
  await this.fresh(expected,t,owned);this.assert(t,owned);
  const onIssued=()=>{if(!confirmation.issued){confirmation.issued=true;this.persist()}};
  await this.android.tapControl(control.bounds,()=>{try{this.assert(t,owned);return true}catch{return false}},onIssued);onIssued();this.assert(t,owned);
 }
 resolvePending(){
  const action=this.lastAction,previous=this.completionVerification,progress=this.verificationProgress,loading=this.loadingFeedRelaunched;
  if(!action)return;
  const s=this.session;
  const acknowledged=action.issued===true&&(!action.confirmation||action.confirmation.issued===true)&&action.runId===s.runId&&action.count===this.reservedCount&&action.sessionEndsAt===s.endsAt;
  if(acknowledged&&progress?.runId===s.runId&&action.count===progress.count+1)this.verificationProgress={runId:s.runId,count:action.count};
  this.completionVerification=acknowledged&&this.verificationProgress?.runId===s.runId&&this.verificationProgress.count===this.reservedCount&&this.reservedCount===s.config.maxSwipes?
   {runId:s.runId,count:this.reservedCount,limit:s.config.maxSwipes,endsAt:s.endsAt,verifiedAt:this.session.now()}:null;
  this.lastAction=null;this.loadingFeedRelaunched=false;
  try{this.persist()}catch(error){this.lastAction=action;this.completionVerification=previous;this.verificationProgress=progress;this.loadingFeedRelaunched=loading;throw error}
 }
 resetCountReady(){
  const {session,binding}=this;
  return ['hinge','bumble'].includes(this.platform)&&this.loaded&&typeof this.checkpointStore?.read==='function'&&typeof this.checkpointStore?.write==='function'&&
   !this.storageError&&!this.draft&&['idle','paused','error','complete'].includes(session.status)&&
   typeof session.runId==='string'&&Boolean(session.runId.trim())&&Number.isSafeInteger(session.count)&&session.count>0&&
   this.reservedCount===session.count&&typeof binding?.serial==='string'&&Boolean(binding.serial)&&binding.serial===this.android.serial;
 }
 assertResetCount(data,queued=false){
  if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.expectedRunId!=='string'||!data.expectedRunId.trim()||
   !Number.isSafeInteger(data.expectedCount)||data.expectedCount<1||!Number.isSafeInteger(data.expectedResumeEpoch)||data.expectedResumeEpoch<0)
   throw Error('A counter reset requires the observed run, count, and revision.');
  if((!queued&&this.busy)||!this.resetCountReady()||data.expectedRunId!==this.session.runId||
   data.expectedCount!==this.session.count||data.expectedResumeEpoch!==this.resumeRevision)
   throw Error('The observed session changed or cannot safely reset. Read its current status before resetting.');
 }
 resetCount(data,t){
  this.assert(t);this.assertResetCount(data,true);
  const candidate=this.checkpoint(),fresh=new Session({});
  fresh.restore({...candidate.session,status:'idle',count:0,runId:null,endsAt:null,config:{...this.config.swipe},
   nextBreakAt:this.config.swipe.breakEvery,breakUntil:null,completionReason:''});
  candidate.session=fresh.checkpoint();
  // An explicit new run retires an unsent review, including its spent browsing
  // allowances. A dispatched action has its separate pendingAction guard.
  delete candidate.rejectedPhoto;
  candidate.completionVerification=null;candidate.verificationProgress=null;candidate.verificationArmed=false;
  // Commit the new counter before adopting it. A failed write leaves the old
  // run and its pending action intact; resetting never authorizes another input.
  try{this.checkpointStore.write(candidate)}catch(error){
   this.storageError=error.message;this.reason=error.message;throw Object.assign(error,{code:'MOBILE_STORAGE_FAILURE'});
  }
  this.session.restore(candidate.session);this.reservedCount=0;this.rejectedPhoto=null;this.completionVerification=null;this.verificationProgress=null;this.verificationArmed=false;
  this.epoch++;this.invalidateResume();this.abort.abort();this.abort=new AbortController();
  this.openerArmed=false;this.skipOffer=null;this.selectedPhoto=null;this.selectedPrompt=null;this.reviewContext=null;this.heldPromptRefresh=null;
  this.reason=this.lastAction?'Counter reset. The earlier action is still unconfirmed and will not be repeated.':'Counter reset. Start a new session when ready.';
  return this.snapshot();
 }
 checkpoint(){const session=this.session.checkpoint();session.count=Math.max(session.count,this.reservedCount);return {version:1,platform:this.platform,session,config:this.config,binding:this.binding,pendingAction:this.lastAction,completionVerification:this.completionVerification,verificationProgress:this.verificationProgress,verificationArmed:this.verificationArmed,...(this.bumbleViewerBack?.runId===session.runId?{bumbleViewerBack:this.bumbleViewerBack}:{}),...(this.rejectedPhoto?{rejectedPhoto:this.rejectedPhoto}:{}),recoveryAttempts:this.recoveryAttempts,nextFeedRefreshAt:this.nextFeedRefreshAt||0,nextFeedRetryAt:this.nextFeedRetryAt||0,nextHomeLaunchAt:this.nextHomeLaunchAt,loadingFeedRelaunched:this.loadingFeedRelaunched}}
 persist(){if(this.loaded&&this.checkpointStore){try{this.checkpointStore.write(this.checkpoint())}catch(error){this.storageError=error.message;throw Object.assign(error,{code:'MOBILE_STORAGE_FAILURE'})}}}
 notify(){
  // Session.start publishes synchronously before its first await. The new UUID
  // and empty verification ledger must enter storage in that same first record.
  if(this.freshVerificationStart&&this.session.runId!==this.freshVerificationStart.previousRunId&&this.session.count===0&&this.session.status==='running'){
   this.verificationProgress={runId:this.session.runId,count:0};this.completionVerification=null;
  }
  try{this.persist()}catch(error){this.storageError=error.message;this.reason=error.message;if(this.session.status==='running'){this.session.epoch++;this.session.status='error';this.session.phase='error';this.session.error=error.message;this.session.controller?.abort()}}
  this.changed(this.snapshot());
  this.scheduleVerification();
 }
 reserveAction(action,increment=1){
  this.rejectedPhoto=null;this.skipOffer=null;this.lastAction=action;
  if(this.session.status==='running')this.reservedCount=Math.max(this.session.count,this.reservedCount)+increment;
  action.createdAt=this.session.now();this.completionVerification=null;
  if(this.session.status==='running')Object.assign(action,{...(this.session.runId?{runId:this.session.runId}:{}),sessionEndsAt:this.session.endsAt,count:this.reservedCount});
  this.persist();
 }
 async verifyBinding(t){
  const binding=this.android.deviceIdentity?await this.android.deviceIdentity():{serial:t.serial};this.assert(t);
  if(this.binding&&(this.binding.avd?this.binding.avd!==binding.avd:this.binding.serial!==binding.serial))throw transientError('Saved session belongs to another device. Reconnect its original device before resuming.','MOBILE_DEVICE_CHANGED');
  this.binding=binding;this.persist();
 }
 restoreCheckpoint(saved){
  if(!saved)return;
  const viewer=saved.bumbleViewerBack;
  if(viewer&&(this.platform!=='bumble'||Object.keys(viewer).sort().join(',')!=='count,key,runId'||
    viewer.runId!==saved.session?.runId||typeof viewer.runId!=='string'||!viewer.runId||
    !Number.isSafeInteger(viewer.count)||viewer.count<0||viewer.count>saved.session.count||!/^[a-f0-9]{64}$/.test(viewer.key)))
   throw Error('Invalid Bumble viewer recovery receipt.');
  if(saved.verificationArmed!==undefined&&typeof saved.verificationArmed!=='boolean')throw Error('Invalid verification intent.');
  const receipt=saved.completionVerification;
  const progress=saved.verificationProgress;
  if(progress&&(typeof progress.runId!=='string'||!progress.runId||progress.runId!==saved.session?.runId||!Number.isSafeInteger(progress.count)||progress.count<0||progress.count>saved.session?.count))throw Error('Invalid verified progress.');
  if(receipt&&(!receipt.runId||!Number.isSafeInteger(receipt.count)||receipt.count<1||receipt.limit!==receipt.count||
   !(receipt.endsAt===null||Number.isFinite(receipt.endsAt))||!Number.isFinite(receipt.verifiedAt)))throw Error('Invalid completion verification receipt.');
  if(saved.pendingAction?.createdAt!==undefined&&(!Number.isFinite(saved.pendingAction.createdAt)||saved.pendingAction.createdAt<0))throw Error('Invalid pending action timestamp.');
  const confirmation=saved.pendingAction?.confirmation;
  if(confirmation&&(typeof confirmation.screenKey!=='string'||!confirmation.screenKey||typeof confirmation.issued!=='boolean'))throw Error('Invalid pending action confirmation.');
  if(saved.nextHomeLaunchAt!==undefined&&(!Number.isFinite(saved.nextHomeLaunchAt)||saved.nextHomeLaunchAt<0))throw Error('Mobile checkpoint is invalid. Repair it before starting.');
  if((saved.nextFeedRetryAt!==undefined&&(!Number.isFinite(saved.nextFeedRetryAt)||saved.nextFeedRetryAt<0))||(saved.nextFeedRefreshAt!==undefined&&(!Number.isFinite(saved.nextFeedRefreshAt)||saved.nextFeedRefreshAt<0))||saved.version!==1||saved.platform!==this.platform||!saved.session||!saved.config||!(saved.binding===null||(typeof saved.binding?.serial==='string'&&(!saved.binding.avd||typeof saved.binding.avd==='string')))||!Number.isInteger(saved.recoveryAttempts)||saved.recoveryAttempts<0||saved.recoveryAttempts>1||!(saved.pendingAction===null||(typeof saved.pendingAction?.identity==='string'&&typeof saved.pendingAction?.name==='string')))throw Error('Mobile checkpoint is invalid. Repair it before starting.');
  if(saved.loadingFeedRelaunched!==undefined&&typeof saved.loadingFeedRelaunched!=='boolean')throw Error('Mobile checkpoint is invalid. Repair it before starting.');
  const hint=saved.rejectedPhoto;
  if(hint&&(!/^[0-9a-f]{64}$/.test(hint.nameDigest)||!photoFingerprint(hint.visual)||!(hint.entryVisual===null||photoFingerprint(hint.entryVisual))||
    ![hint.sourceIdentity,hint.entryIdentity,hint.serial].every(v=>typeof v==='string'&&v.length>0)||
    !(hint.heldIdentity===null||typeof hint.heldIdentity==='string')||!(hint.heldRevision===null||typeof hint.heldRevision==='string')||!(hint.avd===null||typeof hint.avd==='string')||
    (hint.promptScan!==undefined&&!['moving','spent'].includes(hint.promptScan))||
    (hint.promptMovesRemaining!==undefined&&(!hint.promptScan||!Number.isInteger(hint.promptMovesRemaining)||hint.promptMovesRemaining<0||hint.promptMovesRemaining>promptMoveLimit))||
    (hint.entryPromptScan!==undefined&&(hint.entryPromptScan!==true||!hint.runId||!hint.attempted||!hint.promptScan||hint.promptMovesRemaining===undefined))||
    typeof hint.attempted!=='boolean'||(hint.runId!==undefined&&!(typeof hint.runId==='string'&&hint.runId.length>0))||
    !(Number.isFinite(hint.endsAt)||(hint.endsAt===null&&hint.runId))||!Number.isInteger(hint.count)||hint.count<0))throw Error('Invalid rejected photo checkpoint.');
  if(hint?.promptRecovery!==undefined){
   const r=hint.promptRecovery;
   if(!r||!hint.runId||!hint.attempted||hint.promptScan!=='spent'||hint.promptMovesRemaining!==0||
      !/^[a-f0-9]{64}$/.test(r.chromeKey)||typeof r.opened!=='boolean'||(r.bound!==undefined&&r.bound!==true)||
      (r.candidate!==undefined&&!/^[a-f0-9]{64}$/.test(r.candidate))||(r.opened&&!r.candidate))throw Error('Invalid rejected photo prompt recovery.');
   const continuation=r.continuation;
   if(continuation!==undefined&&(!continuation||Object.keys(continuation).sort().join(',')!=='remaining,sourceRevision,state'||
      typeof continuation.sourceRevision!=='string'||!continuation.sourceRevision||!['moving','spent'].includes(continuation.state)||
      !Number.isInteger(continuation.remaining)||continuation.remaining<0||continuation.remaining>6))
    throw Error('Invalid rejected photo continuation.');
  }
  if(hint?.backtrack!==undefined){
   const r=hint.backtrack;
   if(!r||!hint.runId||!hint.attempted||hint.promptScan!=='spent'||hint.promptMovesRemaining!==0||
      Object.keys(r).sort().join(',')!=='chromeKey,originRevision,remaining,state'||
      typeof r.originRevision!=='string'||!r.originRevision||!/^[a-f0-9]{64}$/.test(r.chromeKey)||
      !['ready','moving','spent'].includes(r.state)||!Number.isInteger(r.remaining)||r.remaining<0||r.remaining>=promptMoveLimit||
      (r.state==='ready'&&r.remaining===0))
    throw Error('Invalid rejected photo backtrack.');
  }
  if(hint?.previewVerification!==undefined){
   const r=hint.previewVerification;
   if(!r||!hint.runId||!hint.attempted||hint.promptScan!=='spent'||hint.promptMovesRemaining!==0||hint.entryPromptScan!==true||
      Object.keys(r).sort().join(',')!=='chromeKey,sourceRevision,version'||r.version!==1||
      typeof r.sourceRevision!=='string'||!r.sourceRevision||!/^[a-f0-9]{64}$/.test(r.chromeKey))
    throw Error('Invalid rejected photo preview verification.');
  }
  this.rejectedPhoto=hint||null;this.heldPromptRefresh=null;
  this.bumbleViewerBack=viewer||null;
  this.session.restore(saved.session);this.config=Config.normalize(saved.config);this.binding=saved.binding;this.lastAction=saved.pendingAction;this.reservedCount=this.session.count;this.recoveryAttempts=saved.recoveryAttempts;this.nextFeedRefreshAt=saved.nextFeedRefreshAt||0;this.nextFeedRetryAt=saved.nextFeedRetryAt||0;
  this.loadingFeedRelaunched=saved.loadingFeedRelaunched??false;
  this.nextHomeLaunchAt=saved.nextHomeLaunchAt??0;
  this.completionVerification=receipt||null;this.verificationProgress=progress||null;this.verificationArmed=saved.verificationArmed===true;
  this.reason=this.lastAction?'An earlier action is uncertain. It will not be repeated.':this.session.status==='paused'?'Saved progress restored. Resume to revalidate the device and continue with the original limits.':'';
 }
 token(){return {epoch:this.epoch,serial:this.android.serial,inputEpoch:this.android.inputEpoch,signal:this.abort.signal}}
 assert(t,valid=()=>true){if(t.epoch!==this.epoch||t.serial!==this.android.serial||t.inputEpoch!==this.android.inputEpoch||!t.serial||t.signal.aborted||!valid())throw Error('Mobile action canceled: device, screen ownership, or session changed.');}
 invalidateResume(){this.resumeRevision++}
 invalidate(reason='Mobile context changed',{stop=false}={}){if(!this.loaded)this.coldControl={stop:stop||this.coldControl?.stop===true,reason};this.openerArmed=false;this.verificationArmed=false;this.epoch++;this.invalidateResume();this.abort.abort();this.abort=new AbortController();this.android.cancelInput();stop?this.session.stop():this.session.pause();this.draft=null;this.selectedPhoto=null;this.selectedPrompt=null;this.reviewContext=null;this.screen=null;this.reason=reason;this.notify()}
 drain(){return this.queue.catch(()=>{})}
 // Startup preparation and its diagnostic reads share the native work lane.
 prepareManaged(prepare,current){
  const epoch=this.epoch,owned=()=>epoch===this.epoch&&!this.shuttingDown&&current();
  const job=this.queue.then(async()=>{
   if(!owned())throw Error('Managed phone preparation canceled.');await this.load();
   if(!owned())throw Error('Managed phone preparation canceled.');this.busy=true;this.notify();
   try{
    if(this.android.serial){
     const pending=await this.recoverManagedFramework(this.token(),owned,null,{startup:true,continuation:true});
     if(pending)return pending.prepared||{ready:false,phase:pending.recovering?'booting':'attention',detail:this.reason,serial:this.android.serial,needsInstall:false};
    }
    let result,error;
    try{result=await prepare(owned)}catch(e){error=e;}
    if(!owned())throw Error('Managed phone preparation canceled.');
    if(error&&!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT','ANDROID_DEVICE_UNAVAILABLE'].includes(error.code))throw error;
    if(this.android.serial){
     if(error)this.recordReadFailure(error);
     const recovered=await this.recoverManagedFramework(this.token(),owned,error,{startup:true,continuation:result?.ready===true});
     if(recovered)return recovered.prepared||{ready:false,phase:recovered.recovering?'booting':'attention',detail:this.reason,serial:this.android.serial,needsInstall:false};
    }
    if(error)throw error;return result;
   }finally{this.busy=false;this.notify()}
  });this.queue=job.catch(()=>{});return job;
 }
 recordReadFailure(error){
  if(!transientRead.has(error?.code))return;
  const at=this.session.now(),operation=error.diagnostics?.operation;
  if(Number.isFinite(at)&&at>=0)this.lastRecovery={at,code:error.code,...(recoveryOperations.has(operation)?{operation}:{})};
 }
 async recoverManagedFramework(t,valid,error,{startup=false,continuation=false}={}){
  if(!this.frameworkRecovery||!this.loaded||!this.checkpointStore||this.storageError||this.draft||
     (!startup&&(!this.isManagedPhone(this.binding)||(!continuation&&!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT','ANDROID_DEVICE_UNAVAILABLE','ANDROID_FOREGROUND_UNAVAILABLE'].includes(error?.code)))))return null;
  this.assert(t,valid);this.persist();const checkpoint=structuredClone(this.checkpoint()),expected=JSON.stringify(checkpoint);
  const current=()=>{try{this.assert(t,valid);return !this.storageError&&!this.draft&&JSON.stringify(this.checkpoint())===expected}catch{return false}};
  const result=await this.frameworkRecovery({checkpoint,current,getCheckpoint:()=>this.checkpoint(),wait:ms=>this.wait(ms,t.signal),diagnose:!continuation});
  this.assert(t,current);
  if(result?.recovered){
   this.screen=null;this.reviewContext=null;this.selectedPhoto=null;this.selectedPrompt=null;this.skipOffer=null;
   this.reason='Android recovered. Verifying the existing profile action before continuing.';return result;
  }
  if(result?.attention){
   this.reason=result.reason;this.verificationArmed=false;this.openerArmed=false;this.session.pause();this.notify();return result;
  }
  if(result?.recovering){this.reason=result.reason;return result;}
  return null;
 }
 async requireFrameworkReady(t,valid=()=>true){
  const state=await this.recoverManagedFramework(t,valid,null,{startup:true,continuation:true});
  if(state&&!state.recovered)throw Error(this.reason||'Android framework recovery is still in progress.');
 }
 enqueue(fn,{session=false,alreadyRunning,editsPaused=false}={}){
  // An edit supersedes a pending resume immediately. Its completion also invalidates reads made while it was pending.
  const invalidateObservation=editsPaused&&this.session.status!=='running';
  if(invalidateObservation)this.invalidateResume();
  const t=this.token();
  const job=this.queue.then(async()=>{
   this.assert(t);
   if(alreadyRunning?.())return this.snapshot();
   this.busy=true;this.notify();
   let result;
   try{result=await fn(t)}finally{if(invalidateObservation)this.invalidateResume();this.busy=false;this.notify()}
   return session?result:this.snapshot();
  });
  this.queue=job.catch(()=>{});return job;
 }
 async refreshEmpty(s,t,valid){
  this.assert(t,valid);if(s.kind!=='empty')return s;
  return this.refreshKnownFeed(s,t,valid);
 }
 async refreshKnownFeed(s,t,valid,held=null,refreshOnly=false,terminal=null){
  this.assert(t,valid);
  const loading=s.kind==='feedLoading'&&this.platform==='hinge'&&(this.session.status==='running'||terminal?.())&&this.isManagedPhone(this.binding)&&!this.draft;
  const heldScreen=card=>this.exhaustedReview(t)===held&&(refreshOnly?this.refreshOnlyHeldScreen(card,held,t):this.heldInventoryScreen(card,held));
  const unidentifiedPhoto=this.refreshablePhotoForm(s);
  const supported=held?heldScreen(s):loading||s.kind==='empty'||this.resumableLike(s)||unidentifiedPhoto;
  if(!supported)throw transientError('Cannot reopen the feed from this screen.');
  if(!loading&&this.lastAction)throw Error('An uncertain pending action must be resolved before refreshing the feed.');
  if(this.session.now()<(this.nextFeedRefreshAt||0))return s;
  const revalidate=async()=>{
   if(refreshOnly){await this.consent(t);this.assert(t,valid);}
   const current=await this.fresh(s,t,valid);this.assert(t,valid);
   if(unidentifiedPhoto&&!this.refreshablePhotoForm(current))throw transientError('The blank photo form changed before refresh.','MOBILE_SCREEN_CHANGED');
   if(loading&&this.observedForeground!=='co.hinge.app')throw transientError('Discover left the foreground before refresh.','MOBILE_SCREEN_CHANGED');
   if(held&&(!heldScreen(current)||(refreshOnly&&current.recoveryChromeKey!==s.recoveryChromeKey)))throw transientError('The held Discover profile changed before refresh.','MOBILE_SCREEN_CHANGED');
   if(terminal){await this.consent(t);this.assert(t,valid);}
  };
  await this.verifyBinding(t);await revalidate();
  // Reserve the cooldown durably before relaunch, including failed or interrupted attempts.
  this.nextFeedRefreshAt=this.session.now()+300000;this.persist();
  if(refreshOnly)this.heldPromptRefresh=null;
  this.reviewContext=null;this.selectedPhoto=null;this.draft=null;this.screen=null;
  if(this.session.status==='running')this.session.phase='refreshing feed';this.notify();this.assert(t,valid);
  // A failed launcher lookup costs the cooldown only. Once force-stop can have run,
  // a lost acknowledgement must not re-arm a blank-feed refresh with a pending action.
  const beforeStop=loading||held||unidentifiedPhoto||s.kind==='empty'?async()=>{
   if(held||loading||unidentifiedPhoto)await this.verifyBinding(t);
   await revalidate();
   if(loading){this.loadingFeedRelaunched=true;this.persist()}
  }:undefined;
  await this.android.refreshFeed(this.platform,()=>{try{this.assert(t,valid);return true}catch{return false}},ms=>this.wait(ms,t.signal),beforeStop);
  this.assert(t,valid);
  // Unlike a cooldown reservation, this receipt follows an acknowledged native relaunch.
  if(held&&!refreshOnly)this.heldPromptRefresh={hint:held,epoch:this.session.epoch,until:this.nextFeedRefreshAt};
  for(let i=0;i<6;i++){
   await this.pauseFor(1000,t);this.assert(t,valid);s=await this.read(t);this.assert(t,valid);
   if(s.kind!=='blocked'){
    // A drifted endpoint permits inventory refresh only. It cannot grant another
    // review unless the relaunch independently returns a strictly recorded card.
    const known=card=>this.heldInventoryScreen(card,held)&&(exactRejectedSource(card,held)||exactRejectedEntry(card,held));
    if(refreshOnly&&known(s)){
     await this.consent(t);await this.verifyBinding(t);const current=await this.fresh(s,t,valid);this.assert(t,valid);
     await this.consent(t);this.assert(t,valid);
     if(this.refreshOnlyHeldOwner(held,t)&&known(current)&&this.session.now()<this.nextFeedRefreshAt)
      this.heldPromptRefresh={hint:held,epoch:this.session.epoch,until:this.nextFeedRefreshAt};
     return current;
    }
    return s;
   }
  }
  return s;
 }
 exhaustedReview(t){
  const h=this.scopedPhotoRejection(t),s=this.session;
  return this.platform==='hinge'&&h?.attempted&&h.promptScan==='spent'&&h.promptMovesRemaining===0&&h.heldRevision&&
   s.status==='running'&&!s.timeExpired()&&s.count===this.reservedCount&&!s.reachedProfileLimit()&&
   this.config.mode==='like'&&this.config.swipe.likeRatio===1&&s.config.likeRatio===1&&
   !(s.config.breaksEnabled&&(s.breakUntil||s.count>=s.nextBreakAt))&&this.binding?.serial===t.serial&&
   !this.draft&&!this.lastAction&&!this.storageError&&this.checkpointStore&&this.android.deviceIdentity&&this.android.refreshFeed?h:null;
 }
 heldInventoryScreen(s,hint){
  if(this.observedForeground!=='co.hinge.app'||s.platform!=='hinge'||s.kind!=='profile'||!s.screenKey||!s.name||nameDigest(s.name)!==hint.nameDigest||
     s.controls?.composer||s.controls?.sendLike||s.composerText?.trim())return false;
  // The parser derives both names from one native named Skip under selected Discover.
  // On an unidentified poll it intentionally exposes no actionable Skip.
  const named=s.controls?.skip?.label==='Skip '+s.name||(!s.identity&&!s.controls?.skip&&s.context?.name===s.name);
  return (named&&s.screenKey===hint.heldRevision&&hint.heldIdentity===(s.identity||null))||exactRejectedSource(s,hint)||exactRejectedEntry(s,hint);
 }
 refreshOnlyHeldOwner(hint,t){
  return Boolean(hint?.runId&&this.exhaustedReview(t)===hint&&this.binding?.avd&&this.isManagedPhone(this.binding)&&
   this.config.swipe.allowBackground&&this.session.config.allowBackground&&!this.config.autoOpeners&&!this.config.autoSend);
 }
 heldPhotoSource(s,hint){
  const photo=s.photos?.[0],like=photo?.like,area=photo?.bounds;
  return this.observedForeground==='co.hinge.app'&&s.platform==='hinge'&&s.kind==='profile'&&Boolean(s.screenKey&&s.name&&hint.heldIdentity)&&
   s.identity===hint.heldIdentity&&nameDigest(s.name)===hint.nameDigest&&s.controls?.skip?.label==='Skip '+s.name&&
   /^[a-f0-9]{64}$/.test(s.recoveryChromeKey||'')&&s.recoveryChromeKey===hint.promptRecovery?.chromeKey&&
   s.photos?.length===1&&!s.prompts?.length&&photoFingerprint(photo.visual)&&matchesFingerprint(photo,hint.visual,1)&&
   !photo.revealDirection&&area?.width>=160&&area.height===area.width&&isDeepStrictEqual(s.reviewScrollSurface,area)&&
   ['Like photo','Like photo prompt'].includes(like?.label)&&isDeepStrictEqual(s.controls.like,like)&&
   !s.controls.composer&&!s.controls.comment&&!s.controls.sendLike&&!s.controls.sendMessage&&!s.composerText?.trim();
 }
 refreshOnlyHeldScreen(s,hint,t){
  return this.refreshOnlyHeldOwner(hint,t)&&this.observedForeground==='co.hinge.app'&&s.platform==='hinge'&&s.kind==='profile'&&
   Boolean(s.screenKey&&s.name&&hint.heldIdentity)&&s.identity===hint.heldIdentity&&nameDigest(s.name)===hint.nameDigest&&
   /^[a-f0-9]{64}$/.test(s.recoveryChromeKey||'')&&s.controls?.skip?.label==='Skip '+s.name&&
   s.photos?.length===1&&photoFingerprint(s.photos[0].visual)&&!s.prompts?.length&&
   ((!s.photos[0].like&&!s.controls?.like)||this.heldPhotoSource(s,hint))&&!s.controls?.sendLike&&
   !s.controls?.composer&&!s.composerText?.trim();
 }
 async checkHeldInventory(s,hint,t,valid,sleep,refreshOnly=false){
  const waiting={retryAfter:30000,phase:'waiting for another profile'},epoch=this.session.epoch;
  const settings=refreshOnly?JSON.stringify([this.config,this.session.config]):null;
  const owned=()=>valid()&&this.session.epoch===epoch&&this.exhaustedReview(t)===hint&&
   (!refreshOnly||(this.refreshOnlyHeldOwner(hint,t)&&JSON.stringify([this.config,this.session.config])===settings));
  if(this.session.now()<this.nextFeedRefreshAt||!await sleep(30000,waiting.phase))return waiting;
  this.assert(t,owned);await this.consent(t);this.assert(t,owned);
  let after;
  try{after=await this.refreshKnownFeed(s,t,owned,hint,refreshOnly)}catch(error){
   this.assert(t,valid);
   if(error.code==='MOBILE_SCREEN_CHANGED')return {retryAfter:1000,phase:'checking next profile'};
   if(transientRead.has(error.code))return waiting;
   throw error;
  }
  if(after.kind==='empty')return {retryAfter:300000,phase:'waiting for profiles'};
  return this.heldInventoryScreen(after,hint)?waiting:{retryAfter:1000,phase:'checking next profile'};
 }
 async recoverRefreshedPrompt(s,hint,t,valid,commit,sleep){
  const waiting={retryAfter:30000,phase:'waiting for another profile'},epoch=this.session.epoch;
  const owned=()=>valid()&&this.session.epoch===epoch&&this.exhaustedReview(t)===hint&&
   Boolean(hint.runId&&this.binding?.avd&&this.isManagedPhone(this.binding))&&this.config.swipe.scrollProfile&&this.session.config.scrollProfile;
  const official=card=>this.observedForeground==='co.hinge.app'&&card.kind==='profile'&&card.name&&nameDigest(card.name)===hint.nameDigest&&
   card.screenKey&&!card.composerText?.trim()&&!card.controls?.composer&&!card.controls?.sendLike;
  const restored=card=>official(card)&&exactRejectedSource(card,hint)&&hint.heldRevision!==card.screenKey&&hint.heldIdentity!==card.identity&&
   !card.prompts?.length&&card.recoveryDrag?.surface&&/^[0-9a-f]{64}$/.test(card.recoveryChromeKey)&&card.recoveryDrag.chromeKey===card.recoveryChromeKey;
  if(!owned()||!official(s))return null;
  const refresh=this.heldPromptRefresh;
  const acknowledged=refresh?.hint===hint&&refresh.epoch===epoch&&this.session.now()<refresh.until;
  let r=hint.promptRecovery,before;
  if(r?.continuation){
   // Visual motion evidence is deliberately not persisted. Interrupted chains retire.
   if(r.continuation.state==='moving'){
    r.continuation.state='spent';
    if(s.recoveryChromeKey===r.chromeKey){hint.heldIdentity=s.identity||null;hint.heldRevision=s.screenKey;r.bound=true;}
    this.persist();
   }
   return null;
  }
  // A bound endpoint can drift by a photo-hash bit or native revision without
  // becoming a new Like target. Its unused continuation still requires private
  // stationary image proof, then observed motion to an independent text prompt.
  if(r?.bound&&!r.opened&&!r.candidate&&this.heldPhotoSource(s,hint))
   return this.continueSourcePrompt(s,hint,r,t,valid,commit,sleep,refresh,true);
  if(r&&!r.opened&&!r.bound&&!r.candidate&&acknowledged&&restored(s)&&s.recoveryChromeKey===r.chromeKey&&s.reviewScrollSurface)
   return this.continueSourcePrompt(s,hint,r,t,valid,commit,sleep,refresh);
  if(!r&&!hint.entryPromptScan&&acknowledged&&exactRejectedEntry(s,hint)&&s.reviewScrollSurface){
   // The refresh returned the separately recorded entry photo, not the rejected
   // Like target. Permit one charged prompt scan, retaining all ordinary form checks.
   const card=await this.reviewHeldPrompt(s,hint,t,valid,sleep,true);
   await this.act('like',t,valid,commit,card);
   return {retryAfter:1000,phase:'checking next profile'};
  }
  if(!r){
   if(!acknowledged||!restored(s))return null;
   await this.consent(t);await this.verifyBinding(t);before=await this.fresh(s,t,owned);
   if(!owned()||!restored(before)||before.recoveryChromeKey!==s.recoveryChromeKey||
      !['x','y','width','height'].every(k=>before.recoveryDrag.surface[k]===s.recoveryDrag.surface[k])||this.session.now()>=refresh.until)return waiting;
   // Charge before issuing the nonvoting gesture. A restart can observe its result but cannot replay it.
   this.heldPromptRefresh=null;
   r=hint.promptRecovery={chromeKey:before.recoveryChromeKey,opened:false};this.persist();
   await this.android.scrollProfile({surface:before.recoveryDrag.surface,fraction:.36,duration:450,direction:'up'},owned);
   await this.pauseFor(450,t);this.assert(t,owned);s=await this.read(t);this.assert(t,owned);
  }
  if(!official(s))return waiting;
  if(!before&&acknowledged){
   // Only a later inventory relaunch can release a same-name card to the ordinary independent review.
   // An unrelated-looking card immediately after our drag cannot supply that evidence.
   const independent=card=>{
    const photo=card.photos?.[0];
    return official(card)&&card.identity&&card.controls?.skip?.label==='Skip '+card.name&&
     ![hint.heldIdentity,hint.entryIdentity,hint.sourceIdentity].includes(card.identity)&&card.screenKey!==hint.heldRevision&&
     card.photos?.length===1&&photoFingerprint(photo.visual)&&!photo.revealDirection&&['Like photo','Like photo prompt'].includes(photo.like?.label)&&
     photo.bounds?.width>0&&photo.bounds.width===photo.bounds.height&&![hint.visual,hint.entryVisual].some(other=>matchesFingerprint(photo,other,12));
   };
   if(independent(s))return independent(await this.fresh(s,t,owned))?null:waiting;
  }
  const sameChrome=s.recoveryChromeKey===r.chromeKey,prompt=sameChrome&&uniqueNativePrompt(s);
  const seal=(card,p)=>createHash('sha256').update(JSON.stringify([card.identity,card.screenKey,p.key,p.text,p.like.key])).digest('hex');
  const photos=s.photos||[],linked=photos.length===1&&(photos[0].visual===hint.visual||
   (before&&sameScrollPhoto(scrollPhotos.get(before.photos[0]),scrollPhotos.get(photos[0]))));
  if(prompt&&!r.opened&&(r.candidate?seal(s,prompt)===r.candidate:linked)){
   r.candidate=seal(s,prompt);this.persist();
   const card=await this.fresh(s,t,owned),target=uniqueNativePrompt(card);
   if(!official(card)||card.recoveryChromeKey!==r.chromeKey||!target||seal(card,target)!==r.candidate)return waiting;
   this.assert(t,owned);hint.heldIdentity=card.identity;hint.heldRevision=card.screenKey;r.opened=true;r.bound=true;this.persist();
   this.selectedPhoto=null;this.selectedPrompt={...target,type:'prompt'};
   this.reviewContext={identity:card.identity,screenKey:card.screenKey,alternate:hint,promptScan:true,expectedTarget:this.selectedPrompt,
    context:{name:card.name,bio:card.context?.bio||'',history:[]}};
   // submitLike replaces the photo guard with the ordinary durable vote reservation before the final tap.
   const current=()=>owned()||(valid()&&this.session.epoch===epoch&&this.lastAction?.kind==='like'&&
    this.lastAction.runId===hint.runId&&this.lastAction.identity===card.identity);
   await this.act('like',t,current,commit,card);
   return {retryAfter:1000,phase:'checking next profile'};
  }
  if(this.heldInventoryScreen(s,hint))return null;
  // An unchanged named Discover header can anchor an inventory check, never a vote on this endpoint.
  if((acknowledged||(!r.bound&&(before||sameChrome)))&&(s.controls?.skip?.label==='Skip '+s.name||(!s.identity&&s.context?.name===s.name))){
   const fresh=await this.fresh(s,t,owned);
   if(official(fresh)&&fresh.recoveryChromeKey===s.recoveryChromeKey){
    if(acknowledged)this.heldPromptRefresh=null;
    hint.heldIdentity=fresh.identity||null;hint.heldRevision=fresh.screenKey;r.bound=true;this.persist();
   }
  }
  return waiting;
 }
 async continueSourcePrompt(s,hint,recovery,t,valid,commit,sleep,refresh,heldSource=false){
  const waiting={retryAfter:30000,phase:'waiting for another profile'},epoch=this.session.epoch;
  const owned=()=>valid()&&this.session.epoch===epoch&&this.exhaustedReview(t)===hint&&hint.promptRecovery===recovery&&
   this.isManagedPhone(this.binding)&&this.binding?.avd&&this.config.swipe.scrollProfile&&this.session.config.scrollProfile&&
   (this.visible||(this.config.swipe.allowBackground&&this.session.config.allowBackground));
  const official=card=>this.observedForeground==='co.hinge.app'&&card.kind==='profile'&&card.screenKey&&card.name&&
   nameDigest(card.name)===hint.nameDigest&&card.recoveryChromeKey===recovery.chromeKey&&
   !card.composerText?.trim()&&!card.controls?.composer&&!card.controls?.sendLike;
  const route=card=>card.photos?.length===1&&scrollPhotos.get(card.photos[0])&&card.reviewScrollSurface&&
   ['x','y','width','height'].every(k=>Number.isInteger(card.reviewScrollSurface[k]))&&
   card.reviewScrollSurface.width>=96&&card.reviewScrollSurface.height>=120;
  const acknowledged=()=>this.heldPromptRefresh===refresh&&refresh.hint===hint&&refresh.epoch===epoch&&this.session.now()<refresh.until;
  const first=card=>owned()&&official(card)&&route(card)&&!recovery.opened&&!recovery.candidate&&!recovery.continuation&&
   (heldSource?recovery.bound&&this.heldPhotoSource(card,hint):acknowledged()&&!recovery.bound&&exactRejectedSource(card,hint));
  if(!first(s))return null;
  let continuation;
  const retire=card=>{
   continuation.state='spent';
   if(official(card)){hint.heldRevision=card.screenKey;hint.heldIdentity=card.identity||null;recovery.bound=true;}
   this.persist();return waiting;
  };
  for(;;){
   await this.consent(t);await this.verifyBinding(t);const before=await this.fresh(s,t,owned);
   if(!official(before)||!route(before)||!isDeepStrictEqual(before.reviewScrollSurface,s.reviewScrollSurface)||
      !samePhotoFrame(scrollPhotos.get(s.photos[0]),scrollPhotos.get(before.photos[0]))||
      (!continuation&&!first(before)))return continuation?retire(before):waiting;
   if(!continuation){
    // The old ambiguous drag remains charged. This one chain has at most seven more moves.
    continuation=recovery.continuation={sourceRevision:before.screenKey,remaining:7,state:'moving'};
    this.heldPromptRefresh=null;
   }
   continuation.remaining--;this.persist();this.assert(t,owned);
   const current=()=>{try{this.assert(t,owned);return true}catch{return false}};
   await this.android.scrollProfile({surface:before.reviewScrollSurface,fraction:.2,duration:450,direction:'up'},current);
   await this.pauseFor(450,t,sleep);s=await this.read(t);this.assert(t,owned);
   if(!official(s)||s.photos?.length!==1||s.screenKey===before.screenKey||
      !sameScrollPhoto(scrollPhotos.get(before.photos[0]),scrollPhotos.get(s.photos[0]),{allowFullTranslation:true}))return retire(s);
   hint.heldRevision=s.screenKey;hint.heldIdentity=s.identity||null;recovery.bound=true;this.persist();
   const prompt=uniqueNativePrompt(s);
   if(prompt){
    const card=await this.fresh(s,t,owned),target=uniqueNativePrompt(card);
    if(!official(card)||!target||!isDeepStrictEqual(target,prompt)||card.photos?.length!==1||
       !samePhotoFrame(scrollPhotos.get(s.photos[0]),scrollPhotos.get(card.photos[0])))return retire(card);
    continuation.state='spent';recovery.candidate=createHash('sha256').update(JSON.stringify([card.identity,card.screenKey,target.key,target.text,target.like.key])).digest('hex');
    recovery.opened=true;this.persist();this.selectedPhoto=null;this.selectedPrompt={...target,type:'prompt'};
    this.reviewContext={identity:card.identity,screenKey:card.screenKey,alternate:hint,promptScan:true,expectedTarget:this.selectedPrompt,
     context:{name:card.name,bio:card.context?.bio||'',history:[]}};
    const current=()=>owned()||(valid()&&this.session.epoch===epoch&&this.lastAction?.kind==='like'&&
     this.lastAction.runId===hint.runId&&this.lastAction.identity===card.identity);
    await this.act('like',t,current,commit,card);return {retryAfter:1000,phase:'checking next profile'};
   }
   if(!continuation.remaining||!route(s))return retire(s);
  }
 }
 async backtrackPrompt(s,hint,t,valid,commit,sleep){
  const waiting={retryAfter:30000,phase:'waiting for another profile'},epoch=this.session.epoch;
  const owned=()=>valid()&&this.session.epoch===epoch&&this.exhaustedReview(t)===hint&&hint.runId&&
   this.isManagedPhone(this.binding)&&this.binding?.avd&&this.config.swipe.allowBackground&&this.session.config.allowBackground&&
   this.config.swipe.scrollProfile&&this.session.config.scrollProfile;
  const official=card=>this.observedForeground==='co.hinge.app'&&card.kind==='profile'&&card.screenKey&&card.name&&
   nameDigest(card.name)===hint.nameDigest&&!card.composerText?.trim()&&!card.controls?.composer&&!card.controls?.sendLike;
  const route=card=>this.android.wheelDiscover&&Number.isInteger(card.reviewWheelPoint?.x)&&Number.isInteger(card.reviewWheelPoint?.y)&&
   wheelLandmarks(card.reviewScrollFrame)&&/^[a-f0-9]{64}$/.test(card.recoveryChromeKey||'');
  const needsReview=card=>!card.controls?.like&&!card.controls?.sendLike&&
   ![...(card.photos||[]),...(card.prompts||[])].some(item=>item.like);
  let r=hint.backtrack;
  if(!owned()||!official(s))return null;
  const bound=card=>card.screenKey===hint.heldRevision&&(card.identity||null)===hint.heldIdentity;
  const hold=card=>{hint.heldRevision=card.screenKey;hint.heldIdentity=card.identity||null;this.persist()};
  if(r?.state==='moving'){
   // The previous movement may have happened. Observe its endpoint, never replay it.
   r.state='spent';if(s.recoveryChromeKey===r.chromeKey)hold(s);else this.persist();return waiting;
  }
  if(r?.state==='spent')return null;
  if(!bound(s)||!route(s)||(!r&&!needsReview(s))||(r&&s.recoveryChromeKey!==r.chromeKey))return null;
  for(;;){
   await this.consent(t);await this.verifyBinding(t);const before=await this.fresh(s,t,owned);
   if(!official(before)||!bound(before)||!route(before)||before.recoveryChromeKey!==s.recoveryChromeKey||
      !isDeepStrictEqual(before.reviewWheelPoint,s.reviewWheelPoint)||!isDeepStrictEqual(before.reviewScrollFrame,s.reviewScrollFrame)||
      (!r&&!needsReview(before)))return waiting;
   r??=hint.backtrack={originRevision:hint.heldRevision,chromeKey:s.recoveryChromeKey,remaining:promptMoveLimit,state:'ready'};
   r.state='moving';r.remaining--;this.persist();
   const current=()=>{try{this.assert(t,owned);return true}catch{return false}};
   await this.android.wheelDiscover(before.reviewWheelPoint,current,'backward');
   await this.pauseFor(450,t,sleep);s=await this.read(t);this.assert(t,owned);
   if(!official(s)||s.recoveryChromeKey!==r.chromeKey){r.state='spent';this.persist();return waiting;}
   const moved=s.screenKey!==before.screenKey&&wheelAdvanced(before.reviewScrollFrame,s.reviewScrollFrame,-1);
   r.state=moved&&r.remaining?'ready':'spent';hold(s);
   if(!moved)return waiting;
   const prompt=uniqueNativePrompt(s);
   if(prompt){
    const card=await this.fresh(s,t,owned),target=uniqueNativePrompt(card);
    if(!official(card)||card.recoveryChromeKey!==r.chromeKey||!target||!isDeepStrictEqual(target,prompt))return waiting;
    r.state='spent';hold(card);this.selectedPhoto=null;this.selectedPrompt={...target,type:'prompt'};
    this.reviewContext={identity:card.identity,screenKey:card.screenKey,alternate:hint,promptScan:true,expectedTarget:this.selectedPrompt,
     context:{name:card.name,bio:card.context?.bio||'',history:[]}};
    const current=()=>owned()||(valid()&&this.session.epoch===epoch&&this.lastAction?.kind==='like'&&
     this.lastAction.runId===hint.runId&&this.lastAction.identity===card.identity);
    await this.act('like',t,current,commit,card);return {retryAfter:1000,phase:'checking next profile'};
   }
   if(!r.remaining||!route(s)){r.state='spent';this.persist();return waiting;}
  }
 }
 async waitForDiscover(s,t,valid,sleep,terminal=null){
  const session=this.session,epoch=session.epoch,runId=session.runId,pending=this.lastAction,avd=this.binding?.avd;
  const waiting={retryAfter:30000,phase:'waiting for Discover'};
  const repeat=this.loadingFeedRelaunched;
  // A pending Like gets one relaunch during a continuous blank episode. A clean,
  // managed, persistent session may check again after the shared five-minute cooldown.
  if(repeat&&(pending||!this.checkpointStore||!this.android.deviceIdentity))return waiting;
  const owned=()=>valid()&&(terminal?terminal():session.status==='running'&&!session.timeExpired()&&!session.reachedProfileLimit(Math.max(session.count,this.reservedCount)))&&
   session.epoch===epoch&&session.runId===runId&&
   (!repeat||session.count===this.reservedCount)&&
   this.isManagedPhone(this.binding)&&this.binding?.serial===t.serial&&this.binding.avd===avd&&
   this.lastAction===pending&&!this.draft&&!this.storageError;
  if(!s.screenKey||this.observedForeground!=='co.hinge.app'||!owned()||session.now()<this.nextFeedRefreshAt)return waiting;
  if(!await sleep(30000,waiting.phase))return waiting;
  this.assert(t,valid);if(!owned())return waiting;
  try{
   const observed=await this.read(t);this.assert(t,valid);if(!owned())return waiting;
   if(this.observedForeground==='co.hinge.app'&&observed.kind===s.kind&&observed.screenKey===s.screenKey)
    await this.refreshKnownFeed(s,t,owned,null,false,terminal);
  }catch(error){
   if(terminal&&(error.code==='MOBILE_STORAGE_FAILURE'||this.storageError))throw error;
   this.assert(t,valid);
   // A profile, Retry prompt or gate appeared during launcher lookup. Hand it
   // back to the ordinary worker without stopping the app or voting.
   if(error.code!=='MOBILE_SCREEN_CHANGED'){
    if(error.code==='MOBILE_STORAGE_FAILURE'||error.code==='MOBILE_DEVICE_CHANGED'||this.storageError)throw error;
    if(!owned()||transientRead.has(error.code))return waiting;
    throw error;
   }
  }
  return {retryAfter:1000,phase:this.lastAction?'verifying previous action':'checking next profile'};
 }
 async retryFeed(s,t,valid,terminal=null){
  this.assert(t,valid);
  if(this.platform!=='hinge'||s.kind!=='feedError'||!s.controls.retry)throw transientError('A verified feed retry control is required.');
  const remaining=(this.nextFeedRetryAt||0)-this.session.now();
  if(remaining>0)return {retryAfter:remaining,phase:'waiting to reconnect'};
  await this.verifyBinding(t);await this.fresh(s,t,valid);this.assert(t,valid);
  this.nextFeedRetryAt=this.session.now()+30000;this.persist();
  await this.tap(s,s.controls.retry,t,valid,terminal?async()=>{await this.consent(t);this.assert(t,terminal)}:null);
  await this.pauseFor(1000,t);this.assert(t,valid);
  const after=await this.read(t);this.assert(t,valid);
  this.reason=after.kind==='feedError'?'Hinge could not load profiles. Retrying automatically.':'';
  return {retryAfter:after.kind==='feedError'?30000:1000,phase:after.kind==='feedError'?'waiting to reconnect':'checking next profile'};
 }
 resumableLike(s){return this.platform==='hinge'&&this.config.mode==='like'&&this.config.swipe.likeRatio===1&&s.kind==='like'&&Boolean(s.identity)&&s.composerTextVerified===true&&!s.composerText?.trim()&&Boolean(s.controls.sendLike)}
 refreshablePhotoForm(s){
  const photo=s.photos?.[0],b=photo?.bounds;
  // A blank, owned but unidentifiable preview permits navigation only. Its
  // missing image evidence never becomes an identity or a Send permission.
  return this.platform==='hinge'&&this.config.mode==='like'&&this.config.swipe.likeRatio===1&&!this.lastAction&&!this.draft&&
   s.platform==='hinge'&&s.kind==='like'&&s.nativePhotoForm===true&&Boolean(s.name&&s.screenKey)&&!s.identity&&
   s.composerTextVerified===true&&s.composerText===''&&Boolean(s.controls?.comment&&s.controls?.composer)&&!s.controls?.sendLike&&
   s.photos?.length===1&&!s.prompts?.length&&photo.visual===null&&photo.visualSquare===null&&
   b?.width>=160&&b.height>0&&b.height<b.width;
 }
 async recoverFromHome(t,valid,terminal=null){
  const waiting=!terminal&&this.lastAction?this.pendingWait():{retryAfter:30000,phase:'waiting for Hinge'};
  const active=()=>terminal?terminal():this.session.status==='running';
  if(!active()||this.session.now()<this.nextHomeLaunchAt)return waiting;
  const stillValid=()=>active()&&this.isManagedPhone(this.binding)&&valid();
  try{
   await this.verifyBinding(t);this.assert(t,stillValid);
   if(terminal){await this.consent(t);this.assert(t,stillValid);}
   const reopened=await this.android.reopenFromHome(this.platform,{
    foreground:this.observedForeground,
    valid:()=>{try{this.assert(t,stillValid);return true}catch{return false}},
    reserve:()=>{this.assert(t,stillValid);this.nextHomeLaunchAt=this.session.now()+300000;this.persist()}
   });
   this.assert(t,stillValid);
   if(reopened)return {retryAfter:2000,phase:this.lastAction?'verifying previous action':'checking next profile'};
  }catch(error){
   if(terminal&&(error.code==='MOBILE_STORAGE_FAILURE'||this.storageError))throw error;
   this.assert(t,stillValid);
   if(!transientRead.has(error.code))throw error;
   // Lost launcher acknowledgements are observed on the next session step.
   // Never escalate them to a feed force-stop or a device restart.
  }
  return waiting;
 }
 async recoverTerminalHinge(s,t,valid){
  const session=this.session,pending=this.lastAction,limit=session.config.maxSwipes;
  const eligible=()=>this.platform==='hinge'&&this.canVerifyAutomatically()&&this.isManagedPhone(this.binding)&&
   this.binding?.serial===t.serial&&Boolean(this.binding.avd)&&session.completionReason==='limit'&&
   Number.isSafeInteger(limit)&&limit>0&&session.count===limit&&this.reservedCount===limit&&this.config.swipe.maxSwipes===limit&&
   this.lastAction===pending&&pending?.kind==='like'&&pending.issued===true&&pending.runId===session.runId&&pending.count===limit&&
   pending.sessionEndsAt===session.endsAt&&(!pending.confirmation||pending.confirmation.issued===true)&&
   this.verificationProgress?.runId===session.runId&&this.verificationProgress.count===limit-1&&
   this.config.mode==='like'&&this.config.swipe.likeRatio===1&&session.config.likeRatio===1&&
   this.config.swipe.allowBackground&&session.config.allowBackground&&!this.config.autoOpeners&&!this.config.autoSend&&!this.openerArmed&&!this.draft;
  const home=s.kind==='blocked'&&['com.android.launcher3','com.google.android.apps.nexuslauncher'].includes(this.observedForeground);
  if(!eligible()||(!home&&!['feedLoading','feedError'].includes(s.kind)))return false;
  // Only this final issued action may borrow non-voting worker navigation. Keep
  // the complete session and ledger exact while cooldown/relaunch receipts move.
  const scope=()=>JSON.stringify([session.checkpoint(),this.reservedCount,this.config,this.binding,pending,this.verificationProgress,this.completionVerification]);
  const expected=scope(),owned=()=>valid()&&eligible()&&scope()===expected;
  this.assert(t,owned);
  if(home){
   const foreground=this.observedForeground;await this.fresh(s,t,owned);this.assert(t,owned);
   if(this.observedForeground!==foreground)throw transientError('The original Home screen changed.','MOBILE_SCREEN_CHANGED');
   await this.recoverFromHome(t,owned,owned);
  }else if(s.kind==='feedLoading'){
   await this.waitForDiscover(s,t,owned,async ms=>{await this.pauseFor(ms,t);this.assert(t,owned);return true},owned);
  }else await this.retryFeed(s,t,owned,owned);
  this.assert(t,owned);return true;
 }
 async recoverBumbleReboot(s,t,valid,terminal=false){
  if(this.platform!=='bumble'||!this.recoverAfterReboot||s.kind!=='blocked'||
     (this.observedForeground!=='com.google.android.apps.nexuslauncher'&&!this.observedSystemUiWait))return false;
  const run=this.session,{epoch,count,runId}=run,pending=this.lastAction;
  // Opening the app or choosing Android's Wait cannot prove a profile change.
  // Only the worker or its armed final verification can borrow this navigation.
  if(!runId||!Number.isSafeInteger(count)||count<0||this.completionVerification||
     this.verificationProgress?.runId!==runId||this.verificationProgress.count!==count-(pending?1:0)||
     this.config.mode!=='like'||this.config.autoOpeners||this.config.autoSend||!run.config.allowBackground||
     run.config.likeRatio!==1||!isDeepStrictEqual(this.config.swipe,run.config)||
     (pending&&(count<1||pending.kind!=='like'||pending.issued!==true||pending.runId!==runId||pending.count!==count||
       pending.sessionEndsAt!==run.endsAt||(pending.confirmation&&pending.confirmation.issued!==true))))return false;
  const expected=structuredClone(this.checkpoint());
  const owned=()=>valid()&&this.loaded&&this.checkpointStore&&!this.storageError&&!this.shuttingDown&&
   this.screen===s&&this.verificationArmed&&!this.draft&&!this.openerArmed&&this.lastAction===pending&&
   this.binding?.serial===t.serial&&this.binding.avd&&this.isManagedPhone(this.binding)&&
   run.epoch===epoch&&run.count===count&&this.reservedCount===count&&
   (terminal?this.canVerifyAutomatically()&&run.completionReason==='limit'&&count===run.config.maxSwipes:
    run.status==='running'&&!run.timeExpired()&&!run.reachedProfileLimit())&&isDeepStrictEqual(this.checkpoint(),expected);
  if(!owned())return false;
  await this.consent(t);this.assert(t,owned);
  try{
   await this.verifyBinding(t);this.assert(t,owned);
   const handled=await this.recoverAfterReboot(()=>{try{this.assert(t,owned);return true}catch{return false}});
   this.assert(t,owned);return handled===true;
  }catch(error){
   if(!transientRead.has(error.code))throw error;
   this.assert(t,owned);this.recordReadFailure(error);
   // A failed startup probe only needs a fresh observation. Never escalate it
   // through the worker's generic emulator restart or feed refresh fallback.
   return true;
  }
 }
 async sessionStep(c,valid,commit,sleep,t){
  // A manual Skip may have consumed the final slot while this worker was queued.
  if(!valid())return;
  try{
   const continuing=await this.recoverManagedFramework(t,valid,null,{continuation:true});
   if(continuing)return {retryAfter:5000,phase:continuing.recovering?'recovering device':continuing.recovered?'revalidating device':'waiting for device attention'};
   let observed=await this.read(t);this.assert(t,valid);
   if(observed.kind==='blocked'&&this.recoverAfterReboot&&await this.recoverBumbleReboot(observed,t,valid))
    return {retryAfter:2000,phase:this.lastAction?'verifying previous action':'checking next profile'};
   if(this.platform==='bumble'&&observed.kind==='blocked'&&observed.bumblePhotoViewerKey&&!this.lastAction){
    const recovery=await this.recoverBumbleViewer(observed,t,valid);if(recovery)return recovery;
   }
   if(this.platform==='hinge'&&observed.kind==='accountLimit'){
    // Keep any dispatched Like and its reserved budget intact. Only the user can
    // resolve this account restriction; feed retries or repeated Likes cannot.
    this.reason=observed.reason;this.openerArmed=false;this.skipOffer=null;this.invalidateResume();
    if(this.lastAction)this.session.count=Math.max(this.session.count,this.reservedCount);
    this.session.pause();this.notify();return;
   }
   if(observed.kind==='blocked'&&this.platform==='hinge'&&this.observedForeground!=='co.hinge.app'
     &&c.allowBackground&&this.session.status==='running'&&this.isManagedPhone(this.binding)){
    return await this.recoverFromHome(t,valid);
   }
   if(this.heldPromptRefresh&&observed.kind!=='feedLoading'&&
      !(observed.kind==='profile'&&this.heldPromptRefresh.hint.promptRecovery)&&
      !this.heldInventoryScreen(observed,this.heldPromptRefresh.hint))this.heldPromptRefresh=null;
   if(this.platform==='hinge'&&observed.kind==='feedLoading')return await this.waitForDiscover(observed,t,valid,sleep);
   if(observed.kind==='feedError')return await this.retryFeed(observed,t,valid);
   if(this.lastAction){
    if(await this.reconcilePending(this.lastAction,t,valid)){this.reason='';this.readFailures=0;return {retryAfter:1000,phase:'checking next profile'}}
    const waiting=this.pendingWait();
    this.offerPendingSkip();
    return waiting;
   }
   const held=this.exhaustedReview(t);
   if(held){const backtrack=await this.backtrackPrompt(observed,held,t,valid,commit,sleep);if(backtrack)return backtrack;}
   let unchangedRecovery=true;
   if(held&&(held.promptRecovery||this.heldPromptRefresh?.hint===held)){
    const state=()=>JSON.stringify([held,this.session.checkpoint(),this.config,this.binding,this.lastAction,this.draft]);
    const before=state();
    const recovery=await this.recoverRefreshedPrompt(observed,held,t,valid,commit,sleep);
    unchangedRecovery=state()===before;
    if(recovery){
     // Existing retirement, binding and verified prompt work keep precedence.
     // Only an unchanged waiting result may fall through to inventory refresh.
     const current=this.screen;
     if(!unchangedRecovery||recovery.phase!=='waiting for another profile'||!current||
        this.heldInventoryScreen(current,held)||!this.refreshOnlyHeldScreen(current,held,t))return recovery;
     observed=current;
    }
   }
   if(held&&unchangedRecovery){
    const preview=await this.verifyHeldEntryPreview(observed,held,t,valid,commit);
    if(preview)return preview;
   }
   if(held&&unchangedRecovery&&!this.heldInventoryScreen(observed,held)&&this.refreshOnlyHeldScreen(observed,held,t))
    return await this.checkHeldInventory(observed,held,t,valid,sleep,true);
   if(held&&this.heldInventoryScreen(observed,held))return await this.checkHeldInventory(observed,held,t,valid,sleep);
   if(observed.kind==='empty'){
    try{observed=await this.refreshEmpty(observed,t,valid)}catch(error){
     this.assert(t,valid);
     if(error.code==='MOBILE_SCREEN_CHANGED')return {retryAfter:1000,phase:'checking next profile'};
     throw error;
    }
    this.assert(t,valid);
    if(observed.kind==='empty'){this.readFailures=0;this.persist();return {retryAfter:300000,phase:'waiting for profiles'}}
   }
   // A previous step may have rejected this form because its profile changed.
   // Reopen Discover so every submitted Like is bound to a new verified review.
   if(this.resumableLike(observed)||this.refreshablePhotoForm(observed)){
    const after=await this.refreshKnownFeed(observed,t,valid);this.assert(t,valid);
    return (this.resumableLike(after)||this.refreshablePhotoForm(after))
     ? {retryAfter:Math.max(1000,this.nextFeedRefreshAt-this.session.now()),phase:'waiting to reopen Discover'}
     : {retryAfter:1000,phase:'checking next profile'};
   }
   const kind=this.random()<c.likeRatio?'like':'pass';
   const prepared=await this.review(t,sleep,observed,kind,valid);this.assert(t,valid);
   await this.act(kind,t,valid,commit,prepared);
   this.readFailures=0;this.reason='';
   if(this.screen?.kind==='empty')return {retryAfter:300000,phase:'waiting for profiles'};
  }catch(error){
   this.assert(t);
   // An issued final slot may finish the Session before its uncertain transition
   // throws. Keep terminal verification alive without handing it another action.
   if(this.lastAction&&this.session.status==='complete'&&!this.storageError&&!['MOBILE_STORAGE_FAILURE','MOBILE_DEVICE_CHANGED'].includes(error.code)){
    this.session.count=Math.max(this.session.count,this.reservedCount);
    this.recordReadFailure(error);
    if(this.canVerifyAutomatically()&&await this.recoverManagedFramework(t,()=>this.canVerifyAutomatically(),error))return;
    this.reason=this.screen?.reason||'The final action is unconfirmed. Verification will continue without another Like.';
    this.persist();return;
   }
   if(!valid())throw error;
   if(['MOBILE_STORAGE_FAILURE','MOBILE_DEVICE_CHANGED'].includes(error.code)||this.storageError)throw error;
   this.recordReadFailure(error);
   const framework=await this.recoverManagedFramework(t,valid,error);
   if(framework)return {retryAfter:5000,phase:framework.recovering?'recovering device':framework.recovered?'revalidating device':'waiting for device attention'};
   if(this.lastAction)return this.pendingWait(error);
   if(error.code==='MOBILE_PHOTO_MISMATCH')return {retryAfter:1000,phase:'waiting to reopen Discover'};
   if(error.code==='MOBILE_ALTERNATE_UNAVAILABLE'){
    this.reason='No verified alternate Like target on the reviewed card. Waiting for the next profile.';
    return {retryAfter:30000,phase:'waiting for another profile'};
   }
   if(!transientRead.has(error.code))throw error;
   // Historical for this controller process, including across successful reads.
   // Deliberately absent from checkpoints and independent of retry decisions.
   const failures=++this.readFailures,retryAfter=Math.min(60000,5000*2**Math.min(failures-1,4));
   this.reason='Recovering the device screen; no profile action is being retried.';
   if(failures<=2)return {retryAfter,phase:'recovering screen'};
   if(this.recoverDevice&&this.binding?.avd&&this.recoveryAttempts<1&&error.code.startsWith('ANDROID_')){
    this.recoveryAttempts++;this.persist();this.session.phase='recovering device';this.notify();
    const epoch=this.epoch,inputEpoch=this.android.inputEpoch,stillValid=()=>epoch===this.epoch&&!t.signal.aborted&&valid();
    try{
     const result=await this.recoverDevice({avd:this.binding.avd,platform:this.platform,valid:stillValid,wait:ms=>this.wait(ms,t.signal)});
     if(!stillValid()||inputEpoch!==this.android.inputEpoch)throw Error('Device recovery canceled.');
     if(result.restarted){if(result.serial)this.android.serial=result.serial;t.serial=this.android.serial;t.inputEpoch=this.android.inputEpoch;this.assert(t,valid);this.binding={...this.binding,serial:this.android.serial};this.screen=null;this.reviewContext=null;this.selectedPhoto=null;this.persist();return {retryAfter:1500,phase:'revalidating device'}}
    }catch(recoveryError){this.assert(t,valid);if(!transientRead.has(recoveryError.code))throw recoveryError;}
   }
   if(this.android.refreshFeed&&this.session.now()>=(this.nextFeedRefreshAt||0)){
    try{
     const current=await this.read(t);this.assert(t,valid);
     const safe=['profile','empty'].includes(current.kind)||(current.kind==='like'&&current.composerTextVerified===true&&!current.composerText?.trim()&&!this.draft);
     if(safe){await this.verifyBinding(t);await this.fresh(current,t,valid);this.assert(t,valid);this.nextFeedRefreshAt=this.session.now()+300000;this.persist();await this.android.refreshFeed(this.platform,()=>{try{this.assert(t,valid);return true}catch{return false}},ms=>this.wait(ms,t.signal));this.assert(t,valid);this.screen=null;this.selectedPhoto=null;this.reviewContext=null;}
    }catch(refreshError){this.assert(t,valid);if(!transientRead.has(refreshError.code))throw refreshError;}
   }
   return {retryAfter,phase:this.screen?.kind==='blocked'?'waiting for supported screen':'recovering screen'};
  }
 }
 pendingWait(error){
  this.session.count=Math.max(this.session.count,this.reservedCount);
  if(error)this.skipOffer=null;
  const operation=error?.diagnostics?.operation;
  this.reason=operation?'The previous action remains unconfirmed after '+operation+' failed.':'';
  if(this.session.reachedProfileLimit()){
   this.session.finish('limit');this.persist();return;
  }
  this.persist();return {retryAfter:30000,phase:'verifying previous action'};
 }
 // A Like guard can survive a restart. Permission to Skip belongs only to one live observation.
 eligibleForSkip(){
  const {session,screen,binding,lastAction}=this,skip=screen?.controls?.skip;
  return this.platform==='hinge'&&this.observedForeground==='co.hinge.app'&&this.loaded&&Boolean(this.checkpointStore)&&!this.storageError&&
   session.status==='running'&&!session.timeExpired()&&session.count>0&&session.count===this.reservedCount&&!session.reachedProfileLimit()&&
   !(session.config.breaksEnabled&&(session.breakUntil||session.count>=session.nextBreakAt))&&
   binding?.serial===this.android.serial&&Boolean(binding?.serial)&&!this.draft&&lastAction?.kind==='like'&&Boolean(lastAction.identity)&&!lastAction.offerKey&&
   sameSessionRun(session,lastAction.runId,lastAction.sessionEndsAt)&&screen?.kind==='profile'&&Boolean(screen.identity&&screen.screenKey&&screen.name)&&
   screen.name===lastAction.name&&!screen.composerText?.trim()&&!screen.controls?.composer&&!screen.controls?.sendLike&&
   Boolean(skip?.key&&skip.bounds)&&skip.enabled!==false&&skip.disabled!==true&&skip.label==='Skip '+screen.name;
 }
 currentSkipOffer(){
  const offer=this.skipOffer;
  if(offer&&(!this.eligibleForSkip()||offer.expiresAt<=this.session.now()||offer.guard!==this.lastAction||
    offer.count!==this.session.count||offer.sessionEpoch!==this.session.epoch||offer.epoch!==this.epoch||
    offer.serial!==this.android.serial||offer.inputEpoch!==this.android.inputEpoch||offer.avd!==this.binding?.avd||
    offer.identity!==this.screen.identity||offer.revision!==this.screen.screenKey||offer.skipKey!==this.screen.controls.skip.key)){
   this.skipOffer=null;
  }
  return this.skipOffer||null;
 }
 offerPendingSkip(){
  if(this.currentSkipOffer()||!this.eligibleForSkip())return;
  const {screen,session}=this;
  this.skipOffer={token:randomUUID(),expiresAt:Math.min(session.now()+120000,session.endsAt??Infinity),name:screen.name,
   guard:this.lastAction,count:session.count,sessionEpoch:session.epoch,epoch:this.epoch,serial:this.android.serial,
   inputEpoch:this.android.inputEpoch,avd:this.binding.avd,identity:screen.identity,revision:screen.screenKey,skipKey:screen.controls.skip.key};
 }
 async confirmPendingSkip(token,t){
  const offer=this.currentSkipOffer();
  if(!offer||offer.token!==token)throw Error('This Skip confirmation expired. Review the current card again.');
  const stillOffered=()=>this.currentSkipOffer()===offer;
  try{
   await this.consent(t);this.assert(t,stillOffered);
   await this.verifyBinding(t);this.assert(t,stillOffered);
   const card=await this.fresh(this.screen,t,stillOffered);
   this.assert(t,stillOffered);
   const skipGuard={kind:'pass',identity:card.identity,name:card.name};
   // One atomic checkpoint replaces the Like guard and charges the Skip, even if the acknowledgement is lost.
   try{this.reserveAction(skipGuard)}catch(error){
    // No input was dispatched. The atomic store kept the previous checkpoint.
    this.lastAction=offer.guard;this.reservedCount=offer.count;this.session.pause();throw error;
   }
   this.session.count=this.reservedCount;
   const ownsReservation=()=>this.lastAction===skipGuard&&!this.storageError&&this.session.epoch===offer.sessionEpoch&&
    this.session.status==='running'&&this.session.now()<offer.expiresAt&&!this.session.timeExpired();
   try{
    this.assert(t,ownsReservation);
    await this.finalTap(card.controls.skip,t,ownsReservation,()=>{},'pass');
   }finally{
    if(this.session.reachedProfileLimit()&&this.session.status==='running')this.session.finish('limit');
   }
   // The worker verifies the new guard independently before continuing its original session.
   if(this.session.status==='running')this.reason='Skip counted. Verifying that Hinge advanced to the next profile.';
  }finally{this.skipOffer=null}
 }
 async load(t){
  if(!this.loaded){
   if(!this.loading)this.loading=(async()=>{
    const s=await this.service.request('load');
    const saved=this.checkpointStore?.read();
    this.config=Config.normalize(s.mobileConfig?.[this.platform]||{});this.restoreCheckpoint(saved);
    const control=this.coldControl;
    if(control)this.verificationArmed=false;
    if(control?.stop)this.session.stop();
    if(control)this.reason=control.reason;
    this.loaded=true;
    // A passive restore of the same record must preserve the original file.
    // Explicit controls still write even if they repeat a saved Pause.
    try{
     if(this.checkpointStore&&(control||!isDeepStrictEqual(saved,this.checkpoint())))this.persist();
     if(!control&&!this.visible&&!this.config.swipe.allowBackground)this.invalidate('Paused while the app is hidden.');
     this.scheduleVerification();
    }catch(error){this.loaded=false;throw error}
   })().finally(()=>{
    // A later retry can encounter a repaired or replaced checkpoint.
    this.coldControl=null;this.loading=null;
   });
   await this.loading;
  }
  if(t)this.assert(t);
 }
 async consent(t){const s=await this.service.request('load');this.assert(t);if(!s.sidebarConsentGiven)throw Error('Complete setup and grant consent in AI settings first.');}
 async read(t){
  // Retry only an observation, never the tap/scroll that may already have reached the device.
  // Rebuild hierarchy and image evidence together so no stale partial read survives recovery.
  try{return await this.readOnce(t)}catch(error){
   this.skipOffer=null;this.assert(t);
   if(!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT','COMMENT_FIELD_UNREADABLE','OCR_TIMEOUT','ANDROID_FOREGROUND_UNAVAILABLE'].includes(error.code))throw error;
   await this.pauseFor(750,t);
   return this.readOnce(t);
  }
 }
 async readOnce(t){this.assert(t);const raw=await this.android.hierarchy();this.assert(t);let s=this.readScreen(raw.xml,{platform:this.platform,foreground:raw.foreground});
  if(this.readEvidence||(this.photoHashes&&s.photos?.length)){
   const ev=this.readEvidence?await this.readEvidence(s,t.signal):{hashes:await this.photoHashes(s.photos)};this.assert(t);
   const photos=s.photos.map((p,i)=>({...p,visual:ev.hashes?.[i]||null,visualSquare:ev.squareHashes?.[i]||null}));
   // Recognition must depend only on observed evidence, not which photo the review later selects.
   const photo=photos.find(p=>p.visual);
   s=this.readScreen(raw.xml,{platform:this.platform,foreground:raw.foreground,photoIdentity:!s.identity?photo?.visual:undefined,commentText:ev.commentText});
   s.photos=(s.photos||[]).map(p=>{
    const index=photos.findIndex(original=>original.key===p.key);
    const result={...p,visual:photos[index]?.visual||null,visualSquare:photos[index]?.visualSquare||null};
    const preview=ev.previewEvidence?.[index];
    if(preview&&(s.kind!=='profile'||(s.controls?.skip?.label==='Skip '+s.name&&
       previewSourceOverlaysClear(preview,[profileOverlay(s),p.like?.bounds].filter(Boolean)))))previewPhotos.set(result,preview);
    if(ev.patchEvidence?.[index])photoPatches.set(result,ev.patchEvidence[index]);
    if(index===0&&s.photos.length===1&&ev.scrollPhoto&&!overlapsPhotoPatch(p.bounds,profileOverlay(s)))scrollPhotos.set(result,ev.scrollPhoto);
    return result;
   });
   const revisions=s.photos.map(p=>{
    const patch=photoPatches.get(p);
    return patch?[p.visual,p.visualSquare,patch.digest]:[p.visual,p.visualSquare];
   });
   s.screenKey=require('node:crypto').createHash('sha256').update(JSON.stringify([s.screenKey,revisions,ev.commentText])).digest('hex');
  }  if(this.reviewContext&&(this.reviewContext.identity!==s.identity||this.reviewContext.screenKey!==s.screenKey))this.reviewContext=null;
  if(this.platform==='bumble'&&this.bumbleViewerBack&&raw.foreground==='com.bumble.app'&&
     (s.kind==='empty'||(s.kind==='profile'&&s.identity)))this.bumbleViewerBack=null;
  if(this.loadingFeedRelaunched&&!this.lastAction&&['profile','empty','feedError','like','likeOffer','conversation'].includes(s.kind))this.loadingFeedRelaunched=false;
  // Android can report Bumble as resumed underneath a native System UI dialog.
  this.observedSystemUiWait=Boolean(this.recoverAfterReboot&&s.kind==='blocked'&&raw.foreground==='com.bumble.app'&&
   require('./managed-phone.cjs').knownSystemUiWait(raw.xml));
  this.observedForeground=raw.foreground;this.screen=s;this.reason='';this.notify();return s;
 }
 supported(s,kinds){if(!kinds.includes(s.kind))throw transientError(s.reason||'This screen is not recognized for this action.','MOBILE_SCREEN_UNAVAILABLE');if(!s.identity)throw transientError('Profile identity is incomplete. Read more profile details before acting.');}
 async fresh(expected,t,valid){this.assert(t,valid);const s=await this.read(t);this.assert(t,valid);if(s.kind!==expected.kind||s.identity!==expected.identity||s.screenKey!==expected.screenKey)throw transientError('Screen changed. Refresh context before acting.','MOBILE_SCREEN_CHANGED');return s}
 previewLikeEligible(){
  const s=this.session;
  return this.platform==='hinge'&&this.loaded&&Boolean(this.checkpointStore)&&!this.storageError&&
   s.status==='running'&&Boolean(s.runId)&&!s.timeExpired()&&!s.reachedProfileLimit()&&s.count===this.reservedCount&&
   this.config.mode==='like'&&this.config.swipe.likeRatio===1&&s.config.likeRatio===1&&
   !this.config.autoOpeners&&!this.config.autoSend&&!this.lastAction&&!this.draft&&
   (this.visible||(this.config.swipe.allowBackground&&s.config.allowBackground));
 }
 previewScope(t,valid){
  const epoch=this.session.epoch,count=this.session.count,scope=()=>JSON.stringify([this.session.runId,this.session.count,this.session.endsAt,
   this.session.config,this.config,this.binding]);const expected=scope(),guard=JSON.stringify(this.rejectedPhoto);
  const current=()=>valid()&&this.session.epoch===epoch&&scope()===expected&&this.binding?.serial===t.serial;
  const owned=()=>current()&&this.previewLikeEligible()&&JSON.stringify(this.rejectedPhoto)===guard;
  owned.reserved=action=>current()&&this.lastAction===action&&this.rejectedPhoto===null&&this.reservedCount===count+1&&
   this.session.status==='running'&&!this.session.timeExpired()&&!this.session.reachedProfileLimit(count)&&!this.draft&&!this.storageError&&
   (this.visible||(this.config.swipe.allowBackground&&this.session.config.allowBackground));
  return owned;
 }
 nativePhotoSource(s,photo){
  const b=photo?.bounds,l=photo?.like;
  return this.observedForeground==='co.hinge.app'&&s.platform==='hinge'&&s.kind==='profile'&&Boolean(s.identity&&s.screenKey&&s.name)&&
   s.controls?.skip?.label==='Skip '+s.name&&Boolean(s.controls.skip.key)&&!s.controls?.composer&&!s.controls?.sendLike&&!s.composerText?.trim()&&
   Boolean(photo?.key&&l?.key)&&photoFingerprint(photo.visual)&&!photo.text&&!photo.revealDirection&&
   ['Like photo','Like photo prompt'].includes(l.label)&&b?.width>=160&&b.width===b.height&&
   s.photos?.filter(p=>p.key===photo.key&&p.like?.key===l.key).length===1;
 }
 nativePhotoForm(form,original){
  return form.platform==='hinge'&&form.kind==='like'&&form.nativePhotoForm===true&&Boolean(form.identity)&&form.name===original.name&&
   form.photos?.length===1&&!form.prompts?.length&&form.composerTextVerified===true&&form.composerText===''&&
   Boolean(form.controls?.composer&&form.controls?.comment)&&['Send like','Send priority like'].includes(form.controls?.sendLike?.label);
 }
 async tapNativePhoto(s,photo,t,owned,proof){
  const current=await this.fresh(s,t,owned),target=current.photos?.find(p=>p.key===photo.key&&p.like?.key===photo.like.key);
  if(!this.nativePhotoSource(current,target)||(proof&&!samePreviewSourceFrame(proof,previewPhotos.get(target))))throw alternativeUnavailable();
  const unchanged=()=>owned()&&this.screen===current&&this.nativePhotoSource(current,target);
  this.assert(t,unchanged);
  const acknowledged=await this.android.tapControl(target.like.bounds,()=>{try{this.assert(t,unchanged);return true}catch{return false}});
  if(acknowledged?.ok!==true)throw transientError('The photo opener acknowledgement is unavailable.');
  // Only successful completion of this opener can authorize its new form.
  this.assert(t,unchanged);
 }
 async tapPreviewSource(s,photo,proof,t,owned){
  const current=await this.fresh(s,t,owned),target=current.photos?.find(p=>p.key===photo.key&&p.like?.key===photo.like.key);
  if(!target||!samePreviewSourceFrame(proof,previewPhotos.get(target)))throw alternativeUnavailable();
  const unchanged=()=>owned()&&this.screen===current&&samePreviewSourceFrame(proof,previewPhotos.get(target));
  this.assert(t,unchanged);
  await this.android.tapControl(target.like.bounds,()=>{try{this.assert(t,unchanged);return true}catch{return false}});
  this.assert(t,unchanged);
 }
 previewFormMatches(form,original,photo,proof,owned){
  if(!owned()||form.kind!=='like'||!form.identity||form.name!==original.name||form.photos?.length!==1||form.prompts?.length||
     form.composerTextVerified!==true||form.composerText!==''||!form.controls?.composer||!form.controls?.comment||
     !['Send like','Send priority like'].includes(form.controls?.sendLike?.label))return false;
  const matches=original.photos.filter(p=>samePreviewPhoto(previewPhotos.get(p),previewPhotos.get(form.photos[0])));
  return matches.length===1&&matches[0]===photo&&samePreviewPhoto(proof,previewPhotos.get(form.photos[0]));
 }
 async verifyHeldEntryPreview(s,hint,t,valid,commit){
  const refresh=this.heldPromptRefresh,epoch=this.session.epoch;
  const settings=JSON.stringify([this.config,this.session.config,this.binding]);
  const owned=()=>valid()&&this.session.epoch===epoch&&this.refreshOnlyHeldOwner(hint,t)&&
   JSON.stringify([this.config,this.session.config,this.binding])===settings&&this.previewLikeEligible();
  const acknowledged=()=>this.heldPromptRefresh===refresh&&refresh?.hint===hint&&refresh.epoch===epoch&&this.session.now()<refresh.until;
  const source=card=>owned()&&this.heldInventoryScreen(card,hint)&&exactRejectedEntry(card,hint)&&
   card.photos?.length===1&&!card.prompts?.length&&card.photos[0].bounds?.width===card.photos[0].bounds?.height&&
   !card.photos[0].revealDirection&&['Like photo','Like photo prompt'].includes(card.photos[0].like?.label)&&
   /^[a-f0-9]{64}$/.test(card.recoveryChromeKey||'')&&(this.nativePhotoSource(card,card.photos[0])||hasSourcePreviewProof(previewPhotos.get(card.photos[0])));
  if(hint.previewVerification||hint.entryPromptScan!==true||!acknowledged()||!source(s))return null;
  await this.consent(t);await this.verifyBinding(t);const before=await this.fresh(s,t,owned);
  if(!acknowledged()||!source(before)||before.recoveryChromeKey!==s.recoveryChromeKey||
     (!(this.nativePhotoSource(s,s.photos[0])&&this.nativePhotoSource(before,before.photos[0]))||
      hasSourcePreviewProof(previewPhotos.get(s.photos[0]))||hasSourcePreviewProof(previewPhotos.get(before.photos[0])))&&
     !samePreviewSourceFrame(previewPhotos.get(s.photos[0]),previewPhotos.get(before.photos[0])))return {retryAfter:30000,phase:'waiting for another profile'};
  // This receipt spends one nonvoting opener. It never replenishes the old navigation budgets.
  hint.previewVerification={version:1,sourceRevision:before.screenKey,chromeKey:before.recoveryChromeKey};this.persist();
  this.heldPromptRefresh=null;
  this.selectedPhoto=before.photos[0];this.selectedPrompt=null;
  this.reviewContext={identity:before.identity,screenKey:before.screenKey,alternate:hint,expectedTarget:this.selectedPhoto,
   previewVerification:true,context:{name:before.name,bio:before.context?.bio||'',history:[]}};
  const current=()=>owned()||(valid()&&this.session.epoch===epoch&&this.lastAction?.kind==='like'&&
   this.lastAction.runId===hint.runId&&this.lastAction.identity===before.identity&&this.isManagedPhone(this.binding)&&
   JSON.stringify([this.config,this.session.config,this.binding])===settings&&this.session.count===hint.count&&this.reservedCount===hint.count+1);
  await this.act('like',t,current,commit,before);
  return {retryAfter:1000,phase:'checking next profile'};
 }
 async tap(expected,control,t,valid=()=>true,beforeInput=null){if(!control)throw Error(expected.reason||'This action has no supported control on the current screen.');await this.fresh(expected,t,valid);if(beforeInput)await beforeInput();this.assert(t,valid);await this.android.tapControl(control.bounds,()=>{try{this.assert(t,valid);return true}catch{return false}});this.assert(t,valid)}
 async finalTap(control,t,valid=()=>true,commit=()=>{},kind){
  let issued=false;const action=this.lastAction;
  const onIssued=()=>{if(issued)return;issued=true;commit();if(kind!=='message')this.markActionIssued(action)};
  try{await this.android.tapControl(control.bounds,()=>{try{this.assert(t,valid);return true}catch{return false}},onIssued);onIssued()}
  finally{if(issued)await this.record(kind)}
 }
 async pauseFor(ms,t,sleep){if(sleep){if(!await sleep(ms,'photos'))throw Error('Session stopped during profile review.')}else await this.wait(ms,t.signal);this.assert(t)}
 async dismissBumbleReminder(s,t,valid=()=>true){
  if(!dismissibleBumbleScreens.has(s.kind))return s;
  await this.tap(s,s.controls.dismiss,t,valid);await this.pauseFor(700,t);this.assert(t,valid);
  const after=await this.read(t);this.assert(t,valid);
  if(dismissibleBumbleScreens.has(after.kind))throw Error('Bumble popup did not close. No further action was attempted.');
  return after;
 }
 async recoverBumbleViewer(s,t,valid){
  const session=this.session,key=s.bumblePhotoViewerKey,epoch=session.epoch;
  const viewer=card=>card?.kind==='blocked'&&card.bumblePhotoViewerKey===key&&/^[a-f0-9]{64}$/.test(key||'')&&
   !card.identity&&!card.photos?.length&&!card.prompts?.length&&!Object.values(card.controls||{}).some(Boolean)&&!card.composerText?.trim();
  const scope=()=>JSON.stringify([session.runId,session.count,this.reservedCount,session.endsAt,session.config,this.config,this.binding]);
  const expected=scope();
  const owned=()=>valid()&&session.status==='running'&&session.epoch===epoch&&scope()===expected&&
   !session.timeExpired()&&!session.reachedProfileLimit()&&session.count===this.reservedCount&&
   this.loaded&&this.checkpointStore&&!this.storageError&&this.isManagedPhone(this.binding)&&this.binding?.serial===t.serial&&
   !this.lastAction&&!this.draft&&!this.selectedPhoto&&!this.selectedPrompt&&!this.config.autoOpeners&&!this.config.autoSend&&
   (this.visible||(this.config.swipe.allowBackground&&session.config.allowBackground))&&
   this.observedForeground==='com.bumble.app'&&viewer(this.screen);
  if(!viewer(s)||!this.android.backBumblePhotoViewer||!owned())return null;
  const waiting={retryAfter:30000,phase:'waiting for supported screen'};
  if(this.bumbleViewerBack?.runId===session.runId&&this.bumbleViewerBack.key===key){
   this.reason='The Bumble photo viewer has not closed after its one Back request. No vote or Back will be repeated.';return waiting;
  }
  if(session.now()<(this.nextFeedRefreshAt||0))return waiting;
  await this.consent(t);await this.verifyBinding(t);await this.fresh(s,t,owned);this.assert(t,owned);
  try{
   const returned=await this.android.backBumblePhotoViewer(()=>{try{this.assert(t,owned);return true}catch{return false}},()=>{
    this.assert(t,owned);this.bumbleViewerBack={runId:session.runId,count:session.count,key};
    this.nextFeedRefreshAt=session.now()+300000;this.persist();this.assert(t,owned);
   });
   this.assert(t,owned);if(!returned)return waiting;
   await this.pauseFor(450,t);this.assert(t,owned);const after=await this.read(t);this.assert(t,valid);
   if(after.kind==='empty'||(after.kind==='profile'&&after.identity))return {retryAfter:1000,phase:'checking next profile'};
  }catch(error){
   this.assert(t,valid);
   if(!transientRead.has(error.code))throw error;
  }
  this.reason='Waiting to observe Bumble after the reserved Back request. No profile slot was consumed.';return waiting;
 }
 async scrollBumble(s,options,t,valid=()=>true){
  const wheel=this.platform==='bumble'&&this.isManagedPhone(this.binding);
  if(!wheel)return this.android.scrollProfile(options,()=>{try{this.assert(t,valid);return true}catch{return false}});
  const scope=()=>JSON.stringify([this.binding,this.config,this.session.config,this.session.runId,this.session.count,this.reservedCount,this.session.endsAt,this.lastAction]);
  const expected=scope(),owned=()=>valid()&&scope()===expected&&!this.draft&&this.binding?.serial===t.serial;
  this.assert(t,owned);
  const route=card=>card?.kind==='profile'&&card.actionStrategy==='footer'&&/^[a-f0-9]{64}$/.test(card.bumbleWheelKey||'')&&
   Number.isInteger(card.bumbleWheelPoint?.x)&&Number.isInteger(card.bumbleWheelPoint?.y)&&
   !card.controls?.composer&&!card.controls?.sendLike&&!card.controls?.sendMessage&&!card.composerText?.trim();
  if(!this.android.wheelBumbleProfile||!this.android.deviceIdentity||!route(s))throw transientError('The native Bumble wheel surface is unavailable.');
  const key=s.bumbleWheelKey,point={...s.bumbleWheelPoint};
  await this.verifyBinding(t);this.assert(t,owned);
  const current=await this.fresh(s,t,owned);this.assert(t,owned);
  if(this.observedForeground!=='com.bumble.app'||!route(current)||current.bumbleWheelKey!==key||
     current.bumbleWheelPoint.x!==point.x||current.bumbleWheelPoint.y!==point.y)
   throw transientError('The native Bumble wheel surface changed.');
  const amount=Math.max(1,Math.min(4,Math.round(options.fraction*6)));
  await this.android.wheelBumbleProfile(point,()=>{try{this.assert(t,owned);return true}catch{return false}},options.direction,amount);
  this.assert(t,owned);
 }
 async repositionBumbleFooter(s,t,valid=()=>true){
  await this.verifyBinding(t);const current=await this.fresh(s,t,valid);this.assert(t,valid);
  if(!current.footerScrollSurface)throw transientError('The Bumble footer scroll surface changed.');
  await this.scrollBumble(current,{fraction:.2,direction:'up',duration:550,surface:current.footerScrollSurface},t,valid);
  await this.pauseFor(450,t);this.assert(t,valid);
  const after=await this.read(t);this.assert(t,valid);
  if(after.kind!=='profile'||after.actionStrategy!=='footer'||after.footerScrollSurface||
     !after.controls.profileLike||!after.controls.profilePass)
   throw Error('The ordinary Bumble buttons are still unavailable after repositioning. Check the phone before resuming.');
  return after;
 }
 async reviewBumble(t,sleep,observed){
  this.reviewContext=null;this.selectedPhoto=null;await this.load(t);
  // When review needs no gesture, the current main card can go directly to
  // footerBumble's independent fresh read before its first scroll or vote.
  const reuseMain=sleep&&observed?.kind==='profile'&&observed===this.screen&&observed.actionStrategy==='footer'
   &&observed.identity&&observed.controls.like&&(!this.config.swipe.scrollProfile||this.config.scrollMax===0);
  let s=reuseMain?observed:await this.dismissBumbleReminder(await this.read(t),t);
  const contexts=new Set();let original;
  const verify=()=>{if(s.kind!=='profile')throw transientError(s.reason||'Bumble profile review was interrupted.');if(original&&((s.name&&s.name!==original.name)||(s.profileDiscriminator&&original.profileDiscriminator&&s.profileDiscriminator!==original.profileDiscriminator)))throw transientError('Bumble profile changed during review.');contexts.add(s.context?.bio||'')};verify();
  const move=async(direction,fraction,dwell=true)=>{
   if(s.footerScrollSurface){s=await this.repositionBumbleFooter(s,t);verify();return}
   if(dwell&&this.config.swipe.browsePhotos)await this.pauseFor(1000*(this.config.swipe.minPhotoSeconds+this.random()*(this.config.swipe.maxPhotoSeconds-this.config.swipe.minPhotoSeconds)),t,sleep);
   await this.scrollBumble(s,{fraction,direction,duration:Math.round(300+this.random()*400)},t);this.assert(t);await this.pauseFor(450,t,sleep);s=await this.read(t);verify();
  };
  // A session may begin halfway down a profile. Return to its main photo first.
  for(let i=0;!s.controls.like&&i<24;i++)await move('down',.65,false);
  this.supported(s,['profile']);if(!s.controls.like)throw transientError("Could not verify Bumble’s main profile photo.");
  original=s;
  const n=this.config.swipe.scrollProfile?this.config.scrollMin+Math.floor(this.random()*(this.config.scrollMax-this.config.scrollMin+1)):0;
  for(let i=0;i<n;i++)await move('up',this.config.fractionMin+this.random()*(this.config.fractionMax-this.config.fractionMin));
  // Session review and voting share one serialized device operation. Recheck
  // its last observed screen before continuing toward the ordinary voting row.
  if(sleep&&original.actionStrategy==='footer'&&s.actionStrategy==='footer'){
   return {...original,reviewEndpoint:s};
  }
  for(let i=0;!s.controls.like&&i<24;i++)await move('down',.65,false);
  if(!s.controls.like||s.identity!==original.identity)throw transientError("Bumble profile changed during review. Nothing was swiped.");
  this.reviewContext={identity:s.identity,screenKey:s.screenKey,context:{name:s.name,bio:[...contexts].filter(Boolean).join('\n').slice(0,12000),history:[]}};this.notify();return s;
 }
 async reconcileBumble(original,t,valid){if(this.platform!=='bumble')return false;return this.reconcilePending(original,t,valid)}
 async reconcilePending(original,t,valid,verification=false){
  this.assert(t,valid);
  if(!this.lastAction||this.lastAction.identity!==original.identity||this.lastAction.name!==original.name)return false;
  await this.verifyBinding(t);this.assert(t,valid);
  const pending=this.lastAction,session=this.session;
  const observe=async()=>{
   let observed=await this.read(t);this.assert(t,valid);
   if(this.platform==='bumble')observed=await this.dismissBumbleReminder(observed,t,valid);this.assert(t,valid);
   if(this.observeRequiredConfirmation(observed))throw transientError('The required confirmation remains protected.','MOBILE_CONFIRMATION_PENDING');
   return observed;
  };
  try{
  // Observe the stalled original card again. No swipe, Like, or message is retried.
  const changeKey=observed=>observed.kind==='empty'?'empty':observed.kind==='profile'&&observed.identity&&observed.identity!==original.identity&&(observed.name!==original.name||(this.platform==='bumble'&&distinctBumbleProfile(original,observed)))?JSON.stringify([observed.identity,observed.name,observed.profileDiscriminator]):null;
  let current=await observe();
  if(verification&&current.kind==='blocked'&&this.recoverAfterReboot&&await this.recoverBumbleReboot(current,t,valid,true))return false;
  if(verification&&await this.recoverTerminalHinge(current,t,valid))return false;
  const unidentified=card=>card.kind==='profile'&&card.name&&card.name!==original.name&&!card.identity&&
   (card.photos||[]).every(p=>p.key&&p.bounds&&!p.like&&!p.text)&&!card.prompts?.length&&Boolean(card.reviewScrollSurface||this.identityWheelRoute(card)||this.pendingVideoWheelRoute(card))&&!card.controls?.composer&&!card.controls?.sendLike&&!card.composerText?.trim();
  if(this.platform==='hinge'&&this.loaded&&this.checkpointStore&&pending?.kind==='like'&&unidentified(current)&&
     this.config.swipe.scrollProfile&&(verification||session.status==='running')&&session.now()>=(this.nextFeedRefreshAt||0)){
   const priorValid=valid,epoch=session.epoch,name=current.name;
   const scope=()=>JSON.stringify([session.runId,session.count,this.reservedCount,session.endsAt,session.config,this.config,this.binding,pending]);
   const expected=scope();
   const owned=()=>priorValid()&&session.epoch===epoch&&(verification||session.status==='running')&&scope()===expected&&
    this.lastAction===pending&&session.count===this.reservedCount&&(verification||(!session.timeExpired()&&!session.reachedProfileLimit()))&&
    !this.draft&&!this.storageError&&(this.visible||(this.config.swipe.allowBackground&&session.config.allowBackground))&&
    this.observedForeground==='co.hinge.app'&&this.screen?.kind==='profile'&&this.screen.name===name&&
    !this.screen.controls?.composer&&!this.screen.controls?.sendLike&&!this.screen.composerText?.trim()&&
    (Boolean(this.screen.identity)||unidentified(this.screen));
   this.assert(t,owned);await this.consent(t);await this.verifyBinding(t);await this.fresh(current,t,owned);this.assert(t,owned);
   // Reserve one bounded evidence pass before any motion, including interrupted
   // passes. The existing cooldown survives restarts and never retries the Like.
   this.nextFeedRefreshAt=session.now()+300000;this.persist();this.assert(t,owned);
   current=await this.identifyProfile(this.screen,t,owned,true);this.assert(t,owned);
   valid=owned; // Retain this scope through the two independent confirmation reads.
  }
  if(current.footerScrollSurface)return false;
  // A footer has no name/photo. Recover observation by scrolling only, retaining
  // the durable action guard until two main-card observations prove transition.
  if(this.platform==='bumble')for(let i=0;current.kind==='profile'&&current.actionStrategy==='footer'&&!current.identity&&i<24;i++){
   // Managed wheel navigation performs its own fresh read after binding checks.
   // Custom touch navigation still needs this independent pre-input observation.
   if(!this.isManagedPhone(this.binding))await this.fresh(current,t,valid);
   this.assert(t,valid);
   await this.scrollBumble(current,{fraction:.65,direction:'down',duration:400},t,valid);
   await this.pauseFor(450,t);this.assert(t,valid);current=await observe();
   if(current.footerScrollSurface)return false;
  }
  const late=changeKey(current);
  const resolved=()=>{this.resolvePending();return true};
  if(late){await this.pauseFor(1000,t);this.assert(t,valid);const confirmed=await observe();if(changeKey(confirmed)!==late)return false;return resolved();}
  if(!this.android.refreshFeed||this.session.now()<(this.nextFeedRefreshAt||0))return false;
  // A changed photo cannot prove a new person, but it must not prevent a read-only refresh.
  const stalledProfile=current.kind==='profile'&&Boolean(current.identity)&&current.name===original.name;
  const stalledLike=this.platform==='hinge'&&current.kind==='like'&&current.name===original.name&&current.composerTextVerified===true&&!current.composerText?.trim();
  // A video endpoint can have neither identity nor any safe scrolling route.
  // Native Discover chrome grants navigation only; it never proves a new person.
  // A passive text point is not a wheel route without two motion landmarks.
  // Only the parser's explicit null frame means insufficient evidence; missing
  // or malformed frame/point metadata still cannot authorize this fallback.
  const noWheelRoute=card=>!card.reviewWheelPoint||(card.reviewScrollFrame===null&&
   ['x','y'].every(key=>Number.isInteger(card.reviewWheelPoint[key])&&card.reviewWheelPoint[key]>=24&&card.reviewWheelPoint[key]<=16360));
  const routeLess=card=>card.kind==='profile'&&card.name&&card.name!==original.name&&!card.identity&&
   /^[a-f0-9]{64}$/.test(card.recoveryChromeKey)&&!card.photos?.length&&!card.prompts?.length&&
   !card.reviewScrollSurface&&noWheelRoute(card)&&!card.recoveryDrag&&
   !Object.values(card.controls||{}).some(Boolean)&&!card.composerText?.trim();
  const emptySheet=card=>card.kind==='blocked'&&/^[a-f0-9]{64}$/.test(card.emptySheetKey)&&!card.name&&!card.identity&&
   !card.photos?.length&&!card.prompts?.length&&!Object.values(card.controls||{}).some(Boolean)&&!card.composerText?.trim();
  const pendingRefreshOwner=()=>this.platform==='hinge'&&this.loaded&&this.checkpointStore&&pending?.kind==='like'&&
   this.isManagedPhone(this.binding)&&(verification||session.status==='running')&&session.count===this.reservedCount&&
   (verification||(!session.timeExpired()&&!session.reachedProfileLimit()))&&this.config.mode==='like'&&
   this.config.swipe.likeRatio===1&&session.config.likeRatio===1&&!this.config.autoOpeners&&!this.config.autoSend&&
   !this.draft&&!this.storageError&&(this.visible||(this.config.swipe.allowBackground&&session.config.allowBackground));
  let beforeStop,sheetRecovery=false;
  if((routeLess(current)||emptySheet(current))&&pendingRefreshOwner()){
   sheetRecovery=emptySheet(current);
   const priorValid=valid,epoch=session.epoch,name=current.name,chrome=current.recoveryChromeKey,sheet=current.emptySheetKey;
   const sameEndpoint=card=>sheetRecovery?emptySheet(card)&&card.emptySheetKey===sheet:
    routeLess(card)&&card.name===name&&card.recoveryChromeKey===chrome;
   const scope=()=>JSON.stringify([session.runId,session.count,this.reservedCount,session.endsAt,session.config,this.config,this.binding,pending]);
   const expected=scope(),owned=()=>priorValid()&&session.epoch===epoch&&this.lastAction===pending&&scope()===expected&&pendingRefreshOwner();
   beforeStop=async()=>{
    this.assert(t,owned);await this.consent(t);await this.verifyBinding(t);
    const observed=await observe();this.assert(t,owned);
    // Timers may change screenKey. Revalidate native ownership instead; a newly
    // identified card aborts relaunch and returns to ordinary two-read reconciliation.
    if(this.observedForeground!=='co.hinge.app'||!sameEndpoint(observed))
     throw transientError('The native Hinge endpoint changed before refresh.','MOBILE_SCREEN_CHANGED');
   };
   // An empty sheet can be a brief post-send transition. Observe a settling
   // interval before reserving any restart; never tap its full-window backdrop.
   if(sheetRecovery){this.assert(t,owned);await this.pauseFor(30000,t);this.assert(t,owned);}
   await beforeStop();valid=owned;
  }else{
   if(!stalledProfile&&!stalledLike)return false;
   await this.verifyBinding(t);await this.fresh(current,t,valid);this.assert(t,valid);
   this.lastAction.refreshAttempted=true;
  }
  this.skipOffer=null;this.nextFeedRefreshAt=this.session.now()+300000;this.persist();this.assert(t,valid);
  if(this.session.status==='running'){this.session.phase='checking swipe result';this.notify()}
  await this.android.refreshFeed(this.platform,()=>{try{this.assert(t,valid);return true}catch{return false}},ms=>this.wait(ms,t.signal),beforeStop);this.assert(t,valid);
  let candidate=null;
  for(let i=0;i<6;i++){
   await this.pauseFor(1000,t);this.assert(t,valid);const observed=await observe();
   const key=sheetRecovery&&observed.kind!=='profile'?null:changeKey(observed);
   if(key&&key===candidate)return resolved();
   candidate=key;
   if(observed.kind!=='blocked'&&!key)return false;
  }
  return false;
  }catch(error){
   this.assert(t);if(this.storageError||error.code==='MOBILE_STORAGE_FAILURE')throw error;
   if(error.code==='MOBILE_CONFIRMATION_PENDING')return false;
   // Fresh-read or bounded-navigation helpers stop immediately on a new sheet.
   // Preserve that observation even when it interrupted their original proof.
   if(this.lastAction===pending&&this.observeRequiredConfirmation(this.screen))return false;
   throw error;
  }
 }
 async footerBumble(kind,original,t,valid,commit){
  if(this.config.mode!=='like')throw Error('Choose plain Likes for Bumble.');
  let s=await this.fresh(original.reviewEndpoint||original,t,valid);const key=kind==='like'?'profileLike':'profilePass';
  const {swipe,scrollMax}=this.config,run=this.session;
  const directToFooter=original.reviewEndpoint&&run.status==='running'&&this.isManagedPhone(this.binding)&&
   !swipe.browsePhotos&&!run.config.browsePhotos&&(scrollMax===0||(!swipe.scrollProfile&&!run.config.scrollProfile));
  for(let i=0;!s.controls?.[key]&&i<24;i++){
   if(s.footerScrollSurface)s=await this.repositionBumbleFooter(s,t,valid);
   else{
    this.assert(t,valid);await this.scrollBumble(s,{fraction:.65,direction:'up',duration:directToFooter?250:400},t,valid);
    // UIAutomator waits for idle when reading the new viewport.
    if(!directToFooter)await this.pauseFor(450,t);
    this.assert(t,valid);s=await this.read(t);this.assert(t,valid);
   }
   if(s.kind!=='profile'||s.actionStrategy!=='footer')throw transientError('Bumble footer review was interrupted.');
   if((s.name&&s.name!==original.name)||(s.profileDiscriminator&&original.profileDiscriminator&&s.profileDiscriminator!==original.profileDiscriminator))throw transientError('Bumble profile changed during footer review.');
  }
  if(!s.controls?.[key])throw transientError('Bumble ordinary Like footer was not reached within the review limit.');
  s=await this.fresh(s,t,valid);this.assert(t,valid);
  this.reserveAction({kind,identity:original.identity,name:original.name,profileDiscriminator:original.profileDiscriminator||null});
  const pending=this.lastAction,count=pending.count,epoch=run.epoch;
  const scope=()=>JSON.stringify([run.runId,run.endsAt,run.config,this.config,this.binding,this.reservedCount,
   run.nextBreakAt,run.breakUntil,this.resumeRevision]);
  const expected=scope(),action=JSON.stringify({...pending,issued:undefined}),progress=JSON.stringify(this.verificationProgress);
  let issued=false,acknowledged=false,exhausted;
  try{
   await this.finalTap(s.controls[key],t,valid,()=>{issued=true},kind);acknowledged=true;this.assert(t,valid);
   try{await this.transition(original,t,valid,false,kind==='like'&&run.status==='running'&&this.isManagedPhone(this.binding))}catch(error){
    if(error.code!=='MOBILE_BUMBLE_FOOTER_UNCONFIRMED')throw error;
    exhausted=error;
   }
  }finally{if(issued)commit()}
  if(exhausted){
   // Continue only this acknowledged, already committed Like. Keeping the work
   // in the same Session act avoids both the pending retry delay and an implicit
   // second commit; the next Like still receives its full configured delay.
   const base=()=>valid()&&this.platform==='bumble'&&kind==='like'&&this.loaded&&this.checkpointStore&&
    !this.shuttingDown&&!this.storageError&&this.verificationArmed&&run.status==='running'&&run.epoch===epoch&&
    scope()===expected&&run.count===count&&this.reservedCount===count&&!run.timeExpired()&&
    Number.isSafeInteger(run.config.maxSwipes)&&count<run.config.maxSwipes&&
    run.breakUntil==null&&(!run.config.breaksEnabled||run.count<run.nextBreakAt)&&
    this.isManagedPhone(this.binding)&&this.binding.serial===t.serial&&this.config.mode==='like'&&
    this.config.swipe.likeRatio===1&&run.config.likeRatio===1&&!this.config.autoOpeners&&!this.config.autoSend&&
    !this.draft&&!this.selectedPhoto&&!this.selectedPrompt&&!this.reviewContext&&!this.skipOffer&&!this.openerArmed&&
    (this.visible||(this.config.swipe.allowBackground&&run.config.allowBackground));
   const held=()=>base()&&this.lastAction===pending&&pending.issued===true&&!pending.confirmation&&
    pending.runId===run.runId&&pending.sessionEndsAt===run.endsAt&&JSON.stringify({...pending,issued:undefined})===action&&
    JSON.stringify(this.verificationProgress)===progress&&this.verificationProgress?.runId===run.runId&&
    this.verificationProgress.count===count-1;
   const observation=card=>anonymousBumbleFooter(card)||card?.kind==='empty'||
    (card?.kind==='profile'&&card.identity&&card.identity!==pending.identity&&
     (card.name!==pending.name||distinctBumbleProfile(pending,card)));
   const owned=()=>held()&&this.observedForeground==='com.bumble.app'&&observation(this.screen)&&
    !this.screen.controls?.composer&&!this.screen.controls?.sendLike&&!this.screen.controls?.sendMessage&&!this.screen.composerText?.trim();
   if(!acknowledged||!owned()||!anonymousBumbleFooter(this.screen))throw exhausted;
   await this.consent(t);this.assert(t,owned);
   // Preserve the independent entry observation from the usual next sessionStep.
   await this.read(t);this.assert(t,owned);
   if(!await this.reconcilePending(pending,t,owned))throw exhausted;
   // resolvePending deliberately retires held(). Check the resolved ledger and
   // unchanged run separately, without reusing the old pending-action predicate.
   this.assert(t,()=>base()&&!this.lastAction&&this.verificationProgress?.runId===run.runId&&
    this.verificationProgress.count===count&&!this.completionVerification);
  }
  return this.snapshot();
 }
 async swipeBumble(kind,s,t,valid,commit){
  if(this.config.mode!=='like')throw Error('Bumble Compliment/comment automation is not verified. Choose plain Likes.');
  this.supported(s,['profile']);const control=kind==='like'?s.controls.like:s.controls.skip,direction=kind==='like'?'right':'left';
  if(control?.direction!==direction)throw Error('The Bumble swipe card is not verified.');
  await this.fresh(s,t,valid);let issuedCount=0,confirmed=false,reminderDismissed=false;
  try{
    let issued=false;
    const onIssued=()=>{if(!issued){issued=true;issuedCount++;this.markActionIssued()}};
    this.reserveAction({kind,identity:s.identity,name:s.name,profileDiscriminator:s.profileDiscriminator||null});
    await this.android.swipeProfile(direction,control.bounds,()=>{try{this.assert(t,valid);return true}catch{return false}},onIssued);onIssued();
    let candidate=null,candidateReads=0;
    for(let i=0;i<5;i++){
     await this.wait(700,t.signal);this.assert(t,valid);let after=await this.read(t);this.assert(t,valid);
     if(dismissibleBumbleScreens.has(after.kind)){
      if(reminderDismissed)throw Error('Bumble popup reappeared. No further action was attempted.');
      reminderDismissed=true;after=await this.dismissBumbleReminder(after,t,valid);
     }
     if(after.kind==='swipeConfirm'&&after.swipeDirection===direction&&!confirmed){confirmed=true;candidate=null;candidateReads=0;await this.confirmPendingAction(after,after.controls.confirm,t,valid);continue;}
     if(after.kind==='empty'||(after.kind==='profile'&&after.identity&&after.identity!==s.identity&&after.name!==s.name)||distinctBumbleProfile(s,after)){
      const key=JSON.stringify([after.kind,after.identity,after.name,after.profileDiscriminator]);candidateReads=key===candidate?candidateReads+1:1;candidate=key;
      if(candidateReads>=2){this.resolvePending();return this.snapshot()}
     }else{candidate=null;candidateReads=0}
     if(after.kind==='blocked')throw Error('Bumble action transition requires attention. '+after.reason);
    }
   // An unchanged card is an uncertain result, never permission to charge another gesture.
   if(await this.reconcileBumble(s,t,valid))return this.snapshot();
   throw Error('Could not confirm the Bumble swipe transition. It will not be retried on this profile.');
  }finally{if(issuedCount){commit(issuedCount);for(let i=0;i<issuedCount;i++)await this.record(kind)}}
 }
 async scrollHinge(s,options,t,valid=()=>true,requireReviewSurface=false){
  const surfaceKey=requireReviewSurface?'reviewScrollSurface':'scrollSurface';
  const anchored=this.platform==='hinge'&&s.kind==='profile'&&(requireReviewSurface||s.scrollSurface!==undefined);
  const binding=this.binding;
  const current=()=>valid()&&(!anchored||(binding?.serial===t.serial&&this.binding?.serial===t.serial&&this.binding.avd===binding.avd));
  this.assert(t,valid);
  if(anchored){
   if(requireReviewSurface&&!s[surfaceKey])throw alternativeUnavailable();
   if(!s[surfaceKey]||!current()||!this.android.deviceIdentity)throw transientError('A safe profile scroll surface requires the current bound phone.');
   await this.verifyBinding(t);
   s=await this.fresh(s,t,current);
   if(!s[surfaceKey])throw transientError('The profile scroll surface changed.');
   options={...options,surface:s[surfaceKey]};
  }
  await this.android.scrollProfile(options,()=>{try{this.assert(t,current);return true}catch{return false}});
  this.assert(t,current);return s;
 }
 identityWheelRoute(s){
  return Boolean(this.android.wheelDiscover&&this.android.deviceIdentity&&
   Number.isInteger(s.reviewWheelPoint?.x)&&Number.isInteger(s.reviewWheelPoint?.y)&&wheelLandmarks(s.reviewScrollFrame));
 }
 pendingVideoWheelRoute(s){
  const run=this.session,pending=this.lastAction,route=s.pendingVideoWheel;
  return Boolean(this.platform==='hinge'&&this.loaded&&this.checkpointStore&&!this.storageError&&!this.shuttingDown&&
   this.isManagedPhone(this.binding)&&this.binding?.serial===this.android.serial&&this.binding.avd&&
   ['running','paused','complete'].includes(run.status)&&Number.isSafeInteger(run.count)&&run.count>0&&run.count===this.reservedCount&&
   pending?.kind==='like'&&pending.issued===true&&pending.identity&&pending.name&&pending.runId===run.runId&&
   pending.count===run.count&&pending.sessionEndsAt===run.endsAt&&!pending.confirmation&&
   this.verificationProgress?.runId===run.runId&&this.verificationProgress.count===run.count-1&&
   this.config.mode==='like'&&this.config.swipe.likeRatio===1&&run.config.likeRatio===1&&isDeepStrictEqual(this.config.swipe,run.config)&&
   this.config.swipe.scrollProfile&&!this.config.autoOpeners&&!this.config.autoSend&&!this.openerArmed&&!this.draft&&
   (run.status==='running'||(!this.selectedPhoto&&!this.selectedPrompt))&&!this.reviewContext&&!this.skipOffer&&
   (this.visible||(this.config.swipe.allowBackground&&run.config.allowBackground))&&this.observedForeground==='co.hinge.app'&&
   s.kind==='profile'&&!s.identity&&s.name&&s.name!==pending.name&&!s.photos?.length&&!s.prompts?.length&&
   !Object.values(s.controls||{}).some(Boolean)&&!s.composerText?.trim()&&/^[a-f0-9]{64}$/.test(s.recoveryChromeKey||'')&&
   this.android.wheelDiscover&&this.android.deviceIdentity&&Number.isInteger(route?.point?.x)&&Number.isInteger(route?.point?.y)&&
   route.point.x>=24&&route.point.y>=24&&/^[a-f0-9]{64}$/.test(route.frame?.ownerKey||'')&&
   route.frame.chromeKey===s.recoveryChromeKey&&wheelLandmarks(route.frame));
 }
 async identifyProfile(s,t,valid=()=>true,requireReviewSurface=false){
  if(this.platform!=='hinge'||s.kind!=='profile'||s.identity||(s.photos?.length&&!requireReviewSurface)||!s.name||!this.config.swipe.scrollProfile)return s;
  const name=s.name;
  // A running Like can retain its automatically selected photo or prompt.
  // Keep that exact selection throughout this pending-only navigation pass;
  // paused manual selections are excluded by pendingVideoWheelRoute().
  const selectionScope=()=>JSON.stringify([this.selectedPhoto,this.selectedPrompt,this.reviewContext,this.skipOffer]);
  const expectedSelection=selectionScope();
  // Pending-action evidence may cross a long video and poll before a static card.
  // Its caller reserves the durable cooldown and requires a safe route per move.
  const moveLimit=requireReviewSurface?8:3;
  for(let i=0;i<moveLimit&&!s.identity;i++){
   this.assert(t,valid);
   let wheel=null;
   const pendingWheel=requireReviewSurface&&!this.identityWheelRoute(s)&&this.pendingVideoWheelRoute(s);
   if(!s.reviewScrollSurface&&(this.identityWheelRoute(s)||pendingWheel)){
    // Ordinary discovery cannot replenish navigation spent by an unresolved rejection.
    if(!requireReviewSurface&&this.scopedPhotoRejection(t)?.attempted)throw alternativeUnavailable();
    await this.verifyBinding(t);const before=await this.fresh(s,t,valid);this.assert(t,valid);
    const route=pendingWheel?before.pendingVideoWheel:{point:before.reviewWheelPoint,frame:before.reviewScrollFrame};
    if(before.reviewScrollSurface||!(pendingWheel?this.pendingVideoWheelRoute(before):this.identityWheelRoute(before))||before.name!==name||
       !isDeepStrictEqual(route,pendingWheel?s.pendingVideoWheel:{point:s.reviewWheelPoint,frame:s.reviewScrollFrame}))
     throw transientError('The safe identity-review wheel route changed.');
    wheel={frame:route.frame,pending:pendingWheel};
    const owned=()=>valid()&&(!pendingWheel||(this.pendingVideoWheelRoute(before)&&selectionScope()===expectedSelection));
    await this.android.wheelDiscover(route.point,()=>{try{this.assert(t,owned);return true}catch{return false}});
   }else await this.scrollHinge(s,{fraction:.45,duration:450,direction:'up'},t,valid,requireReviewSurface);
   await this.pauseFor(450,t);this.assert(t,valid);s=await this.read(t);this.assert(t,valid);
   if(s.kind!=='profile')throw transientError('Profile evidence review interrupted: '+(s.reason||'Unrecognized screen.'));
   if(s.name!==name)throw transientError("Profile changed during identity review.");
   if(wheel&&!wheelAdvanced(wheel.frame,wheel.pending?s.pendingVideoWheel?.frame:s.reviewScrollFrame))
    throw transientError('The identity-review wheel movement was not confirmed. Its pending action remains protected.');
  }
  return s;
 }
 scopedPhotoRejection(t){
  const hint=this.rejectedPhoto;
  return hint&&sameSessionRun(this.session,hint.runId,hint.endsAt)&&hint.count===this.session.count&&hint.serial===t.serial&&hint.avd===(this.binding?.avd||null)?hint:null;
 }
 resumablePendingProfile(s,t){
  const run=this.session,pending=this.lastAction;
  if(this.platform!=='hinge'||!this.loaded||!this.checkpointStore||this.shuttingDown||this.storageError||run.status!=='paused'||
     !this.isManagedPhone(this.binding)||this.binding?.serial!==t.serial||!this.binding.avd||
     !Number.isSafeInteger(run.count)||run.count<1||run.count!==this.reservedCount||run.timeExpired()||run.reachedProfileLimit()||
     pending?.kind!=='like'||pending.issued!==true||!pending.identity||!pending.name||pending.runId!==run.runId||
     pending.count!==run.count||pending.sessionEndsAt!==run.endsAt||(pending.confirmation&&pending.confirmation.issued!==true)||
     this.verificationProgress?.runId!==run.runId||this.verificationProgress.count!==run.count-1||
     this.config.mode!=='like'||this.config.swipe.likeRatio!==1||run.config.likeRatio!==1||
     !isDeepStrictEqual(this.config.swipe,run.config)||!this.config.swipe.allowBackground||!run.config.allowBackground||
     this.config.autoOpeners||this.config.autoSend||this.openerArmed||this.draft||this.selectedPhoto||this.selectedPrompt||this.reviewContext||this.skipOffer||
     this.observedForeground!=='co.hinge.app'||s.kind!=='profile'||s.identity||!s.name||s.name===pending.name||
     !/^[a-f0-9]{64}$/.test(s.recoveryChromeKey)||Object.values(s.controls||{}).some(Boolean)||s.composerText?.trim()||s.prompts?.length)return false;
  // Native chrome permits observation, not a vote. Only defer endpoints already
  // handled by the worker's bounded unidentified/route-less pending recovery.
  const unidentified=(s.photos||[]).every(p=>p.key&&p.bounds&&!p.like&&!p.text)&&
   this.config.swipe.scrollProfile&&Boolean(s.reviewScrollSurface||this.identityWheelRoute(s)||this.pendingVideoWheelRoute(s));
  const noWheelRoute=!s.reviewWheelPoint||(s.reviewScrollFrame===null&&
   ['x','y'].every(key=>Number.isInteger(s.reviewWheelPoint[key])&&s.reviewWheelPoint[key]>=24&&s.reviewWheelPoint[key]<=16360));
  return unidentified||(!s.photos?.length&&!s.reviewScrollSurface&&noWheelRoute&&!s.recoveryDrag);
 }
 heldReviewEndpoint(s,t){
  const hint=this.scopedPhotoRejection(t);
  if(!hint?.attempted||s.kind!=='profile'||!s.screenKey||!s.name||nameDigest(s.name)!==hint.nameDigest)return false;
  if(s.screenKey===hint.heldRevision)return true;
  // Observe an unidentified restored poll without attempting any discovery gesture in start().
  const restoredPoll=hint.promptScan==='spent'&&hint.heldIdentity===null&&hint.promptMovesRemaining===undefined&&!s.identity&&!s.photos?.length;
  return (hint.promptScan==='moving'||restoredPoll)&&this.observedForeground==='co.hinge.app'&&this.binding?.serial===t.serial&&
   !this.lastAction&&!this.draft&&this.session.count===this.reservedCount&&!this.session.reachedProfileLimit()&&!this.session.timeExpired();
 }
 matchesRejectedPhoto(s,h,includeEndpoint=true){
  if(!s.name||nameDigest(s.name)!==h.nameDigest)return false;
  return (s.identity===h.sourceIdentity&&visibleFingerprint(s,h.visual))||
   (s.identity===h.entryIdentity&&(!h.entryVisual||visibleFingerprint(s,h.entryVisual)))||
   (includeEndpoint&&h.heldIdentity!==null&&s.identity===h.heldIdentity);
 }
 async reviewHeldPrompt(s,hint,t,valid,sleep,refreshedEntry=false){
  const session=this.session,epoch=session.epoch;
  const owned=()=>valid()&&session.status==='running'&&session.epoch===epoch&&!session.timeExpired()&&
   this.scopedPhotoRejection(t)===hint&&this.binding?.serial===t.serial&&this.reservedCount===session.count&&
   !session.reachedProfileLimit()&&!this.lastAction&&!this.draft&&!this.storageError&&
   session.config.likeRatio===1&&this.config.mode==='like'&&this.config.swipe.scrollProfile&&
   !(session.config.breaksEnabled&&(session.breakUntil||session.count>=session.nextBreakAt));
  const official=card=>this.observedForeground==='co.hinge.app'&&card.kind==='profile'&&card.screenKey&&card.name&&
   nameDigest(card.name)===hint.nameDigest&&!card.composerText?.trim()&&!card.controls?.composer&&!card.controls?.sendLike;
  const nativePrompt=card=>{
   if(!card.identity||card.controls?.skip?.label!=='Skip '+card.name)return null;
   const prompts=card.prompts||[];
   return prompts.find(p=>p.key&&typeof p.text==='string'&&p.text.length>0&&p.like?.key&&p.like.label==='Like prompt'&&
    prompts.filter(other=>other.text===p.text).length===1);
  };
  const route=card=>{
   if(card.reviewScrollSurface)return 'drag';
   const p=card.reviewWheelPoint;
   return this.android.wheelDiscover&&Number.isInteger(p?.x)&&Number.isInteger(p?.y)&&wheelLandmarks(card.reviewScrollFrame)?'wheel':null;
  };
  const refresh=this.heldPromptRefresh;
  const entryRoute=card=>exactRejectedEntry(card,hint)&&card.reviewScrollSurface&&
   ['x','y','width','height'].every(k=>Number.isInteger(card.reviewScrollSurface[k]))&&
   card.reviewScrollSurface.width>0&&card.reviewScrollSurface.height>0;
  const entryReady=()=>!hint.entryPromptScan&&!hint.promptRecovery&&this.exhaustedReview(t)===hint&&
   this.isManagedPhone(this.binding)&&refresh?.hint===hint&&refresh.epoch===epoch&&session.now()<refresh.until;
  const legacy=!refreshedEntry&&hint.promptScan==='spent';
  const legacyRoute=card=>{
   if(hint.promptMovesRemaining!==undefined||!hint.heldRevision||nativePrompt(card)||!route(card))return false;
   if(card.screenKey===hint.heldRevision)return hint.heldIdentity===(card.identity||null)&&
    (route(card)==='wheel'||card.reviewNewChoiceLane===true);
   // A cold launch may return from an unidentified poll to its original full photo.
   // Rebind that one source exactly. Its image is never a vote target in this scan.
   return hint.heldIdentity===null&&exactRejectedSource(card,hint);
  };
  const eligible=card=>official(card)&&(legacy?legacyRoute(card):Boolean(route(card)||nativePrompt(card)));
  const unreachableEndpoint=card=>!hint.promptScan&&hint.attempted&&this.config.swipe.likeRatio===1&&
   card.screenKey===hint.heldRevision&&(card.identity||null)===hint.heldIdentity&&this.heldInventoryScreen(card,hint)&&
   !route(card)&&!nativePrompt(card);
  if(!owned()||!this.checkpointStore||!this.android.deviceIdentity)throw alternativeUnavailable();
  if(refreshedEntry&&(!entryReady()||!entryRoute(s)))throw alternativeUnavailable();
  const unreachable=unreachableEndpoint(s);
  if(!unreachable&&!eligible(s))throw alternativeUnavailable();
  await this.consent(t);await this.verifyBinding(t);s=await this.fresh(s,t,owned);
  this.assert(t,owned);
  if(refreshedEntry&&(!entryReady()||!entryRoute(s)))throw alternativeUnavailable();
  if(unreachable){
   if(unreachableEndpoint(s)){
    hint.promptScan='spent';hint.promptMovesRemaining=0;this.persist();
   }
   throw alternativeUnavailable();
  }
  if(!eligible(s))throw alternativeUnavailable();
  let remaining=promptMoveLimit;
  const hold=card=>{hint.heldIdentity=card.identity||null;hint.heldRevision=card.screenKey;hint.promptScan='spent';hint.promptMovesRemaining=remaining;this.persist()};
  if(refreshedEntry){hint.entryPromptScan=true;this.heldPromptRefresh=null;}
  if(!legacy)hold(s);
  for(;;){
   const candidate=nativePrompt(s);
   if(candidate){
    // Discard the rejected photo context. This target belongs only to this newly verified Discover card.
    s=await this.fresh(s,t,owned);const fresh=nativePrompt(s);
    if(!official(s)||!fresh||fresh.key!==candidate.key||fresh.text!==candidate.text||fresh.like.key!==candidate.like.key)throw alternativeUnavailable();
    this.selectedPrompt={...fresh,type:'prompt'};this.selectedPhoto=null;
    this.reviewContext={identity:s.identity,screenKey:s.screenKey,alternate:hint,promptScan:true,expectedTarget:this.selectedPrompt,
     context:{name:s.name,bio:s.context?.bio||'',history:[]}};
    this.notify();return s;
   }
   const method=route(s);
   if(!remaining||!method){
    if(remaining&&!method){remaining=0;hold(s)}
    throw alternativeUnavailable();
   }
   if(this.config.swipe.browsePhotos)await this.pauseFor(1000*(this.config.swipe.minPhotoSeconds+this.random()*(this.config.swipe.maxPhotoSeconds-this.config.swipe.minPhotoSeconds)),t,sleep);
   await this.verifyBinding(t);const before=await this.fresh(s,t,owned);
   if(!official(before)||nativePrompt(before)||route(before)!==method||(legacy&&remaining===promptMoveLimit&&!legacyRoute(before)))throw alternativeUnavailable();
   const point=before.reviewWheelPoint;
   if(method==='wheel'&&(point.x!==s.reviewWheelPoint.x||point.y!==s.reviewWheelPoint.y||
      before.reviewScrollFrame.ownerKey!==s.reviewScrollFrame.ownerKey||before.reviewScrollFrame.chromeKey!==s.reviewScrollFrame.chromeKey))throw alternativeUnavailable();
   // Charge the shared budget before dispatch. An interrupted movement is never replayed.
   this.assert(t,owned);hint.promptScan='moving';hint.promptMovesRemaining=--remaining;this.persist();
   const current=()=>{try{this.assert(t,owned);return true}catch{return false}};
   if(method==='wheel')await this.android.wheelDiscover(point,current);
   else await this.android.scrollProfile({fraction:.36,duration:450,direction:'up',surface:before.reviewScrollSurface},current);
   await this.pauseFor(450,t,sleep);s=await this.read(t);this.assert(t,owned);
   if(!official(s)){hint.promptScan='spent';hint.promptMovesRemaining=0;this.persist();throw alternativeUnavailable()}
   const advanced=s.screenKey!==before.screenKey&&(method!=='wheel'||wheelAdvanced(before.reviewScrollFrame,s.reviewScrollFrame));
   if(!advanced)remaining=0;
   hold(s);if(!advanced)throw alternativeUnavailable();
  }
 }
 async review(t,sleep,observed,kind,valid=()=>true){
  if(this.platform==='bumble')return this.reviewBumble(t,sleep,observed);
  this.reviewContext=null;this.selectedPhoto=null;this.selectedPrompt=null;await this.load(t);let s=await this.read(t);
  const automaticPlainLike=kind==='like'&&this.config.mode==='like';
  const hint=automaticPlainLike&&this.session.status==='running'?this.scopedPhotoRejection(t):null;
  if(hint?.attempted&&s.kind==='profile'&&s.name&&nameDigest(s.name)===hint.nameDigest){
   if(hint.promptScan==='moving'){
    // A prior worker may have scrolled before it stopped. Observe its endpoint and retire the pass.
    hint.heldIdentity=s.identity||null;hint.heldRevision=s.screenKey;hint.promptScan='spent';hint.promptMovesRemaining=0;this.persist();throw alternativeUnavailable();
   }
   const held=this.heldReviewEndpoint(s,t);
   if(!hint.promptScan&&hint.heldRevision&&(held||this.matchesRejectedPhoto(s,hint,false)))return this.reviewHeldPrompt(s,hint,t,valid,sleep);
   if(hint.promptScan==='spent'&&hint.promptMovesRemaining===undefined&&(held||hint.heldIdentity===null))return this.reviewHeldPrompt(s,hint,t,valid,sleep);
   if(held)throw alternativeUnavailable();
  }
  s=await this.identifyProfile(s,t,valid);this.supported(s,['profile']);
  const name=s.name,contexts=new Set([s.context?.bio||'']);
  const entry={identity:s.identity,visual:s.photos?.find(p=>photoFingerprint(p.visual))?.visual||null};
  const alternate=hint&&this.matchesRejectedPhoto(s,hint)?hint:null;
  // A photo-derived identity changes on a one-bit drift. Its old name plus image may deny
  // a repeat, but only the independent source/entry binding above can enable a new review.
  const denyAlias=screen=>!alternate&&hint&&screen.name&&nameDigest(screen.name)===hint.nameDigest&&visibleFingerprint(screen,hint.visual);
  if(denyAlias(s))throw alternativeUnavailable();
  if(alternate){
   this.assert(t,valid);
   if(alternate.attempted||this.lastAction||this.draft||this.session.timeExpired()||this.session.reachedProfileLimit(this.reservedCount))throw alternativeUnavailable();
   await this.verifyBinding(t);await this.fresh(s,t,valid);this.assert(t,valid);
   // Charge the single alternative review before any navigation; it never authorizes a vote.
   alternate.attempted=true;this.persist();
  }
  let followingRejected=Boolean(alternate&&s.photos?.length===1&&matchesFingerprint(s.photos[0],alternate.visual));
  const move=async (fraction,direction='up')=>{
   if(this.config.swipe.browsePhotos)await this.pauseFor(1000*(this.config.swipe.minPhotoSeconds+this.random()*(this.config.swipe.maxPhotoSeconds-this.config.swipe.minPhotoSeconds)),t,sleep);
   const before=await this.scrollHinge(s,{fraction,duration:Math.round(300+this.random()*400),direction},t,valid,Boolean(alternate));
   await this.pauseFor(450,t,sleep);s=await this.read(t);
   if(s.kind!=='profile')throw transientError('Profile review interrupted: '+(s.reason||'The current screen is not a recognized profile.'));
   if(s.name!==name)throw transientError("Profile changed during review.");
   if(denyAlias(s))throw alternativeUnavailable();
   if(alternate){
    this.assert(t,valid);
    // Even an ambiguous endpoint belongs to this attempted scroll for denial purposes only.
    alternate.heldIdentity=s.identity||null;alternate.heldRevision=s.screenKey;this.persist();
    const adjacent=direction==='up'&&before.photos?.length===1&&s.photos?.length===1&&
     sameScrollPhoto(scrollPhotos.get(before.photos[0]),scrollPhotos.get(s.photos[0]));
    const continuous=adjacent||s.identity===before.identity||before.photos?.some(p=>visibleFingerprint(s,p.visual)||visibleFingerprint(s,p.visualSquare))||
     before.prompts?.some(p=>p.text&&s.prompts?.some(other=>other.text===p.text));
    if(!s.identity||!continuous)throw alternativeUnavailable();
    followingRejected=s.photos?.length===1&&(matchesFingerprint(s.photos[0],alternate.visual)||(followingRejected&&adjacent));
   }
   contexts.add(s.context?.bio||'');
  };
  const n=this.config.swipe.scrollProfile?this.config.scrollMin+Math.floor(this.random()*(this.config.scrollMax-this.config.scrollMin+1)):0;
  for(let i=0;i<n;i++)await move(this.config.fractionMin+this.random()*(this.config.fractionMax-this.config.fractionMin));
  // Random depth selects a different part of the profile; small bounded adjustments expose a full photo.
  let preferredPrompt=null;
  const targets=()=>{
   // Discover's floating Skip and optional Save buttons are absent in the Like preview.
   const skip=s.controls.skip;
   const overlay=automaticPlainLike&&skip?.label==='Skip '+s.name?profileOverlay(s):null;
   const photos=(s.photos||[]).filter(p=>p.like&&(!overlapsPhotoPatch(p.bounds,overlay)||
    (automaticPlainLike&&this.previewLikeEligible()&&(this.nativePhotoSource(s,p)||hasSourcePreviewProof(previewPhotos.get(p))))));
   const prompts=(s.prompts||[]).filter(p=>p.like).map(p=>({...p,type:'prompt'}));
   if(alternate){
    if(!s.identity)return [];
    // Non-overlapping six-bit match ranges distinguish this candidate from the rejected source.
    return prompts.length?prompts:photos.filter(p=>!followingRejected&&photoFingerprint(p.visual)&&!matchesFingerprint(p,alternate.visual,12)&&
     !photos.some(other=>other!==p&&matchesFingerprint(other,p.visual,12)));
   }
   if(photos.length&&automaticPlainLike&&this.session.status==='running'&&this.session.config.likeRatio===1&&this.config.swipe.likeRatio===1){
    preferredPrompt=uniqueNativePrompt(s);
    if(preferredPrompt)return [{...preferredPrompt,type:'prompt'}];
   }
   return photos.length?photos:prompts;
  };
  let candidates=targets();
  let direction='up';
  const reveal=()=>s.photos?.find(p=>['up','down'].includes(p.revealDirection)&&(!alternate||(!followingRejected&&!matchesFingerprint(p,alternate.visual,12))))?.revealDirection;
  for(let i=0;!candidates.length&&this.config.swipe.scrollProfile&&i<6;i++){const before=s.screenKey;await move(s.photos?.length ? .2 : .55,reveal()||direction);candidates=targets();if(!candidates.length&&s.screenKey===before)direction=direction==='up'?'down':'up';}
  // Reaching a photo at the search boundary still permits two small alignment moves.
  for(let i=0;!candidates.length&&this.config.swipe.scrollProfile&&i<2&&reveal();i++){await move(.2,reveal());candidates=targets();}
  // Videos can keep the screen revision changing at the bottom of a profile.
  // Once forward search is exhausted, return toward earlier photos with a fixed budget.
  const returnToPhotos=!s.photos?.length;
  for(let i=0;!candidates.length&&returnToPhotos&&this.config.swipe.scrollProfile&&i<10;i++){
   await move(reveal() ? .2 : .6,reveal()||'down');
   candidates=targets();
  }
  if(hint&&!alternate&&this.matchesRejectedPhoto(s,hint))throw alternativeUnavailable();
  if(alternate&&!candidates.length)throw alternativeUnavailable();
  if(!candidates.length)throw transientError("No fully visible photo found within the review limit. Scroll manually and read again.");
  const selected=candidates[Math.min(candidates.length-1,Math.floor(this.random()*candidates.length))];this.selectedPhoto=selected.type==='prompt'?null:selected;this.selectedPrompt=selected.type==='prompt'?selected:null;
  this.reviewContext={identity:s.identity,screenKey:s.screenKey,entry,alternate,expectedTarget:alternate?selected:null,
   preferredPrompt,promptEpoch:preferredPrompt?this.session.epoch:null,context:{name,bio:[...contexts].filter(Boolean).join('\n').slice(0,12000),history:[]}};this.notify();return s;
 } async record(kind){await this.service.request('record',{kind,detail:this.platform==='hinge'?'Hinge desktop':'Bumble desktop'})}
 async transition(before,t,valid=()=>true,allowOffer=false,reportBumbleFooter=false){
  let offerHandled=false,evidenceChecked=false,last,candidate=null,candidateReads=0,onlyFooter=true;
  const legacy=this.verificationProgress?.runId!==this.session.runId;
  for(let i=0;i<(allowOffer?6:3);i++){
   await this.wait(700,t.signal);this.assert(t,valid);let after=await this.read(t);this.assert(t,valid);
   if(!evidenceChecked&&after.kind==='profile'&&!after.identity&&after.name&&after.name!==before.name){evidenceChecked=true;after=await this.identifyProfile(after,t,valid);}
   if(this.platform==='bumble'&&dismissibleBumbleScreens.has(after.kind))after=await this.dismissBumbleReminder(after,t,valid);
   last=after;
   onlyFooter=onlyFooter&&anonymousBumbleFooter(after);
   const changed=after.kind==='empty'||(this.platform==='bumble'&&distinctBumbleProfile(before,after))||
    ((after.kind==='profile'||(legacy&&before.kind!=='likeOffer'&&after.kind==='like'))&&after.identity&&(legacy||after.identity!==before.identity)&&after.name!==before.name)||
    (legacy&&after.kind==='conversation'&&after.identity&&after.identity!==before.identity);
   if(changed){const key=JSON.stringify([after.kind,after.identity,after.name,after.profileDiscriminator]);candidateReads=key===candidate?candidateReads+1:1;candidate=key;if(candidateReads>=2){this.resolvePending();return}}else{candidate=null;candidateReads=0}
   if(after.kind==='likeOffer'&&allowOffer&&!offerHandled){
    offerHandled=true;candidate=null;candidateReads=0;
    await this.confirmPendingAction(after,after.controls.sendLike,t,valid);continue;
   }
  }
  const error=Error('Could not confirm the action transition. It will not be retried on this profile.'+(last?.reason?' '+last.reason:''));
  if(reportBumbleFooter&&this.platform==='bumble'&&before.actionStrategy==='footer'&&onlyFooter)error.code='MOBILE_BUMBLE_FOOTER_UNCONFIRMED';
  throw error;
 }
 async submitLike(screen,original,t,valid,commit,verifyForm,previewScope=null,nativeTransaction=false){
  if(previewScope){await this.consent(t);await this.verifyBinding(t);this.assert(t,valid);}
  const fresh=await this.fresh(screen,t,valid);this.assert(t,valid);
  if(verifyForm&&!verifyForm(fresh))throw alternativeUnavailable();
  const action={identity:original.identity,name:original.name};
  if(this.session.status==='running'&&this.config.mode==='like'&&screen.kind==='like'){
   action.kind='like';action.sessionEndsAt=this.session.endsAt;
   if(this.session.runId)action.runId=this.session.runId;
  }
  if(screen.kind==='likeOffer')action.offerKey=screen.screenKey;
  const formStamp=nativeTransaction?JSON.stringify(fresh):null;
  this.reserveAction(action);
  const reserved=previewScope?()=>previewScope.reserved(action):valid;
  const current=()=>reserved()&&(!nativeTransaction||(this.screen===fresh&&JSON.stringify(fresh)===formStamp));
  let issued=false;const onIssued=()=>{if(!issued){issued=true;this.markActionIssued(action)}};
  try{
   this.assert(t,current);
   await this.android.tapControl(screen.controls.sendLike.bounds,()=>{try{this.assert(t,current);return true}catch{return false}},onIssued);onIssued();
   this.draft=null;this.assert(t,current);await this.transition(original,t,reserved,screen.kind!=='likeOffer');
  }finally{if(issued){commit();await this.record('like')}}
  return this.snapshot();
 }
 async act(kind,t,valid=()=>true,commit=()=>{},prepared){
  if(!['like','pass'].includes(kind))throw Error('Unknown mobile action.');await this.load(t);
  if(this.lastAction&&this.session.runId&&this.session.status!=='running')throw Error('Verify the pending action before submitting another manual profile action.');
  if(this.session.runId&&(this.session.reachedProfileLimit(Math.max(this.session.count,this.reservedCount))||this.session.timeExpired()))throw Error('This run reached its profile or time limit. Reset or start an authorized new run before another action.');
  await this.consent(t);await this.verifyBinding(t);let s=prepared||await this.read(t);this.supported(s,kind==='like'?['profile','like','likeOffer']:['profile','like']);
  if(this.lastAction&&(this.lastAction.identity===s.identity||this.lastAction.name===s.name||(s.kind==='likeOffer'&&this.lastAction.offerKey===s.screenKey))){
   if(this.platform!=='bumble'||!distinctBumbleProfile(this.lastAction,s))throw Error('An action was already attempted on this profile. Its result is uncertain; change profiles manually before continuing.');
   // A late transition must be independently re-read before releasing its guard.
   s=await this.fresh(s,t,valid);if(!distinctBumbleProfile(this.lastAction,s))throw Error('Profile evidence changed; the previous action remains uncertain.');this.resolvePending();
  }
  if(this.platform==='bumble')return s.actionStrategy==='footer'?this.footerBumble(kind,s,t,valid,commit):this.swipeBumble(kind,s,t,valid,commit);
  if(s.kind==='like'&&this.platform==='hinge'&&this.loaded&&this.checkpointStore&&this.session.status==='running'&&
   this.config.mode==='like'&&this.config.swipe.likeRatio===1&&this.session.config.likeRatio===1)throw transientError('A fresh source review and acknowledged opener are required before submitting this form.');
  if(s.kind==='likeOffer')return this.submitLike(s,s,t,valid,commit);
  const selection=prepared?this.reviewContext:null;
  const original=s,reviewContext=this.reviewContext?.identity===s.identity&&this.reviewContext.screenKey===s.screenKey?this.reviewContext.context:null;
  if(kind==='pass'){
   await this.fresh(s,t,valid);if(!s.controls.skip)throw Error('No supported Skip control.');this.reserveAction({kind:'pass',identity:s.identity,name:s.name});
   let issued=false;try{await this.finalTap(s.controls.skip,t,valid,()=>{issued=true},'pass');this.assert(t,valid);await this.transition(s,t,valid)}finally{if(issued)commit()}return this.snapshot();
  }
  let verifyForm,previewDispatchScope=null,nativeTransaction=false;
  if(s.kind==='profile'){
   let photo;
   if(selection?.alternate){
    this.assert(t,valid);
    if(this.scopedPhotoRejection(t)!==selection.alternate||this.session.timeExpired()||this.session.count!==selection.alternate.count||
      this.session.reachedProfileLimit(this.reservedCount)||this.draft||this.lastAction)throw alternativeUnavailable();
    const expected=selection.expectedTarget;
    const source=expected.type==='prompt'?s.prompts:s.photos;
    photo=source?.find(p=>p.key===expected.key&&p.like&&(expected.type==='prompt'?p.text===expected.text:p.visual===expected.visual));
    if(!photo)throw alternativeUnavailable();
   }else if(selection?.preferredPrompt){
    s=await this.fresh(s,t,valid);
    photo=uniqueNativePrompt(s);
    const expected=selection.preferredPrompt;
    if(!photo||photo.key!==expected.key||photo.text!==expected.text||photo.like.key!==expected.like.key)
     throw transientError('The reviewed prompt changed. Read the profile again.');
   }else if(prepared&&this.selectedPrompt){
    photo=s.prompts?.find(p=>p.key===this.selectedPrompt.key&&p.like);
    if(!photo)throw transientError('The reviewed prompt is no longer available. Read the profile again.');
   }else{
    photo=this.selectedPhoto&&s.photos?.find(p=>p.key===this.selectedPhoto.key);
    if(!photo){
     const photos=(s.photos||[]).filter(p=>p.like);
     if(photos.length)photo=photos[Math.floor(this.random()*photos.length)];
     else{
      const prompts=(s.prompts||[]).filter(p=>p.like);
      photo=prompts.find(p=>p.key===this.selectedPrompt?.key)||prompts[0];
     }
    }
   }
   if(!photo?.like)throw Error('No supported fully visible photo. Scroll or review again before liking.');this.selectedPhoto=photo;
   const previewOwner=this.previewScope(t,valid),proof=previewOwner()&&hasSourcePreviewProof(previewPhotos.get(photo))?previewPhotos.get(photo):null;
   const nativeSource=Boolean(prepared&&selection&&selection.identity===s.identity&&selection.screenKey===s.screenKey&&
    (!selection.alternate||selection.previewVerification)&&previewOwner()&&this.nativePhotoSource(s,photo));
   const needsPreview=Boolean(selection?.previewVerification||(proof&&overlapsPhotoPatch(photo.bounds,profileOverlay(s))));
   if(selection?.previewVerification&&!proof&&!nativeSource)throw alternativeUnavailable();
   if(nativeSource)await this.tapNativePhoto(s,photo,t,previewOwner,proof);
   else if(proof)await this.tapPreviewSource(s,photo,proof,t,previewOwner);else await this.tap(s,photo.like,t,valid);
   await this.pauseFor(900,t);s=await this.read(t);
   // Native keyboard/form animation can briefly expose conflicting background controls.
   // Reread once, retaining every identity, comment and control check below.
   if(s.kind==='blocked'&&s.reason==='An unfamiliar Like control requires user attention.'){await this.pauseFor(750,t);this.assert(t,valid);s=await this.read(t);}
   if(nativeSource&&selection?.entry&&!selection.alternate&&!this.scopedPhotoRejection(t)&&this.refreshablePhotoForm(s)&&s.name===original.name){
    this.assert(t,previewOwner);s=await this.fresh(s,t,previewOwner);this.assert(t,previewOwner);
    if(!this.refreshablePhotoForm(s)||s.name!==original.name)throw transientError('The unidentifiable photo form changed.');
    // The acknowledged opener binds this rejection to the reviewed source, not
    // the unreadable crop. Reuse the durable alternate-review budget unchanged.
    this.rejectedPhoto={nameDigest:nameDigest(original.name),sourceIdentity:original.identity,visual:photo.visual,entryIdentity:selection.entry.identity,entryVisual:selection.entry.visual,
     heldIdentity:null,heldRevision:null,attempted:false,runId:this.session.runId,endsAt:this.session.endsAt,count:this.session.count,serial:t.serial,avd:this.binding.avd||null};
    this.persist();throw transientError('The cropped photo has insufficient detail. Reopening Discover to review another item on this profile.','MOBILE_PHOTO_MISMATCH');
   }
   this.supported(s,['like']);
   for(let attempt=0;!s.controls.sendLike&&s.composerTextVerified===true&&attempt<2;attempt++){await this.pauseFor(750,t);s=await this.read(t);this.supported(s,['like']);}
   if(selection?.promptScan||selection?.preferredPrompt){
    const owned=()=>selection.promptScan?this.scopedPhotoRejection(t)===selection.alternate:
     this.session.status==='running'&&this.session.epoch===selection.promptEpoch&&this.config.mode==='like'&&
     this.config.swipe.likeRatio===1&&this.session.config.likeRatio===1;
    verifyForm=form=>form.kind==='like'&&form.identity&&form.name===original.name&&form.prompts?.length===1&&
     form.prompts[0].text===photo.text&&!form.photos?.length&&['Send like','Send priority like'].includes(form.controls?.sendLike?.label)&&
     form.composerTextVerified===true&&form.composerText===''&&!this.draft&&!this.lastAction&&
     owned()&&this.reservedCount===this.session.count&&
     !this.session.reachedProfileLimit()&&!this.session.timeExpired();
    if(!verifyForm(s)){
     if(selection.promptScan)throw alternativeUnavailable();
     throw transientError('Could not verify the reviewed prompt and its blank ordinary Like form.');
    }
   }
   if(nativeSource)this.assert(t,previewOwner);
   if(nativeSource){
    verifyForm=form=>previewOwner()&&this.nativePhotoForm(form,original);
    if(!verifyForm(s))throw alternativeUnavailable();
    previewDispatchScope=previewOwner;nativeTransaction=true;
   }else{
   const samePrompt=photo.text&&s.prompts?.some(p=>p.text===photo.text);
   let samePhoto=photo.visual&&s.photos?.some(p=>hashDistance(photo.visual,p.visual)<=6||hashDistance(photo.visual,p.visualSquare)<=6);
   if(!samePhoto&&!photo.text&&(selection?.alternate||s.identity!==original.identity)&&s.name===original.name&&this.config.mode==='like'&&!this.lastAction&&!this.draft&&s.composerTextVerified===true&&s.composerText===''&&s.controls.sendLike&&s.photos?.length===1){
    const preview=photoPatches.get(s.photos[0]);
    const matching=original.photos.filter(p=>sameClippedPhoto(photoPatches.get(p),preview));
    samePhoto=matching.length===1&&matching[0]===photo;
   }
   if(!photo.text&&proof&&(!samePhoto||needsPreview)){
    const matched=this.previewFormMatches(s,original,photo,proof,previewOwner);
    if(matched){samePhoto=true;previewDispatchScope=previewOwner;verifyForm=form=>this.previewFormMatches(form,original,photo,proof,previewOwner);}
    else if(needsPreview)throw alternativeUnavailable();
   }
   if(s.name!==original.name||(photo.text?!samePrompt:((selection?.alternate||s.identity!==original.identity)&&!samePhoto))){
    if(selection?.alternate)throw alternativeUnavailable();
    if(selection?.entry&&!photo.text&&photoFingerprint(photo.visual)&&s.name===original.name&&this.resumableLike(s)&&
      this.session.status==='running'&&this.session.config.likeRatio===1&&this.binding?.serial===t.serial&&
      !this.draft&&!this.lastAction&&this.session.count===this.reservedCount){
     this.assert(t,valid);
     this.rejectedPhoto={nameDigest:nameDigest(original.name),sourceIdentity:original.identity,visual:photo.visual,entryIdentity:selection.entry.identity,entryVisual:selection.entry.visual,
      heldIdentity:null,heldRevision:null,attempted:false,...(this.session.runId?{runId:this.session.runId}:{}),endsAt:this.session.endsAt,count:this.session.count,serial:t.serial,avd:this.binding.avd||null};
     this.persist();throw transientError('The selected photo could not be verified in the Like form.','MOBILE_PHOTO_MISMATCH');
    }
    throw transientError("Could not verify the selected profile/photo or prompt in the Like confirmation.");
   }
   }
  }
  if(s.composerTextVerified===false)throw Error('The comment field cannot be verified. Nothing was sent.');
  if(s.composerText?.trim())throw Error('An existing comment is present. Review or clear it manually first.');
  if(this.config.mode==='comment'){
   if(!s.controls.comment)throw Error('Photo comments are unavailable on this screen or account.');const result=await this.service.request('generate',{context:reviewContext||s.context,options:this.options('Write a short comment about the supplied profile text. Do not describe unseen photo contents. Use printable ASCII, one line only, maximum 120 characters.')});this.assert(t,valid);const text=this.text(result.response,this.platform==='bumble'?150:120);
   this.draft={text,identity:s.identity,serial:t.serial,kind:'like',contextRevision:s.screenKey};await this.tap(s,s.controls.comment,t,valid);let field=await this.read(t);if(field.name!==s.name||field.composerText?.trim())throw Error('Comment field changed or contains unsent text.');if(!field.controls.composer)throw Error('Comment editor is not recognized. Type the draft manually.');await this.tap(field,field.controls.composer,t,valid);await this.android.type(text);this.assert(t,valid);s=await this.read(t);if(s.composerText!==text)throw Error('Inserted comment could not be verified. Nothing was sent.');
  }
  if(!s.controls.sendLike)throw Error(s.reason||'The ordinary Like confirmation is unsupported; no Like was sent.');return this.submitLike(s,original,t,valid,commit,verifyForm,previewDispatchScope,nativeTransaction);
 }
 options(extra=''){return {tone:this.config.tone,language:this.config.language,length:this.config.length,instruction:[this.config.instruction,extra].filter(Boolean).join('\n')}}
 text(value,max=2000){if(typeof value!=='string'||!value.trim()||value.length>max||!/^[\x20-\x7e]+$/.test(value))throw Error('Android entry requires one line of printable ASCII characters (no emoji), within the message limit.');return value}
 async generate(t,expected){await this.load(t);let s=await this.read(t);this.supported(s,['profile','like','conversation']);if(expected&&(s.identity!==expected.identity||s.screenKey!==expected.screenKey||!this.emptyOpenerConversation(s)))throw Error('Conversation changed before automatic opener generation.');const identity=s.identity,revision=s.screenKey;const result=await this.service.request('generate',{context:s.context,options:this.options()});this.assert(t);const fresh=await this.read(t);if(fresh.identity!==identity||fresh.screenKey!==revision)throw Error('Conversation or profile changed. Draft discarded.');this.draft={text:result.response,identity,serial:t.serial,kind:s.kind,contextRevision:revision};return this.snapshot()}
 async insert(data,t,expected){const text=this.text(data.text??this.draft?.text);if(!this.draft)throw Error('Generate a context-bound draft first.');let s=await this.read(t);this.supported(s,['conversation','like']);if(expected&&(s.identity!==expected.identity||s.screenKey!==expected.screenKey||!this.emptyOpenerConversation(s)))throw Error('Conversation changed before automatic opener insertion.');if(this.draft.serial!==t.serial||this.draft.identity!==s.identity)throw Error('Draft belongs to another conversation or profile; context changed.');if(s.composerText?.trim())throw Error('An existing unsent message is already in the composer.');if(!s.controls.composer)throw Error('This composer is unsupported; use manual controls.');await this.tap(s,s.controls.composer,t);await this.android.type(text);this.assert(t);s=await this.read(t);if(s.identity!==this.draft.identity||s.composerText!==text||(expected&&s.composerTextVerified!==true))throw Error('Inserted draft could not be verified. Nothing was sent.');this.draft={...this.draft,text,inserted:true};return this.snapshot()}
 async send(data,t,automatic=false){if(!this.draft?.inserted)throw Error('Insert and verify the draft before sending.');const s=await this.read(t);this.supported(s,['conversation']);if(automatic&&s.composerTextVerified!==true)throw Error('Automatic message composer text could not be verified. Nothing was sent.');if(s.identity!==this.draft.identity||t.serial!==this.draft.serial||s.composerText!==this.draft.text)throw Error('Conversation or draft changed. Nothing was sent.');if(!s.controls.sendMessage)throw Error('Message sending is not supported on this screen.');await this.fresh(s,t);const control=s.controls.sendMessage;this.draft=null;await this.finalTap(control,t,()=>true,()=>{},'message');this.assert(t);return this.snapshot()}
 emptyOpenerConversation(s){return s?.kind==='conversation'&&Boolean(s.identity)&&s.emptyConversation===true&&s.composerTextVerified===true&&s.composerText===''&&Boolean(s.controls?.composer)}
 canWatch(){return this.openerArmed&&this.config.autoOpeners===true&&Boolean(this.android.serial)&&this.session.status!=='running'&&(this.visible||this.config.swipe.allowBackground)}
 async watch(){
  // Polling must never join a running session or overlap a pending request.
  if(!this.canWatch()||this.busy||this.watchPending)return this.snapshot();
  this.watchPending=true;
  try{return await this.enqueue(async t=>{
   if(!this.canWatch())return;
   await this.load(t);await this.consent(t);this.assert(t);
   if(!this.canWatch())return;
   const s=await this.read(t);
   if(!this.emptyOpenerConversation(s))return;
   const key=JSON.stringify([t.serial,s.identity]);
   if(this.openerAttempts.has(key))return;
   // Reserve before AI so errors and uncertain sends cannot create a retry loop.
   this.openerAttempts.add(key);
   await this.generate(t,s);this.assert(t);
   if(!this.canWatch())throw Error('Automatic opener canceled.');
   if(this.config.autoSend===true){await this.insert({},t,s);this.assert(t);await this.send({},t,true)}
  })}finally{this.watchPending=false}
 }
 async request(action,data={}){
  if(action==='status'){await this.load();return this.snapshot()}
  if(action==='watch')return this.watch();
  if(action==='verifyPending'){
   await this.load();this.assertVerification(data);
   return this.enqueue(t=>this.verifyPending(data,t));
  }
  if(action==='resetCount'){
   this.assertResetCount(data);
   return this.enqueue(async t=>{await this.requireFrameworkReady(t);return this.resetCount(data,t)});
  }
  if(action==='pause'||action==='stop'){
   const stop=action==='stop',reason=stop?'Stopped.':'Paused.';
   // Abort pending work immediately. The first restore also applies this intent
   // to the saved run before acknowledging it. Pause after Stop leaves it idle.
   if(!this.loaded)this.coldControl={stop:stop||this.coldControl?.stop===true,reason};
   this.invalidate(reason,{stop});if(!this.loaded)await this.load();return this.snapshot();
  }
  if(action==='visibility'){
   this.visible=data.visible===true;
   if(!this.visible){
    if(!this.loaded)await this.load();
    else if(!this.config.swipe.allowBackground)this.invalidate('Paused while the app is hidden.');
   }
   return this.snapshot();
  }
  const guarded=action==='start'&&Object.hasOwn(data??{},'resumeRunId');
  const freshGuarded=action==='start'&&Object.hasOwn(data??{},'freshRunGuard'),freshGuard=data?.freshRunGuard;
  if(freshGuarded&&(guarded||!freshGuard||typeof freshGuard!=='object'||Array.isArray(freshGuard)||
     freshGuard.expectedStatus!=='idle'||freshGuard.expectedRunId!==null||freshGuard.expectedCount!==0||
     !Number.isSafeInteger(freshGuard.expectedResumeEpoch)||freshGuard.expectedResumeEpoch<0))throw Error('Invalid fresh-run guard.');
  const freshResumeEpoch=freshGuarded?freshGuard.expectedResumeEpoch:null;
  const assertFreshStart=()=>{
   if(freshGuarded&&(!this.loaded||this.session.status!=='idle'||this.session.runId!==null||this.session.count!==0||
      this.reservedCount!==0||this.lastAction||this.resumeRevision!==freshResumeEpoch))
    throw Error('The observed fresh-start state changed. Read the idle zero-count session again.');
  };
  const freshStartValid=()=>{assertFreshStart();return true};
  assertFreshStart();
  if(guarded&&(typeof data.resumeRunId!=='string'||!data.resumeRunId.trim()))throw Error('A valid resume run ID is required.');
  if(action==='start'&&Object.hasOwn(data??{},'expectedResumeEpoch')&&
     (!guarded||!Number.isSafeInteger(data.expectedResumeEpoch)||data.expectedResumeEpoch<0))throw Error('Invalid expected resume epoch.');
  const resumeRunId=data?.resumeRunId,expectedResumeEpoch=data?.expectedResumeEpoch??this.resumeRevision;
  const alreadyRunning=guarded?()=>{
   if(!this.loaded)return false;
   const {runId,status}=this.session;
   if(runId===resumeRunId&&status==='running')return true;
   if(runId!==resumeRunId||status!=='paused'||this.resumeRevision!==expectedResumeEpoch)
    throw Error('The requested run is no longer paused at the observed state.');
   return false;
  }:undefined;
  if(alreadyRunning?.())return this.snapshot();
  const manual=['review','act','generate','insert','send'].includes(action);
  const assertOwnership=()=>{if(manual&&this.session.status==='running')throw Error('Pause the running session before manual mobile actions.');};assertOwnership();
  return this.enqueue(async t=>{assertOwnership();await this.load(t);assertFreshStart();if(action==='context'){await this.read(t);return this.snapshot()}
   if(action==='start'||manual)await this.requireFrameworkReady(t,()=>{assertOwnership();assertFreshStart();return true});
   if(action==='config'){
    if(this.session.status==='running')throw Error('Pause the session before editing its settings.');
    const next=Config.normalize(data,this.config);
    const timingKeys=['randomizeTiming','delaySeconds','minDelaySeconds','maxDelaySeconds'].filter(key=>Object.hasOwn(data.swipe??{},key));
    let pausedConfig;
    if(this.session.status==='paused'&&timingKeys.length){
     pausedConfig={...this.session.config};
     for(const key of timingKeys)pausedConfig[key]=next.swipe[key];
     if(pausedConfig.minDelaySeconds>pausedConfig.maxDelaySeconds)throw Error('Minimum session timing exceeds maximum for the paused session.');
    }
    this.assert(t);await this.service.request('save',{mobileConfig:{[this.platform]:next}});this.assert(t);
    this.config=next;this.openerArmed=next.autoOpeners===true;
    if(pausedConfig){this.session.config=pausedConfig;this.persist()}
    return this.snapshot();
   }
   if(action==='confirmPendingSkip')return this.confirmPendingSkip(data.token,t);
   if(action==='review'){await this.review(t);return this.snapshot()}
   if(action==='start'){
    const session=this.session;
    if(alreadyRunning?.())return this.snapshot();
    if(session.status==='complete'&&this.lastAction)throw Error('The final action remains unconfirmed. Verify it before starting another run.');
    if(this.busy&&session.status==='running')throw Error('Session is already running.');
    const pendingResume=guarded&&this.platform==='hinge'&&session.status==='paused'?this.lastAction:null;
    const pendingResumeName=pendingResume?.name;
    const pendingScope=()=>JSON.stringify([this.checkpoint(),this.reservedCount,this.resumeRevision,this.selectedPhoto,this.selectedPrompt,
     this.reviewContext,this.draft,this.skipOffer,this.openerArmed]);
    const beforePending=pendingResume?pendingScope():null;
    await this.consent(t);assertFreshStart();await this.verifyBinding(t);assertFreshStart();
    const resuming=['error','paused'].includes(session.status);
    if(session.status==='error')session.restore(this.checkpoint().session);
    if(resuming&&(session.timeExpired()||session.reachedProfileLimit())){
     session.finish(session.reachedProfileLimit()?'limit':'time');
     if(guarded)throw Error('The requested run has already reached its limit.');
     return this.snapshot();
    }
    let s=await this.read(t);assertFreshStart();
    if(this.platform==='hinge'&&s.kind==='accountLimit')throw Error(s.reason);
    if(pendingResume&&(this.lastAction!==pendingResume||pendingScope()!==beforePending))
     throw Error('The pending Like changed while preparing Resume. Read the paused session again.');
    const deferPendingIdentity=Boolean(pendingResume&&s.kind==='profile'&&!s.identity&&s.name&&s.name!==pendingResumeName);
    if(deferPendingIdentity&&!this.resumablePendingProfile(s,t))
     throw Error('The pending Like or native profile is not safe to resume. Its original action remains protected.');
    if(this.platform==='bumble'){
     s=await this.dismissBumbleReminder(s,t,freshStartValid);assertFreshStart();
     if(!['profile','empty'].includes(s.kind))throw Error(s.reason||'Open Bumble People first.');
     if(this.config.mode!=='like')throw Error('Bumble comments are not verified. Choose plain Likes.');
    }else if(!deferPendingIdentity&&!['empty','feedError'].includes(s.kind)&&!(s.kind==='feedLoading'&&this.isManagedPhone(this.binding))&&
             !this.resumableLike(s)&&!this.refreshablePhotoForm(s)&&!(resuming&&this.heldReviewEndpoint(s,t))){
     s=await this.identifyProfile(s,t,freshStartValid);assertFreshStart();this.supported(s,['profile']);
    }
    if(!this.visible&&!this.config.swipe.allowBackground)throw Error('Show the app before starting this session.');
    this.assert(t);assertFreshStart();if(alreadyRunning?.())return this.snapshot();
    if(session.status!=='paused'){this.reservedCount=0;this.recoveryAttempts=0;this.readFailures=0;}
    const freshRun=session.status!=='paused';
    this.verificationArmed=true;this.assert(t);
    this.freshVerificationStart=freshRun?{previousRunId:session.runId}:null;
    try{session.start(this.config.swipe)}finally{this.freshVerificationStart=null;}
    if(this.storageError)throw Object.assign(Error(this.storageError),{code:'MOBILE_STORAGE_FAILURE'});
    if(guarded&&session.status!=='running')throw Error('The requested run did not resume.');
    await this.record('session');this.assert(t);
    this.openerArmed=this.config.autoOpeners===true;return this.snapshot();
   }
   if(action==='act')return this.act(data.kind,t);if(action==='generate')return this.generate(t);if(action==='insert')return this.insert(data,t);if(action==='send')return this.send(data,t);throw Error('Unknown mobile action.');
  },{alreadyRunning,editsPaused:manual||action==='config'});
 }
}
module.exports=MobileController;


