'use strict';
const {app,BrowserWindow,WebContentsView,ipcMain,safeStorage,shell,dialog,Menu,net,nativeImage} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {pathToFileURL} = require('node:url');
const {randomUUID} = require('node:crypto');
const Service = require('./service.cjs');
const Android = require('./android.cjs');
const MobileController = require('./mobile-controller.cjs');
const { phones, usesManagedPhone, ManagedPhone, BootRecoveryStore } = require('./managed-phone.cjs');
const { ManagedFrameworkRecovery } = require('./managed-framework-recovery.cjs');
const P = require('./policy.cjs');
const LocationPermission = require('./location-permission.cjs');
const androidURL = pathToFileURL(path.join(__dirname,'android.html')).href;
let androidWindow, popoutSerial, popoutPlatform;
let mobileWatchTimer, quitting=false;
const mobileSessions=new Map();
function mobileSession(platform) {
  if (!Object.hasOwn(phones, platform)) throw Error('Choose Hinge or Bumble first.');
  if (!mobileSessions.has(platform)) {
    const device = new Android({sdkRoot:androidPreferences.sdkRoot, graphicsMode:androidPreferences.platforms?.[platform]?.graphicsMode});
    const readLocationReceipt=managedAndroid&&process.env.SPICYSWIPE_ANDROID_CITY_LOCATION
      ? require('../web/managed-city-location.cjs').readReceipt : undefined;
    const bootRecovery=managedAndroid?new BootRecoveryStore(path.join(app.getPath('userData'),'managed-boot-recovery')):undefined;
    mobileSessions.set(platform, {device, managed:new ManagedPhone(platform,device,readLocationReceipt,bootRecovery),
      framework:managedAndroid?new ManagedFrameworkRecovery({platform,device,readLocationReceipt,directory:path.join(app.getPath('userData'),'managed-framework-recovery')}):null,
      commands:Promise.resolve(), revision:0});
  }
  return mobileSessions.get(platform);
}
const uiURL = pathToFileURL(path.join(__dirname,'index.html')).href;
let locationPermission;
let window, tinder, service, activePlatform = 'tinder', viewVisible = false;
const webMode = process.env.SPICYSWIPE_WEB === '1';
const managedAndroid = webMode && process.env.SPICYSWIPE_MANAGED_ANDROID === '1';
let heldTinder,tinderCheckpoint;
let webServer, loginPopup, webVisible = false, tinderDocumentId = null;
const locationReload = new (require('./tinder-location-reload.cjs'))({
  capture:()=>tinderDocumentId?sendTinderCommand('prepareLocationReload',{documentId:tinderDocumentId}):Promise.resolve(null),
  restore:(checkpoint,documentId)=>documentId && documentId===tinderDocumentId
    ? sendTinderCommand('restoreLocationReload',{documentId,checkpoint}) : null,
  notify:message=>send('notice',{message,error:true})
});
const webLocation = webMode ? new (require('../web/location.cjs'))({getContents:()=>tinder?.webContents,reload:wc=>locationReload.reload(wc)}) : null;
const pending = new Map();
let androidPreferences={},androidPreferenceWrites=Promise.resolve();
async function persistAndroid(patch,platform){
 androidPreferences=platform?{...androidPreferences,platforms:{...androidPreferences.platforms,[platform]:{...androidPreferences.platforms?.[platform],...patch}}}:{...androidPreferences,...patch};const snapshot=JSON.stringify(androidPreferences);
 androidPreferenceWrites=androidPreferenceWrites.catch(()=>{}).then(()=>fs.writeFile(path.join(app.getPath('userData'),'android.json'),snapshot,{mode:0o600}));await androidPreferenceWrites;
}
const mobileControllers = new Map();
const mobileVerificationRestores=new Set(),mobileVerificationNotices=new Set();
function invalidateMobile(reason,force=false,platform){
 for(const [key,session] of mobileSessions)if(!platform||key===platform)session.revision++;
 for(const [key,c] of mobileControllers)if((!platform||key===platform)&&(force||c.loading||c.verificationArmed||c.lastAction||c.busy||c.screen||c.draft||c.session.status==='running'||c.session.status==='paused'))c.invalidate(reason,{stop:force});
}
const drainMobile=platform=>Promise.all([...mobileControllers].filter(([key])=>!platform||key===platform).map(([,c])=>c.drain()));
function getMobile(platform=activePlatform){
 if(!['hinge','bumble'].includes(platform))throw Error('Choose Hinge or Bumble first.');
 if(!mobileControllers.has(platform)){
  const device=mobileSession(platform).device;
  const isManagedPhone=binding=>usesManagedPhone(platform,androidPreferences.platforms?.[platform],managedAndroid)
    &&device.serial===phones[platform].serial&&binding?.serial===device.serial&&binding.avd===phones[platform].avd;
  const capturePicture=async()=>nativeImage.createFromDataURL(await device.screenshot());
  mobileControllers.set(platform,new MobileController({android:device,service,platform,isManagedPhone,
   recoverAfterReboot:managedAndroid&&platform==='bumble'?valid=>{
    const state=mobileSession(platform),revision=state.revision;
    return state.managed.recoverAfterReboot(()=>!quitting&&!state.selectionToken&&state.revision===revision&&valid());
   }:undefined,
   frameworkRecovery:managedAndroid?options=>{
    if(!isManagedPhone(phones[platform]))return {recovered:false};
    const state=mobileSession(platform);return state.framework.recover({...options,prepare:current=>state.managed.prepare(current)});
   }:undefined,
   recoverDevice:options=>device.recover({...options,supervised:managedAndroid&&device.serial===phones[platform].serial}),checkpointStore:new (require('./mobile-checkpoint.cjs'))(path.join(app.getPath('userData'),'sessions',platform+'.json')),changed:state=>send('mobile:state',state),readEvidence:(screen,signal)=>
   require('./mobile-vision.cjs').captureEvidence(screen,capturePicture,{signal,fromBitmap:(bytes,size)=>nativeImage.createFromBitmap(bytes,size)})}));
  if(webMode)mobileControllers.get(platform).visible=webVisible;
 }
 return mobileControllers.get(platform);
}
async function restoreMobileVerification(platform){
 if(quitting||!mobileVerificationRestores.has(platform))return;
 const state=mobileSession(platform),controller=getMobile(platform);
 if(state.selectionToken||state.preparing||controller.busy)return;
 const revision=state.revision;
 let selectionToken;
 try{
  const candidate=await controller.restoreVerification();
  if(quitting||state.revision!==revision||state.selectionToken||state.preparing||controller.busy)return;
  if(!candidate){mobileVerificationRestores.delete(platform);return}
  const preference=androidPreferences.platforms?.[platform],binding=candidate.binding;
  const expected=usesManagedPhone(platform,preference,managedAndroid)?phones[platform]:
   {serial:preference?.preferredSerial,avd:preference?.preferredAvd||null};
  if(binding.serial!==expected.serial||(binding.avd||null)!==(expected.avd||null))
   throw Error('Saved verification phone no longer matches the configured phone.');
  if([...mobileSessions].some(([key,other])=>key!==platform&&(other.device.serial===binding.serial||other.pendingSerial===binding.serial)))
   throw Error('Saved verification phone is assigned to another platform.');
  selectionToken={};state.selectionToken=selectionToken;state.pendingSerial=binding.serial;
  const task=state.commands.then(async()=>{
   if(quitting||revision!==state.revision||state.selectionToken!==selectionToken)throw Error('Device selection changed.');
   await state.device.select(binding.serial);
   if(quitting||revision!==state.revision||state.selectionToken!==selectionToken)throw Error('Device selection changed.');
   await controller.activateVerification(candidate);
  });
  state.commands=task.catch(()=>{});await task;mobileVerificationRestores.delete(platform);
 }catch{
  if(!mobileVerificationNotices.has(platform)){
   mobileVerificationNotices.add(platform);
   send('notice',{message:`${phones[platform]===phones.hinge?'Hinge':'Bumble'} final verification is waiting for its original configured phone.`,error:true});
  }
 }finally{
  if(selectionToken&&state.selectionToken===selectionToken){state.selectionToken=null;state.pendingSerial=null}
 }
}
const send = (type,data) => {
  if (type==='page' && heldTinder) data=heldTinder.project(data);
  webServer?.emit({type,data});
  if (window && !window.isDestroyed()) window.webContents.send('desktop:event',{type,data});
};
function trusted(event) { return window && event.sender === window.webContents && event.senderFrame === event.sender.mainFrame && P.isTrustedUI(event.senderFrame.url,uiURL); }
function trustedTinder(event) { return tinder && !tinder.webContents.isDestroyed() && event.sender === tinder.webContents && event.senderFrame === event.sender.mainFrame && P.isTinderURL(event.senderFrame.url); }
function tinderSettings(data) { return {...data,desktopActive:true,desktopHost:true,desktopDurableCheckpoint:Boolean(tinderCheckpoint),desktopVisible:webMode ? webVisible : !!window&&!window.isMinimized?.()&&window.isVisible?.()!==false}; }
function cancelPending() { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(Error('Tinder navigated or closed. Refresh its context before continuing.')); } pending.clear(); }
const tinderPageActions=new Set(['context','insert','send','start','pause','stop','discover','dismissDraft','verifyPending']);
function page(action,data) {
  const hostControl=heldTinder && (action==='continueHeld'||action==='archiveHeld');
  if (!hostControl && !tinderPageActions.has(action)) return Promise.reject(Error('Unknown page action.'));
  if (heldTinder && action==='continueHeld') locationReload.userAction('start');
  return heldTinder ? heldTinder.control(action,data,rendererPage,prepareTinderBudget) : rendererPage(action,data);
}
function rendererPage(action,data) {
  if (!tinderPageActions.has(action)) return Promise.reject(Error('Unknown Tinder renderer action.'));
  locationReload?.userAction(action);
  if(tinderCheckpoint&&(tinderCheckpoint.present||tinderDocumentId)&&['pause','stop'].includes(action)){
    // Revoke the old revision before asking the renderer to cancel its worker. A
    // delayed reserve acknowledgment must not authorize input after Pause/Stop.
    const ticket=tinderCheckpoint.control(action);
    return sendTinderCommand('applyCheckpointControl',{documentId:tinderDocumentId,...ticket});
  }
  return sendTinderCommand(action,data);
}
function prepareTinderBudget(remaining,source) {
  return service.transaction(settings=>{
    const swipe=settings.swipeConfig,messaging=settings.messagingConfig;
    if (settings.sidebarConsentGiven!==true || swipe.allowBackground!==true || swipe.likeRatio!==1 ||
        messaging.autoMessageOnMatch!==false || messaging.autoSend!==false || swipe.sessionMinutes!==null ||
        (swipe.maxSwipes!==source.limit && swipe.maxSwipes!==remaining)) {
      throw Error('The Tinder session settings changed. Check the profile budget and messaging settings.');
    }
    return {...settings,swipeConfig:{...swipe,maxSwipes:remaining}};
  });
}
function sendTinderCommand(action,data) {
  if (!tinder || tinder.webContents.isDestroyed() || !P.isTinderURL(tinder.webContents.getURL())) return Promise.reject(Error('Open Tinder in the app and sign in first.'));
  return new Promise((resolve,reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Tinder did not respond. Wait for the page to load or reload Tinder.')); },15000);
    pending.set(id,{resolve,reject,timer});
    tinder.webContents.send('tinder:command',{id,action,data});
  });
}
function guardNavigation(contents, local = false) {
  contents.on('will-navigate', (event,url) => { if (local ? !P.isTrustedUI(url,uiURL) : !P.isLoginURL(url)) event.preventDefault(); });
  contents.on('will-redirect', (event,url) => { if (local ? !P.isTrustedUI(url,uiURL) : !P.isLoginURL(url)) event.preventDefault(); });
  contents.setWindowOpenHandler(({url}) => {
    if (!local && P.isLoginURL(url)) return {action:'allow',overrideBrowserWindowOptions:{width:520,height:760,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:undefined,partition:'persist:tinder'}}};
    if (local && /^https:\/\//.test(url)) shell.openExternal(url).catch(()=>{});
    return {action:'deny'};
  });
  contents.on('did-create-window', child => {
    guardNavigation(child.webContents);
    if(webMode && !local) loginPopup = child;
  });
}
function ensureTinder() {
  if (tinder && !tinder.webContents.isDestroyed()) return;
  tinder = new WebContentsView({webPreferences:{preload:path.join(__dirname,'generated','tinder-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,partition:'persist:tinder',backgroundThrottling:false}});
  // Web rendering is independent of client presence; settings govern background work.
  window.contentView.addChildView(tinder); tinder.setVisible(webMode);
  if(webMode)tinder.setBounds({x:0,y:0,width:600,height:780});
  guardNavigation(tinder.webContents);
  (webLocation || locationPermission).attach(tinder.webContents.session);
  tinder.webContents.on('did-start-navigation', (details,url,sameDocument,isMainFrame) => {
    if (!(details.isMainFrame??isMainFrame)) return;
    const target=details.url??url;
    const inPlace=details.isSameDocument??sameDocument;
    if(!inPlace){tinderDocumentId=null;tinderCheckpoint?.detach()}
    locationReload?.navigating(tinder.webContents,target,inPlace);
    cancelPending();if(webMode&&!P.isTinderURL(target))webLocation.stop(undefined,false);
  });
  tinder.webContents.on('did-navigate', (_event,url,status)=>locationReload?.committed(tinder.webContents,url,status));
  tinder.webContents.on('will-redirect', details=>{if(details.isMainFrame)locationReload?.userAction('stop');});
  tinder.webContents.on('render-process-gone', () => {tinderDocumentId=null;tinderCheckpoint?.detach();locationReload?.discard();cancelPending();send('page',{connected:false,error:'Tinder closed unexpectedly. Reload it to reconnect.'});});
  tinder.webContents.on('did-fail-load', (_event,code,description,url,isMainFrame) => {
    if(isMainFrame && code!==-3){locationReload.failed(tinder.webContents,url);send('notice',{message:'Tinder could not load: '+description,error:true});}
  });
  tinder.webContents.loadURL('https://tinder.com/app/recs').catch(error=>send('notice',{message:error.message,error:true}));
}
function closeAndroidWindow(){if(androidWindow&&!androidWindow.isDestroyed())androidWindow.close();}
async function openAndroidWindow(platform=activePlatform){
  const android=mobileSession(platform).device,info=await android.inspect();
  if(!window||window.isDestroyed())throw Error('Workspace closed. Reopen SpicySwipe.');
  if(platform==='tinder')throw Error('Choose Hinge or Bumble first.');
  if(androidWindow&&!androidWindow.isDestroyed()){androidWindow.show();androidWindow.focus();return {open:true};}
  popoutSerial=info.serial;popoutPlatform=platform;
  const child=new BrowserWindow({width:560,height:1000,minWidth:360,minHeight:500,show:false,title:'Android · SpicySwipe',backgroundColor:'#faf8f4',webPreferences:{preload:path.join(__dirname,'android-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  androidWindow=child;
  const wc=child.webContents;
  for(const eventName of ['will-navigate','will-redirect'])wc.on(eventName,(event,url)=>{if(!P.isTrustedUI(url,androidURL))event.preventDefault();});
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-attach-webview',event=>event.preventDefault());
  wc.session.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  child.once('ready-to-show',()=>child.show());
  child.on('closed',()=>{if(androidWindow===child){androidWindow=null;popoutSerial=null;popoutPlatform=null;send('android:popout',{open:false});}});
  send('android:popout',{open:true});
  try{await child.loadFile(path.join(__dirname,'android.html'));}catch(error){closeAndroidWindow();throw error;}
  return {open:true};
}
const popoutActions=new Set(['android:screenshot','android:tap','android:swipe','android:back','android:key','android:type','android:open','android:store']);
ipcMain.handle('android:request',async(event,action,data={})=>{
  const wc=androidWindow?.webContents;
  if(!wc||androidWindow.isDestroyed()||event.sender!==wc||event.senderFrame!==wc.mainFrame||!P.isTrustedUI(event.senderFrame.url,androidURL))throw Error('Untrusted Android request.');
  if(action==='dock'){invalidateMobile('Android window changed.',false,popoutPlatform);mobileSession(popoutPlatform).device.cancelInput();closeAndroidWindow();return {ok:true};}
  if(!popoutPlatform||!popoutSerial||mobileSession(popoutPlatform).device.serial!==popoutSerial)throw Error('Android device changed. Reopen the preview.');
  if(action==='state')return {serial:popoutSerial,platform:popoutPlatform};
  if(!popoutActions.has(action))throw Error('Unsupported Android request.');
  return dispatch(action,{...data,platform:popoutPlatform});
});
async function dispatch(action,data={}) {
  const platform=data.platform??activePlatform;
  const session=(action.startsWith('android:')&&!['android:docs','android:sdk'].includes(action))||action==='mobile:request'?mobileSession(platform):null;
  const android=session?.device;
  if (session && (data.expectedSerial !== undefined || action === 'android:checkInstallation') &&
      (!data.expectedSerial || data.expectedSerial !== android.serial || session.selectionToken)) {
    throw Error('The selected Android device changed. Reconnect the phone.');
  }

  if(action==='revoke'||(action==='save'&&data.sidebarConsentGiven===false)){locationReload?.userAction('stop');invalidateMobile('Consent revoked.',true);}
  if (['load','save','models','test','generate','record','clearActivity','revoke'].includes(action)) return service.request(action,data);
  if(action==='mobile:request'){
    if(!data||typeof data.action!=='string'||(data.data!==undefined&&(!data.data||typeof data.data!=='object'||Array.isArray(data.data))))throw Error('Invalid mobile request.');
    const c=getMobile(platform),revision=session.revision,device=android;
    if(['pause','stop'].includes(data.action))session.revision++;
    if(['status','pause','stop','visibility'].includes(data.action))return c.request(data.action,data.data);
    await session.commands;
    if(revision!==session.revision||device!==session.device)throw Error('Mobile context changed. Retry from the current screen.');
    return c.request(data.action,data.data);
  }
  if (action==='ollamaAccess') return {granted:true};
  if (action==='info') return {version:app.getVersion(),platform:process.platform,arch:process.arch};
  if (action==='platform') {
    if (!['tinder','hinge','bumble'].includes(data.platform)) throw Error('Unknown platform.');
    if(activePlatform!==data.platform)closeAndroidWindow();
    activePlatform=data.platform; if(tinder){tinder.setVisible(webMode || (activePlatform==='tinder'&&viewVisible));tinder.webContents.send('tinder:settings',tinderSettings(await service.request('load')));} return {platform:activePlatform};
  }
  if (action==='openTinder') {ensureTinder();return {opened:true};}
  if (action==='reloadTinder') {ensureTinder();await page('stop').catch(()=>{});tinder.webContents.reload();return {ok:true};}
  if (action==='bounds') {
    const [width,height]=window.getContentSize(); const bounds=P.validateBounds(data,{width,height});
    viewVisible=Boolean(data.visible)&&activePlatform==='tinder';
    if(tinder){tinder.setBounds(bounds);tinder.setVisible(webMode || (viewVisible && bounds.width>0 && bounds.height>0));}return {ok:true};
  }
  if(action==='page') {
    if(data.action==='context'&&((activePlatform!=='tinder'&&data.platform!=='tinder')||!tinder||tinder.webContents.isDestroyed())){
      const offline={connected:false,context:{},session:{status:'idle'}};
      return heldTinder ? heldTinder.project(offline) : offline;
    }
    return page(data.action,data.data);
  }
  if(action==='android:status') {
    const preference=androidPreferences.platforms?.[platform];
    return {...await android.status(),preferredSerial:preference?.preferredSerial||null,preferredAvd:preference?.preferredAvd||phones[platform].avd,
      managedSerial:managedAndroid?phones[platform].serial:null,managedSerials:managedAndroid?Object.values(phones).map(phone=>phone.serial):[],
      usesManagedDevice:usesManagedPhone(platform,preference,managedAndroid)};
  }
  if(action==='android:prepareManaged') {
    const current=()=>usesManagedPhone(platform,androidPreferences.platforms?.[platform],managedAndroid)&&!session.selectionToken;
    if(!current())throw Error('Choose the managed phone in Advanced settings first.');
    if(session.preparing)return session.preparing;
    const revision=session.revision;
    const preparation=session.commands.then(async()=>{
      const statusFile=path.join(process.env.HOME,'android-runtime','status');
      const stage=await fs.readFile(statusFile,'utf8').then(s=>s.trim()).catch(()=>'');
      const detail={
        installing:'Downloading and verifying Android for the first installation. Both phones will start automatically.',
        retrying:'The Android download failed. The server will retry automatically.',
        unsupported:'The managed Android image requires an x86-64 server.',
        'location-invalid':'Check the managed city location setting in Coolify and redeploy.'
      }[stage];
      if(detail)return {ready:false,phase:stage,detail,serial:phones[platform].serial,needsInstall:false};
      return getMobile(platform).prepareManaged(valid=>session.managed.prepare(valid),()=>revision===session.revision&&current()).catch(error=>{
        // ADB can briefly disconnect while Android restarts system services on first boot.
        if(!Android.transientCommandFailure(error)&&error.code!=='ANDROID_DEVICE_UNAVAILABLE')throw error;
        return {ready:false,phase:'booting',detail:'Android is reconnecting. Your phone will open automatically.',serial:phones[platform].serial,needsInstall:false};
      });
    });
    session.commands=preparation.catch(()=>{});
    session.preparing=preparation;
    try{return await preparation;}finally{if(session.preparing===preparation)session.preparing=null;}
  }
  if(action==='android:useManaged') {
    if(!managedAndroid)throw Error('Managed phones are unavailable on this installation.');
    invalidateMobile('Device changed.',false,platform);
    const revision=session.revision;
    android.cancelInput();
    await drainMobile(platform);
    if(revision!==session.revision)throw Error('Device selection changed.');
    android.serial=null;
    session.managed.opened=null;
    await persistAndroid({deviceChoice:'managed',preferredSerial:null,preferredAvd:phones[platform].avd},platform);
    return {ok:true};
  }
  if(action==='android:sdk') {
    const result=await dialog.showOpenDialog(window,{title:'Choose Android SDK folder',properties:['openDirectory']});
    if(result.canceled)return {canceled:true};
    const next=new Android({sdkRoot:result.filePaths[0]});
    const status=await next.status();if(!status.available)throw Error('This folder does not contain platform-tools/adb. Choose the Android SDK folder.');
    invalidateMobile('Android SDK changed.');await drainMobile();closeAndroidWindow();for(const state of mobileSessions.values())state.device.dispose();mobileSessions.clear();mobileControllers.clear();
    await persistAndroid({sdkRoot:status.sdkRoot});return status;
  }
  if(action==='android:start'){
    if(managedAndroid&&Object.values(phones).some(phone=>phone.avd===data.avd))throw Error('Assigned phones start automatically.');
    const result=await android.start(data.avd);await persistAndroid({preferredAvd:data.avd},platform);return result;
  }
  if(action==='android:boot')return android.bootStatus(data.avd);
  if(action==='android:select'){
    if(managedAndroid&&Object.entries(phones).some(([key,phone])=>key!==platform&&phone.serial===data.serial))throw Error('This phone is reserved for the other app.');
    if([...mobileSessions].some(([key,state])=>key!==platform&&(state.device.serial===data.serial||state.pendingSerial===data.serial)))throw Error('This device belongs to another platform. Choose its dedicated emulator.');
    const selectionToken={};session.selectionToken=selectionToken;session.pendingSerial=data.serial;
    invalidateMobile('Device changed.',false,platform);const revision=session.revision,device=android;
    try{
      android.cancelInput();
      await drainMobile(platform);
      if(revision!==session.revision)throw Error('Device selection changed.');if(popoutPlatform===platform)closeAndroidWindow();
      const result=await device.select(data.serial);if(revision!==session.revision||device.serial!==data.serial)throw Error('Device selection changed.');
      session.managed.opened=null;
      const choice=managedAndroid?{deviceChoice:data.serial===phones[platform].serial?'managed':'custom'}:{};
      await persistAndroid({preferredSerial:data.serial,...choice},platform);return result;
    }finally{if(session.selectionToken===selectionToken){session.pendingSerial=null;session.selectionToken=null;}}
  }
  if(action==='android:popout'){invalidateMobile('Android window changed.',false,platform);await drainMobile(platform);return openAndroidWindow(platform);}
  if(action==='android:dock'){invalidateMobile('Android window changed.',false,platform);android.cancelInput();closeAndroidWindow();return {ok:true};}
  if(action==='android:inspect')return android.inspect();
  if(action==='android:checkInstallation')return {installed:await android.isAppInstalled(platform)};
  if(action==='android:screenshot')return android.screenshot();
  if(action==='android:docs'){await shell.openExternal('https://developer.android.com/studio/run/managing-avds');return {ok:true};}
  const mutations={
    'android:open':device=>device.openApp(platform),'android:store':device=>device.openStore(platform),
    'android:settings':device=>device.openSettings(),
    'android:tap':device=>device.tap(data.x,data.y),'android:swipe':device=>device.swipe(data.direction),
    'android:back':device=>device.back(),'android:key':device=>device.key(data.key),'android:type':device=>device.type(data.text)
  };
  if(Object.hasOwn(mutations,action)){
    invalidateMobile('Manual device input.',false,platform);
    if(platform==='tinder')throw Error('Choose Hinge or Bumble first.');
    const device=android,serial=device.serial,epoch=device.inputEpoch;
    // Each platform owns a mutation lane shared by its docked and detached controls.
    const revision=session.revision;const task=session.commands.then(async()=>{
      await drainMobile(platform);
      if(revision!==session.revision||device!==session.device||serial!==device.serial||epoch!==device.inputEpoch)throw Error('Android input context changed. Pending input was canceled.');
      return mutations[action](device);
    }).finally(()=>{
      const controller=mobileControllers.get(platform);
      if(controller?.session.status==='paused')controller.invalidateResume();
    });
    session.commands=task.catch(()=>{});
    return task;
  }
  throw Error('Unknown desktop action.');
}
ipcMain.handle('desktop:request',async(event,action,data)=>{if(!trusted(event)||typeof action!=='string')throw Error('Untrusted desktop request.');return dispatch(action,data);});
ipcMain.handle('tinder:service',async(event,action,data)=>{if(!trustedTinder(event)||!P.allowedTinderAction(action))throw Error('Untrusted Tinder request.');const result=await service.request(action,data);return action==='load'?tinderSettings(result):result;});
// This channel is private to the isolated preload. Neither the website nor the
// public workspace RPC can supply a checkpoint or choose its document owner.
ipcMain.handle('tinder:checkpoint',async(event,action,data)=>{
  if(!trustedTinder(event)||!tinderCheckpoint)throw Error('Untrusted Tinder checkpoint request.');
  if(action==='attach'){
    if(tinderDocumentId)throw Error('The Tinder document already has a checkpoint owner.');
    const id=randomUUID(),ticket=tinderCheckpoint.attach(id);tinderDocumentId=id;
    return {documentId:id,...ticket};
  }
  if(action!=='write'||!tinderDocumentId||data?.documentId!==tinderDocumentId)
    throw Error('Tinder checkpoint document ownership changed.');
  return tinderCheckpoint.write(tinderDocumentId,data.revision,data.kind,data.checkpoint);
});
ipcMain.on('tinder:result',(event,data)=>{if(!trustedTinder(event))return;const p=pending.get(data?.id);if(!p)return;pending.delete(data.id);clearTimeout(p.timer);data.error?p.reject(Error(data.error)):p.resolve(data.result);});
ipcMain.on('tinder:state',(event,data)=>{if(trustedTinder(event))send('page',data);});
ipcMain.on('tinder:refresh-empty',(event,data)=>{
  if(!trustedTinder(event)||!tinderDocumentId||data?.documentId!==tinderDocumentId||
     typeof data.runId!=='string'||!data.runId||data.runId.length>100)return;
  locationReload.reload(event.sender,()=>sendTinderCommand('prepareEmptyRefresh',{documentId:data.documentId,runId:data.runId}),data.documentId);
});
ipcMain.on('tinder:ready',(event,data)=>{
  if(!trustedTinder(event)||typeof data?.documentId!=='string'||data.documentId.length!==36)return;
  if(tinderCheckpoint){if(!tinderDocumentId||data.documentId!==tinderDocumentId)return}
  else tinderDocumentId=data.documentId;
  if(data.reloaded===true)locationReload?.ready(event.sender,data.documentId);
});
function scheduleMobileWatch(){
 if(quitting)return;
 mobileWatchTimer=setTimeout(async()=>{
  for(const platform of mobileVerificationRestores)await restoreMobileVerification(platform);
  for(const [platform,c] of mobileControllers){
   if(window&&!window.isDestroyed()&&c.openerArmed&&mobileSession(platform).device.serial&&!c.busy){
    try{await dispatch('mobile:request',{platform,action:'watch'})}catch(error){c.invalidate('Opener watcher stopped: '+error.message);}
   }
  }
  scheduleMobileWatch();
 },15000);mobileWatchTimer.unref?.();
}
async function createWindow() {
  activePlatform='tinder';viewVisible=false;
  window = new BrowserWindow({width:1460,height:960,minWidth:1050,minHeight:700,show:false,title:'SpicySwipe',backgroundColor:'#faf8f4',webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  guardNavigation(window.webContents,true);
  window.webContents.session.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  window.webContents.on('will-attach-webview',event=>event.preventDefault());
  window.once('ready-to-show',()=>window.show());
  for(const event of ['minimize','hide'])window.on(event,()=>{if(tinder)service.request('load').then(settings=>tinder?.webContents.send('tinder:settings',{...tinderSettings(settings),desktopVisible:false}));for(const c of mobileControllers.values())c.request('visibility',{visible:false});});
  for(const event of ['restore','show'])window.on(event,()=>{if(tinder)service.request('load').then(settings=>tinder?.webContents.send('tinder:settings',{...tinderSettings(settings),desktopVisible:true}));for(const c of mobileControllers.values())c.request('visibility',{visible:true});});
  window.on('closed',()=>{if(!quitting)invalidateMobile('Workspace closed.');closeAndroidWindow();cancelPending();if(tinder&&!tinder.webContents.isDestroyed())tinder.webContents.close();tinder=null;tinderDocumentId=null;tinderCheckpoint?.detach();window=null;});
  if(webMode){window.show();return;}
  await window.loadFile(path.join(__dirname,'index.html'));
}
if(!app.requestSingleInstanceLock())app.quit();
else {
 app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.focus();}});
 app.whenReady().then(async()=>{
  if(webMode)tinderCheckpoint=new (require('./tinder-checkpoint.cjs'))(path.join(app.getPath('userData'),'sessions','tinder.json'));
  if(webMode)heldTinder=new (require('./tinder-held-session.cjs'))(path.join(app.getPath('userData'),'sessions','tinder-held.json'),process.env.SPICYSWIPE_TINDER_HELD_SESSION);
  service = new Service({file:path.join(app.getPath('userData'),'settings.json'),webMode,safeStorage:webMode ? require('../web/server.cjs').credentialStore(process.env.SPICYSWIPE_STORAGE_KEY) : safeStorage,fetchImpl:(input,init)=>net.fetch(input,{...init,credentials:'omit',bypassCustomProtocolHandlers:true}),onChange:data=>{send('settings',data);if(tinder&&!tinder.webContents.isDestroyed()&&P.isTinderURL(tinder.webContents.getURL()))tinder.webContents.send('tinder:settings',tinderSettings(data));}});
  let androidConfig={};try{androidConfig=JSON.parse(await fs.readFile(path.join(app.getPath('userData'),'android.json'),'utf8'));}catch{}
  androidPreferences={...(typeof androidConfig.sdkRoot==='string'?{sdkRoot:androidConfig.sdkRoot}:{}),...(typeof androidConfig.preferredSerial==='string'?{preferredSerial:androidConfig.preferredSerial}:{}),...(typeof androidConfig.preferredAvd==='string'?{preferredAvd:androidConfig.preferredAvd}:{})};
  androidPreferences.platforms=androidConfig.platforms||{hinge:{preferredSerial:androidConfig.preferredSerial,preferredAvd:androidConfig.preferredAvd}};
  locationPermission=new LocationPermission({file:path.join(app.getPath('userData'),'location-permission.json'),fsImpl:fs,getContents:()=>tinder?.webContents,
   prompt:async()=>{if(webMode)return false;const result=await dialog.showMessageBox(window,{type:'question',title:'Tinder location access',message:'Allow Tinder to use your location?',detail:'Tinder uses your device location to show nearby profiles. SpicySwipe will remember your approval. You can turn access off in the Privacy menu.',buttons:['Not now','Allow location'],defaultId:0,cancelId:0});return result.response===1;},
   onChange:allowed=>{const item=Menu.getApplicationMenu()?.getMenuItemById('tinder-location');if(item)item.checked=allowed;},
   onError:error=>dialog.showErrorBox('Location permission could not be saved',error.message)
  });
  if(!webMode)await locationPermission.load();
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(process.platform==='darwin'?[{label:'SpicySwipe',submenu:[{role:'about'},{type:'separator'},{role:'hide'},{role:'quit'}]}]:[]),{label:'Edit',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},{label:'Privacy',submenu:[{id:'tinder-location',label:'Allow Tinder location',type:'checkbox',checked:locationPermission.allowed,click:async item=>{const revoking=!item.checked;try{await locationPermission.setAllowed(item.checked);}catch(error){item.checked=locationPermission.allowed;dialog.showErrorBox('Location permission could not be saved',error.message+' Your change may not survive restarting SpicySwipe.');}finally{if(revoking&&tinder&&!tinder.webContents.isDestroyed())tinder.webContents.reload();}}}]},{label:'Window',submenu:[{role:'minimize'},{role:'zoom'},{role:'close'}]}]));
  await createWindow();
  if(tinderCheckpoint?.present)ensureTinder();
  if(webMode){
    webServer = await require('../web/server.cjs').start({password:process.env.SPICYSWIPE_PASSWORD,onPresence:visible=>{
      webVisible=visible;
      if(!visible)for(const c of mobileControllers.values())c.request('visibility',{visible:false}).catch(()=>{});
      if(tinder&&!tinder.webContents.isDestroyed())service.request('load').then(settings=>tinder?.webContents.send('tinder:settings',tinderSettings(settings))).catch(()=>{});
    },onSessionDisconnect:session=>webLocation.stop(session),request:async(action,data,session)=>{
      if(action==='web:location'){
        if(!session.streams.size)throw Error('Reconnect to the workspace before sharing location.');
        return webLocation.share(data,session);
      }
      if(action==='web:locationStop')return webLocation.stop();
      if(action==='web:locationStatus')return webLocation.status();
      if(['android:sdk','android:docs','android:popout','android:dock'].includes(action))throw Error('This action requires a desktop window.');
      if(action==='web:frame'||action==='web:input'){
        const target=loginPopup && !loginPopup.isDestroyed()?loginPopup.webContents:tinder?.webContents;
        return require('../web/tinder.cjs')(action,data,target);
      }
      if(action==='web:visibility'){
        webVisible=data.visible===true;
        if(tinder&&!tinder.webContents.isDestroyed())tinder.webContents.send('tinder:settings',tinderSettings(await service.request('load')));
        return {ok:true};
      }
      if(action==='bounds')data={...data,x:0,y:0,width:Math.max(360,Math.min(1000,data.width||600)),height:780};
      if(action==='android:status' && data.platform==='tinder')data={...data,platform:'hinge'};
      return dispatch(action,data);
    }});
  }
  if(webMode)for(const platform of Object.keys(phones)){mobileVerificationRestores.add(platform);await restoreMobileVerification(platform)}
  scheduleMobileWatch();
 }).catch(error=>{if(webMode){console.error(error.message);app.exit(1);}else{dialog.showErrorBox('SpicySwipe could not start',error.message);app.quit();}});
 app.on('activate',()=>{if(!window&&service)createWindow();});
 app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
 app.on('before-quit',()=>{quitting=true;clearTimeout(mobileWatchTimer);for(const controller of mobileControllers.values())controller.shutdown();for(const state of mobileSessions.values())state.device.dispose();});
}
