const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const {EventEmitter}=require('node:events');
const P=require('../desktop/policy.cjs');
async function setup(androidConfig,checkpoints={},permissions={},web){
 const handlers={},events={},windows=[],views=[],opened=[],commands=[],savedAndroid=[],androidOptions=[];let commandGate,menu,webRequest,promptCount=0;const permissionFiles=new Map();if(permissions.saved)permissionFiles.set("location-permission.json",JSON.stringify(permissions.saved));let promptAnswer=0,settings={sidebarConsentGiven:true,messagingConfig:{autoSend:true}};
 class Contents extends EventEmitter{constructor(){super();this.mainFrame={url:''};this.messages=[];this.session={setPermissionRequestHandler:fn=>this.permissionRequest=fn,setPermissionCheckHandler:fn=>this.permissionCheck=fn};}getURL(){return this.mainFrame.url}isDestroyed(){return false}setWindowOpenHandler(fn){this.open=fn}send(channel,data){this.messages.push({channel,data});if(channel==='tinder:command')queueMicrotask(()=>events['tinder:result']({sender:this,senderFrame:this.mainFrame},{id:data.id,result:web?.renderer?.(data)||{connected:true,session:{status:'paused'}}}));}async loadURL(url){this.mainFrame.url=url}close(){}reload(){this.reloadCount=(this.reloadCount||0)+1}}
 class Window extends EventEmitter{constructor(options){super();this.options=options;this.webContents=new Contents();this.contentView={addChildView:()=>{}};windows.push(this);}async loadFile(file){this.webContents.mainFrame.url=require('node:url').pathToFileURL(file).href;}getContentSize(){return [1200,800]}isDestroyed(){return Boolean(this.destroyed)}show(){} focus(){} close(){this.destroyed=true;this.emit('closed');} }
 class View{constructor(){this.webContents=new Contents();views.push(this)}setVisible(v){this.visible=v}setBounds(b){this.bounds=b;this.boundsAtURL=this.webContents.getURL()}}
 class Service{async request(){if(web?.loadGate)await web.loadGate;return web?.settings||settings}async transaction(update){return web.settings=await update(web.settings)}}
 class Android{constructor(options){androidOptions.push(options);this.serial=null;this.inputEpoch=0}cancelInput(){this.inputEpoch++}async type(text){commands.push(text);if(commandGate)await commandGate;return {ok:true}}async select(serial){this.serial=serial;return {serial}}async deviceIdentity(){return {serial:this.serial,...(web?.deviceAvd?{avd:web.deviceAvd}:{})}}async inspect(){if(!this.serial)throw Error('Select a device');return {serial:this.serial}}async screenshot(){return 'frame'}async isAppInstalled(platform){return platform==='hinge'}async key(key){commands.push(key);return {key}}async status(){return {devices:[]}}dispose(){}}
 const app=new EventEmitter();Object.assign(app,{requestSingleInstanceLock:()=>true,whenReady:()=>Promise.resolve(),getPath:()=>web?.folder||'/tmp/spicy-test',getVersion:()=> '3.0.0',quit:()=>{}});
 const electron={app,BrowserWindow:Window,WebContentsView:View,ipcMain:{handle:(name,fn)=>handlers[name]=fn,on:(name,fn)=>events[name]=fn},safeStorage:{},shell:{openExternal:async url=>opened.push(url)},dialog:{showMessageBox:async()=>{promptCount++;return {response:promptAnswer}},showErrorBox:()=>{}},Menu:{buildFromTemplate:x=>x,setApplicationMenu:value=>menu=value,getApplicationMenu:()=>({getMenuItemById:id=>(menu||[]).flatMap(x=>x.submenu||[]).find(x=>x.id===id)})}};
 const filename=path.resolve('desktop/main.cjs');const context={require:name=>name==='node:fs/promises'?{readFile:async file=>{const name=path.basename(file);if(name==='android.json'&&androidConfig)return JSON.stringify(androidConfig);if(permissionFiles.has(name))return permissionFiles.get(name);throw Error('No saved setup')},writeFile:async(file,text)=>{if(path.basename(file)==='android.json')savedAndroid.push(JSON.parse(text));else permissionFiles.set(path.basename(file),text)},rename:async(from,to)=>{permissionFiles.set(path.basename(to),permissionFiles.get(path.basename(from)));permissionFiles.delete(path.basename(from))},unlink:async file=>permissionFiles.delete(path.basename(file))}:name==='electron'?electron:name==='../web/server.cjs'&&web?{credentialStore:()=>({}),start:async options=>{webRequest=options.request;const server=await web.startServer?.(options);return {emit:event=>{web.events.push(event);server?.emit(event)}}}}:name==='./service.cjs'?Service:name==='./android.cjs'?Android:name==='./managed-phone.cjs'?require('../desktop/managed-phone.cjs'):name==='./policy.cjs'?P:name==='./location-permission.cjs'?require('../desktop/location-permission.cjs'):name==='./mobile-checkpoint.cjs'?class {constructor(file){this.key=path.basename(file,'.json')}read(){return checkpoints[this.key]??null}write(value){checkpoints[this.key]=structuredClone(value)}}:name==='./mobile-controller.cjs'?require('../desktop/mobile-controller.cjs'):require('node:module').createRequire(filename)(name),__dirname:path.dirname(filename),process:web?{platform:process.platform,env:{SPICYSWIPE_WEB:'1',SPICYSWIPE_TINDER_HELD_SESSION:web.seed}}:process,setTimeout,clearTimeout,console};
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),context,{filename});for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));
 const ui=windows[0].webContents,event={sender:ui,senderFrame:ui.mainFrame};
 return {webCall:(action,data={})=>webRequest(action,data,{}),events,get menu(){return menu},get promptCount(){return promptCount},permissionFiles,app,windows,commands,savedAndroid,androidOptions,setGate:gate=>commandGate=gate,call:(action,data)=>handlers['desktop:request'](event,action,data),handlers,ui,event,views,opened,allow:()=>promptAnswer=1};
}
test('desktop IPC rejects foreign contents and subframes',async()=>{const x=await setup();await assert.rejects(x.handlers['desktop:request']({sender:{},senderFrame:{}},'load'),/Untrusted/);await assert.rejects(x.handlers['desktop:request']({...x.event,senderFrame:{url:x.ui.mainFrame.url}},'load'),/Untrusted/);assert.equal((await x.call('load')).sidebarConsentGiven,true);});
test('setup guide and disconnected context work before opening Tinder',async()=>{const x=await setup();await x.call('android:docs');assert.equal(x.opened[0],'https://developer.android.com/studio/run/managing-avds');assert.equal((await x.call('page',{action:'context'})).connected,false);});
test('platform switching preserves Tinder consent and running controls',async()=>{
 const x=await setup();await x.call('openTinder');const view=x.views[0],wc=view.webContents;
 assert.equal(Object.hasOwn(view,'bounds'),false,'desktop bounds remain owned by the renderer');
 assert.equal(view.visible,false);
 await x.call('bounds',{x:50,y:60,width:400,height:500,visible:true});
 assert.deepEqual({...view.bounds},{x:50,y:60,width:400,height:500});assert.equal(view.visible,true);
 await x.call('platform',{platform:'hinge'});assert.equal(view.visible,false);
 const sent=wc.messages.findLast(m=>m.channel==='tinder:settings');
 assert.equal(sent.data.sidebarConsentGiven,true);assert.equal(sent.data.desktopActive,true);
 assert.equal(wc.messages.some(m=>m.channel==='tinder:command'&&m.data.action==='pause'),false);
 await x.call('platform',{platform:'tinder'});assert.equal(view.visible,true);
 await x.call('bounds',{x:0,y:0,width:0,height:0,visible:false});assert.equal(view.visible,false);
 assert.deepEqual({...view.bounds},{x:0,y:0,width:0,height:0});
 await x.handlers['tinder:service']({sender:wc,senderFrame:wc.mainFrame},'generate',{});
 await assert.rejects(x.handlers['tinder:service']({sender:wc,senderFrame:wc.mainFrame},'save',{}),/Untrusted/);
});
test('only an explicit location approval grants exact Tinder main-frame geolocation',async()=>{const x=await setup();await x.call('openTinder');const wc=x.views[0].webContents;const permission=(kind,details={isMainFrame:true,requestingUrl:'https://tinder.com/app/recs'})=>new Promise(resolve=>wc.permissionRequest(wc,kind,resolve,details));assert.equal(await permission('geolocation'),false);x.allow();assert.equal(await permission('geolocation'),true);assert.equal(await permission('camera'),false);assert.equal(await permission('geolocation',{isMainFrame:false,requestingUrl:'https://tinder.com'}),false);assert.equal(await permission('geolocation',{isMainFrame:true,requestingUrl:'https://evil.test'}),false);assert.equal(wc.permissionCheck(wc,'geolocation','https://tinder.com',{isMainFrame:true}),true);assert.equal(wc.permissionCheck(wc,'geolocation','https://evil.test',{isMainFrame:true}),false);});

test('reopening a Mac window resets main platform to the new renderer default',async()=>{const x=await setup();await x.call('platform',{platform:'hinge'});x.windows[0].emit('closed');x.app.emit('activate');for(let i=0;i<4;i++)await new Promise(r=>setImmediate(r));const wc=x.windows.at(-1).webContents;const event={sender:wc,senderFrame:wc.mainFrame};await x.handlers['desktop:request'](event,'openTinder');const remote=x.views.at(-1).webContents;const state=await x.handlers['tinder:service']({sender:remote,senderFrame:remote.mainFrame},'load');assert.equal(state.desktopActive,true);});


test('Android pop-out is a sandboxed singleton with a restricted IPC surface',async()=>{
 const x=await setup();await x.call('platform',{platform:'hinge'});
 await assert.rejects(x.call('android:popout'),/Select|device/i);
 await x.call('android:select',{serial:'emulator-5554'});
 await x.call('android:popout');await x.call('android:popout');
 assert.equal(x.windows.length,2);
 const child=x.windows[1],wc=child.webContents,event={sender:wc,senderFrame:wc.mainFrame};
 assert.equal(child.options.webPreferences.sandbox,true);assert.equal(child.options.webPreferences.nodeIntegration,false);
 assert.equal((await x.handlers['android:request'](event,'state')).serial,'emulator-5554');
 assert.equal((await x.handlers['android:request'](event,'android:key',{key:'Enter'})).key,'Enter');
 await assert.rejects(x.handlers['desktop:request'](event,'load'),/Untrusted/);
 await assert.rejects(x.handlers['android:request'](event,'save',{}),/Untrusted|Unsupported/);
 await assert.rejects(x.handlers['android:request']({...event,senderFrame:{url:wc.mainFrame.url}},'state'),/Untrusted/);
 let blocked=false;wc.emit('will-navigate',{preventDefault:()=>blocked=true},'https://evil.test');assert.equal(blocked,true);
 assert.equal(wc.open({url:'https://evil.test'}).action,'deny');
 child.close();assert.equal(x.ui.messages.findLast(m=>m.data.type==='android:popout').data.data.open,false);
 await assert.rejects(x.handlers['android:request'](event,'android:key',{key:'Enter'}),/Untrusted/);
});

test('switching device or platform closes detached Android controls',async()=>{
 const x=await setup();await x.call('platform',{platform:'hinge'});await x.call('android:select',{serial:'emulator-5554'});
 await x.call('android:popout');const first=x.windows[1];
 await x.call('android:select',{serial:'emulator-5556'});assert.equal(first.destroyed,true);
 await x.call('android:popout');const second=x.windows[2];
 await x.call('platform',{platform:'tinder'});assert.equal(second.destroyed,true);
});


test('docking cancels queued pop-out input and serializes new workspace input after in-flight work',async()=>{
 const x=await setup();await x.call('platform',{platform:'hinge'});await x.call('android:select',{serial:'emulator-5554'});await x.call('android:popout');
 const wc=x.windows[1].webContents,event={sender:wc,senderFrame:wc.mainFrame};let finish;x.setGate(new Promise(r=>finish=r));
 const typing=x.handlers['android:request'](event,'android:type',{text:'pending'});await new Promise(r=>setImmediate(r));
 const queued=x.handlers['android:request'](event,'android:key',{key:'Enter'});const rejection=assert.rejects(queued,/changed|cancel/i);
 await x.handlers['android:request'](event,'dock');
 const backspace=x.call('android:key',{key:'Backspace'});await new Promise(r=>setImmediate(r));assert.deepEqual(x.commands,['pending']);
 finish();await typing;await rejection;await backspace;assert.deepEqual(x.commands,['pending','Backspace']);
});

test('mobile IPC is restricted to the selected Android platform and trusted workspace',async()=>{
 const x=await setup();await assert.rejects(x.call('mobile:request',{action:'status'}),/Hinge|Bumble|platform/i);await x.call('platform',{platform:'hinge'});assert.equal((await x.call('mobile:request',{action:'status'})).platform,'hinge');await assert.rejects(x.handlers['desktop:request']({sender:{},senderFrame:{}},'mobile:request',{action:'start'}),/Untrusted/);
});
test('selected Android device is remembered for the next setup without starting automation',async()=>{
 const x=await setup();await x.call('platform',{platform:'hinge'});await x.call('android:select',{serial:'emulator-5554'});assert.equal(x.savedAndroid.at(-1).platforms.hinge.preferredSerial,'emulator-5554');assert.equal((await x.call('android:status')).preferredSerial,'emulator-5554');assert.equal((await x.call('mobile:request',{action:'status'})).session.status,'idle');
});

test('explicit platform dispatch keeps device lanes independent across tab switches',async()=>{
 const x=await setup();await x.call('android:select',{platform:'hinge',serial:'hinge-phone'});await x.call('android:select',{platform:'bumble',serial:'bumble-phone'});
 let finish;x.setGate(new Promise(r=>finish=r));const typing=x.call('android:type',{platform:'hinge',text:'hinge-input'});await new Promise(r=>setImmediate(r));
 await x.call('platform',{platform:'tinder'});assert.equal((await x.call('android:key',{platform:'bumble',key:'Enter'})).key,'Enter');
 assert.equal((await x.call('android:inspect',{platform:'hinge'})).serial,'hinge-phone');assert.equal((await x.call('android:inspect',{platform:'bumble'})).serial,'bumble-phone');finish();await typing;
 assert.equal((await x.call('android:status',{platform:'hinge'})).preferredSerial,'hinge-phone');assert.equal((await x.call('android:status',{platform:'bumble'})).preferredSerial,'bumble-phone');
});
test('one serial cannot be assigned to both platform sessions',async()=>{const x=await setup();await x.call('android:select',{platform:'hinge',serial:'dedicated'});await assert.rejects(x.call('android:select',{platform:'bumble',serial:'dedicated'}),/another platform/);assert.equal((await x.call('android:inspect',{platform:'hinge'})).serial,'dedicated');});

test('concurrent device reservations reject duplicate serials before either selection drains',async()=>{const x=await setup();const first=x.call('android:select',{platform:'hinge',serial:'reserved'});await assert.rejects(x.call('android:select',{platform:'bumble',serial:'reserved'}),/another platform/);await first;});
test('changing one device cancels its queued input without changing the other binding',async()=>{const x=await setup();await x.call('android:select',{platform:'hinge',serial:'old'});await x.call('android:select',{platform:'bumble',serial:'bumble'});let finish;x.setGate(new Promise(r=>finish=r));const typing=x.call('android:type',{platform:'hinge',text:'in-flight'});await new Promise(r=>setImmediate(r));const queued=x.call('android:key',{platform:'hinge',key:'Enter'});const rejected=assert.rejects(queued,/changed|canceled/);await x.call('android:select',{platform:'hinge',serial:'new'});assert.equal((await x.call('android:inspect',{platform:'bumble'})).serial,'bumble');finish();await typing;await rejected;assert.equal(x.commands.includes('Enter'),false);});

test('Stop cancels a start waiting behind input without stopping another platform',async()=>{const x=await setup();await x.call('android:select',{platform:'hinge',serial:'hinge'});let finish;x.setGate(new Promise(r=>finish=r));const typing=x.call('android:type',{platform:'hinge',text:'pending'});await new Promise(r=>setImmediate(r));const start=x.call('mobile:request',{platform:'hinge',action:'start'});const rejected=assert.rejects(start,/changed/);await x.call('mobile:request',{platform:'hinge',action:'stop'});assert.equal((await x.call('mobile:request',{platform:'bumble',action:'status'})).session.status,'idle');finish();await typing;await rejected;});

test('canceled selection releases a reservation even when revision changes before selecting',async()=>{const x=await setup();const choosing=x.call('android:select',{platform:'hinge',serial:'released'});const rejected=assert.rejects(choosing,/changed/);await x.call('mobile:request',{platform:'hinge',action:'stop'});await rejected;await x.call('android:select',{platform:'bumble',serial:'released'});assert.equal((await x.call('android:inspect',{platform:'bumble'})).serial,'released');});

test('saved Hinge graphics override stays separate from Bumble and survives device preference writes',async()=>{const x=await setup({platforms:{hinge:{graphicsMode:'host-opengl'}}});await x.call('android:status',{platform:'hinge'});await x.call('android:status',{platform:'bumble'});assert.equal(x.androidOptions[0].graphicsMode,'host-opengl');assert.equal(x.androidOptions[1].graphicsMode,undefined);await x.call('android:select',{platform:'hinge',serial:'emulator-5554'});assert.equal(x.savedAndroid.at(-1).platforms.hinge.graphicsMode,'host-opengl');});

test('reconnecting after process restart preserves the restored mobile budget and close pauses it',async()=>{
 const config=require('../desktop/mobile-config.cjs').normalize(),endsAt=Date.now()+600000;
 const checkpoints={hinge:{version:1,platform:'hinge',config,binding:{serial:'emulator-5554'},pendingAction:null,recoveryAttempts:0,session:{status:'running',count:8,endsAt,config:config.swipe,nextBreakAt:20,breakUntil:null,completionReason:''}}};
 const x=await setup(undefined,checkpoints);await x.call('platform',{platform:'hinge'});const restored=await x.call('mobile:request',{platform:'hinge',action:'status'});assert.equal(restored.session.status,'paused');await x.call('android:select',{platform:'hinge',serial:'emulator-5554'});const connected=await x.call('mobile:request',{platform:'hinge',action:'status'});assert.equal(connected.session.status,'paused');assert.equal(connected.session.count,8);assert.equal(connected.session.endsAt,endsAt);x.app.emit('before-quit');assert.equal(checkpoints.hinge.session.status,'paused');assert.equal(checkpoints.hinge.session.count,8);
});

test('raw device input invalidates paused resume observations made before and during the command',async()=>{
 const config=require('../desktop/mobile-config.cjs').normalize(),endsAt=Date.now()+600000;
 const x=await setup(undefined,{hinge:{version:1,platform:'hinge',config,binding:{serial:'emulator-5554'},pendingAction:null,recoveryAttempts:0,
  session:{status:'running',count:8,endsAt,config:config.swipe,nextBreakAt:20,breakUntil:null,completionReason:''}}});
 const mobile=(action,data)=>x.call('mobile:request',{platform:'hinge',action,data});
 await x.call('android:select',{platform:'hinge',serial:'emulator-5554'});
 const before=await mobile('status');assert.equal(before.session.status,'paused');assert.equal(before.screen,null);
 let finish;x.setGate(new Promise(resolve=>{finish=resolve}));
 const typing=x.call('android:type',{platform:'hinge',text:'input'});await new Promise(resolve=>setImmediate(resolve));
 const during=await mobile('status');finish();await typing;
 const after=await mobile('status');assert.equal(after.session.runId,before.session.runId);assert.equal(after.session.count,8);
 for(const observation of [before,during]){
  assert.ok(after.resumeEpoch>observation.resumeEpoch);
  await assert.rejects(mobile('start',{resumeRunId:observation.session.runId,expectedResumeEpoch:observation.resumeEpoch}),/no longer paused/);
 }
});


test('explicit location approval survives relaunch and Privacy can revoke it',async()=>{
 const x=await setup();await x.call('openTinder');x.allow();const wc=x.views[0].webContents;
 assert.equal(await new Promise(resolve=>wc.permissionRequest(wc,'geolocation',resolve,{isMainFrame:true,requestingUrl:'https://tinder.com/app/recs'})),true);
 const saved=JSON.parse(x.permissionFiles.get('location-permission.json')||'null');assert.equal(saved?.tinderGeolocation,true);
 const reopened=await setup(undefined,{}, {saved});await reopened.call('openTinder');const remote=reopened.views[0].webContents;
 assert.equal(await new Promise(resolve=>remote.permissionRequest(remote,'geolocation',resolve,{isMainFrame:true,requestingUrl:'https://tinder.com/app/recs'})),true);assert.equal(reopened.promptCount,0);
 const item=reopened.menu.find(x=>x.label==='Privacy').submenu.find(x=>x.type==='checkbox');assert.equal(item.checked,true);item.checked=false;await item.click(item);
 assert.equal(remote.permissionCheck(remote,'geolocation','https://tinder.com',{isMainFrame:true}),false);
 assert.equal(JSON.parse(reopened.permissionFiles.get('location-permission.json')).tinderGeolocation,false);assert.equal(remote.reloadCount,1);
});


test('a resumed preview and its input remain bound to the expected phone', async () => {
 const x = await setup();
 const expected = {platform:'hinge', expectedSerial:'first'};
 await x.call('android:select', {platform:'hinge', serial:'first'});
 assert.equal(await x.call('android:screenshot', expected), 'frame');
 await x.call('android:select', {platform:'hinge', serial:'second'});
 await assert.rejects(x.call('android:screenshot', expected), /selected Android device changed/);
 await assert.rejects(x.call('android:key', {...expected,key:'Enter'}), /selected Android device changed/);
 assert.deepEqual(x.commands, []);
});

test('checking an installation only reads the package on the expected phone', async () => {
 const x = await setup();
 await x.call('android:select', {platform:'hinge',serial:'first'});
 await assert.rejects(x.call('android:checkInstallation',{platform:'hinge'}));
 await assert.rejects(x.call('android:checkInstallation',{platform:'hinge',expectedSerial:'wrong'}));
 const result = await x.call('android:checkInstallation',{platform:'hinge',expectedSerial:'first'});
 assert.equal(result.installed, true);
 assert.deepEqual(x.commands, []);
});

test('Tinder status can be explicitly observed while an Android phone is visible',async()=>{
 const x=await setup();
 await x.call('openTinder');await x.call('platform',{platform:'hinge'});
 assert.equal((await x.call('page',{action:'context'})).connected,false);
 assert.equal((await x.call('page',{action:'context',platform:'tinder'})).connected,true);
});

function heldWebFixture(t,options={}) {
 const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'spicy-web-held-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 if(process.platform==='win32')require('./fixtures/web-receipt-directory.cjs')(t,path.join(folder,'sessions'));
 const source={version:1,runId:'a'.repeat(32),count:7,limit:10,endsAt:null};
 const raw={connected:true,context:{page:'/app/recs'},capabilities:{budgetGuard:1},session:{status:'idle',phase:'idle',count:0,runId:null,endsAt:null,limit:10,nextActionAt:null,completionReason:'',error:''},automaticDraft:null};
 return {folder,source,raw,seed:JSON.stringify(source),events:[],renderer:()=>raw,
  settings:{sidebarConsentGiven:true,swipeConfig:{maxSwipes:10,sessionMinutes:null,allowBackground:true,likeRatio:1},messagingConfig:{autoSend:false,autoMessageOnMatch:false}},...options};
}
test('web page commands and events show the held Tinder budget before opening and across tab or renderer changes',async t=>{
 const web=heldWebFixture(t),password='synthetic-held-workspace';let base,started;
 const listening=new Promise(resolve=>{started=resolve});
 web.startServer=async options=>{
  const api=await require('../web/server.cjs').start({...options,password,port:0,host:'127.0.0.1'});
  t.after(()=>{api.server.closeAllConnections();return new Promise(resolve=>api.server.close(resolve))});
  base='http://127.0.0.1:'+api.server.address().port;started();return api;
 };
 const x=await setup(undefined,{}, {},web);await listening;
 const post=(path,data,cookie='')=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(data)});
 const request={action:'page',data:{platform:'tinder',action:'context'}};
 const context=()=>x.webCall('page',{platform:'tinder',action:'context'});
 const held=value=>{assert.equal(value.session.count,7);assert.equal(value.session.limit,10);assert.equal(value.session.runId,web.source.runId);assert.equal(value.tinderHandoff.stage,'held')};
 assert.equal((await post('/api/request',request)).status,401);
 const login=await post('/api/login',{password});assert.equal(login.status,200);
 const receipt=await post('/api/request',request,login.headers.get('set-cookie').split(';')[0]);assert.equal(receipt.status,200);
 held((await receipt.json()).result);
 held(await context());
 await x.webCall('openTinder');const wc=x.views[0].webContents,event={sender:wc,senderFrame:wc.mainFrame};
 held(await context());
 await assert.rejects(x.webCall('page',{platform:'tinder',action:'start'}));
 assert.equal(wc.messages.some(m=>m.channel==='tinder:command'&&m.data.action==='start'),false);
 x.events['tinder:state'](event,web.raw);held(web.events.at(-1).data);
 await x.webCall('platform',{platform:'hinge'});
 const mobile=await x.webCall('mobile:request',{platform:'hinge',action:'status'});assert.equal(mobile.session.status,'idle');
 held(await context());wc.emit('render-process-gone');held(web.events.at(-1).data);
 await x.webCall('reloadTinder');held(await context());
});
test('web page recovery stays unavailable without an imported session',async t=>{
 const web=heldWebFixture(t,{seed:''}),x=await setup(undefined,{}, {},web);
 await x.webCall('openTinder');
 assert.equal((await x.webCall('page',{platform:'tinder',action:'context'})).session.count,0);
 await assert.rejects(x.webCall('page',{platform:'tinder',action:'continueHeld',data:{}}));
 assert.equal(x.views[0].webContents.messages.some(m=>m.data?.action==='continueHeld'),false);
});
test('web page continuation rechecks owner settings and sends only a guarded remaining budget',async t=>{
 const web=heldWebFixture(t),x=await setup(undefined,{}, {},web);
 await x.webCall('openTinder');
 const remaining=3,next='b'.repeat(32),wc=x.views[0].webContents;
 const data={sourceRunId:web.source.runId,sourceCount:7,remaining,acceptPossibleRepeat:true};
 const recover=()=>x.webCall('page',{platform:'tinder',action:'continueHeld',data});
 const original=structuredClone(web.settings);
 let start;
 web.renderer=command=>{
  if(command.action==='start'){
   start=command.data;
   Object.assign(web.raw.session,{status:'running',phase:'waiting',runId:next,limit:remaining});
  }
  return {...web.raw,guardedStartReady:command.data?.budgetGuard?.maxSwipes===web.settings.swipeConfig.maxSwipes};
 };
 for(const edit of [
  s=>{s.sidebarConsentGiven=false},s=>{s.swipeConfig.allowBackground=false},s=>{s.swipeConfig.likeRatio=.5},
  s=>{s.messagingConfig.autoSend=true},s=>{s.messagingConfig.autoMessageOnMatch=true},
  s=>{s.swipeConfig.maxSwipes=20},s=>{s.swipeConfig.sessionMinutes=10}
 ]){
  web.settings=structuredClone(original);edit(web.settings);
  await assert.rejects(recover());assert.equal(start,undefined);
 }
 web.settings=structuredClone(original);
 const result=await recover();
 assert.equal(web.settings.swipeConfig.maxSwipes,remaining);assert.equal(web.settings.swipeConfig.sessionMinutes,null);
 assert.equal(start.budgetGuard.maxSwipes,remaining);assert.equal(start.budgetGuard.previousRunId,null);
 assert.equal(result.session.runId,web.source.runId);assert.equal(result.session.count,7);
 assert.equal(result.tinderHandoff.rendererSession.runId,next);
 assert.equal(wc.messages.some(m=>m.data?.action==='continueHeld'),false);
 web.raw.session.count=1;
 x.events['tinder:state']({sender:wc,senderFrame:wc.mainFrame},web.raw);assert.equal(web.events.at(-1).data.session.count,8);
 await assert.rejects(recover());
 assert.equal(wc.messages.filter(m=>m.data?.action==='start').length,1);
 const archive=()=>x.webCall('page',{platform:'tinder',action:'archiveHeld',data:{sourceRunId:web.source.runId,finalCount:10}});
 await assert.rejects(archive());
 Object.assign(web.raw.session,{count:remaining,status:'complete',phase:'complete',completionReason:'limit'});
 x.events['tinder:state']({sender:wc,senderFrame:wc.mainFrame},web.raw);
 const archived=await archive();
 assert.equal(archived.tinderHandoffArchived.count,10);
 assert.equal(wc.messages.some(m=>m.data?.action==='archiveHeld'),false);
});

function durableWebFixture(t){
 const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'tinder-ipc-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 if(process.platform==='win32')require('./fixtures/web-receipt-directory.cjs')(t,path.join(folder,'sessions'));
 return {folder,events:[],settings:require('../shared/core').publicSettings(require('../shared/core').migrate({sidebarConsentGiven:true}))};
}
function durableRun(){
 const config=require('../shared/core').swipeSettings({maxSwipes:1000,sessionMinutes:null,likeRatio:1,allowBackground:true});
 return {session:{status:'running',phase:'waiting',count:0,limit:1000,runId:'a'.repeat(32),endsAt:null,
  nextActionAt:null,error:'',completionReason:'',config,nextBreakAt:50,breakUntil:null},
  lastCard:null,pendingAction:null,nextFeedRefreshAt:0,intent:'running',verifiedThroughCount:0};
}
test('private Tinder checkpoint IPC rejects public callers, subframes, stale documents and duplicate attaches',async t=>{
 const web=durableWebFixture(t),x=await setup(undefined,{}, {},web);await x.webCall('openTinder');
 const wc=x.views[0].webContents,event={sender:wc,senderFrame:wc.mainFrame},call=x.handlers['tinder:checkpoint'];
 assert.equal(typeof call,'function');
 await assert.rejects(call(x.event,'attach'),/Untrusted/);
 await assert.rejects(call({...event,senderFrame:{url:wc.mainFrame.url}},'attach'),/Untrusted/);
 await assert.rejects(x.webCall('page',{action:'checkpoint',data:{}}),/Unknown/);
 const ticket=await call(event,'attach');assert.equal(ticket.revision,0);assert.equal(ticket.documentId.length,36);
 await assert.rejects(call(event,'attach'),/owner|attached|changed/i);
 const request={documentId:ticket.documentId,revision:0,kind:'start',checkpoint:durableRun()};
 const saved=await call(event,'write',request);assert.equal(saved.revision,1);
 await assert.rejects(call(event,'write',request),/revision|changed/i);
 wc.emit('did-start-navigation',{isMainFrame:true,url:'https://tinder.com/app/recs',isSameDocument:false});
 await assert.rejects(call(event,'write',{...request,revision:1}),/document|ownership/i);
 const next=await call(event,'attach');assert.notEqual(next.documentId,ticket.documentId);assert.equal(next.checkpoint.session.runId,'a'.repeat(32));
});
test('host Pause durably revokes a Tinder writer before dispatch and saved runs open without a browser tab',async t=>{
 const web=durableWebFixture(t),x=await setup(undefined,{}, {},web);await x.webCall('openTinder');
 const wc=x.views[0].webContents,event={sender:wc,senderFrame:wc.mainFrame},call=x.handlers['tinder:checkpoint'];
 assert.equal(typeof call,'function');const owner=await call(event,'attach');
 await call(event,'write',{documentId:owner.documentId,revision:0,kind:'start',checkpoint:durableRun()});
 let controlled=false;web.renderer=command=>{
  if(command.action==='applyCheckpointControl'){
   const saved=JSON.parse(fs.readFileSync(path.join(web.folder,'sessions','tinder.json'))).checkpoint;
   assert.equal(saved.intent,'paused');assert.equal(command.data.checkpoint.session.runId,'a'.repeat(32));
   controlled=true;
  }
  return {connected:true,session:{status:'paused'}};
 };
 await x.webCall('page',{action:'pause'});assert.equal(controlled,true);
 await assert.rejects(call(event,'write',{documentId:owner.documentId,revision:1,kind:'state',checkpoint:durableRun()}),/revision|changed/i);
 const checkpointFile=path.join(web.folder,'sessions','tinder.json'),savedBytes=fs.readFileSync(checkpointFile,'utf8');
 let onPresence;web.startServer=async options=>{onPresence=options.onPresence};
 const next=await setup(undefined,{}, {},web);assert.equal(next.views.length,1);
 const view=next.views[0],nextWC=view.webContents;
 assert.equal(Object.hasOwn(view,'bounds'),true,'restored web Tinder needs host bounds before any client request');
 assert.deepEqual({...view.bounds},{x:0,y:0,width:600,height:780});
 assert.equal(view.boundsAtURL,'','host bounds must precede the first Tinder load');
 assert.equal(view.visible,true,'web Tinder must render before any client connects');
 onPresence(false);await new Promise(resolve=>setImmediate(resolve));
 assert.equal(view.visible,true);
 assert.deepEqual({...view.bounds},{x:0,y:0,width:600,height:780});
 assert.equal(nextWC.messages.findLast(message=>message.channel==='tinder:settings').data.desktopVisible,false);
 await next.webCall('platform',{platform:'bumble'});
 assert.equal(view.visible,true);
 assert.equal((await next.webCall('page',{action:'context'})).connected,false,'rendering must not change the selected platform');
 await next.webCall('bounds',{x:0,y:0,width:0,height:0,visible:false});
 assert.equal(view.visible,true,'hidden client panes must not hide the web host renderer');
 assert.deepEqual({...view.bounds},{x:0,y:0,width:600,height:780});
 assert.equal(nextWC.messages.findLast(message=>message.channel==='tinder:settings').data.desktopVisible,false);
 assert.equal(nextWC.messages.some(message=>message.channel==='tinder:command'),false);
 assert.equal(fs.readFileSync(checkpointFile,'utf8'),savedBytes);
 const restored=await next.handlers['tinder:checkpoint']({sender:nextWC,senderFrame:nextWC.mainFrame},'attach');
 assert.equal(restored.checkpoint.intent,'paused');assert.equal(restored.checkpoint.session.runId,'a'.repeat(32));
});

test('web startup reconnects only an armed final verification and shutdown preserves its intent',async t=>{
 const web=durableWebFixture(t);web.deviceAvd='fixture-avd';
 const config=require('../desktop/mobile-config.cjs').normalize({swipe:{maxSwipes:1000,sessionMinutes:null,allowBackground:true}});
 const s={status:'complete',phase:'complete',count:1000,limit:1000,runId:'final-fixture-run',endsAt:null,
  nextActionAt:null,error:'',completionReason:'limit',config:config.swipe,nextBreakAt:50,breakUntil:null};
 const checkpoints={hinge:{version:1,platform:'hinge',config,binding:{serial:'fixture-phone',avd:'fixture-avd'},
  session:s,pendingAction:{kind:'like',identity:'fixture-previous',name:'Fixture',runId:s.runId,sessionEndsAt:null,count:1000,createdAt:Date.now(),issued:true},
  verificationArmed:true,verificationProgress:{runId:s.runId,count:999},recoveryAttempts:0}};
 const scheduled=[],original=setTimeout;t.mock.method(global,'setTimeout',(fn,ms,...args)=>{if(ms===30000)scheduled.push(fn);return original(fn,ms,...args)});
 const x=await setup({platforms:{hinge:{preferredSerial:'fixture-phone',preferredAvd:'fixture-avd'}}},checkpoints,{},web);
 assert.equal((await x.webCall('android:inspect',{platform:'hinge'})).serial,'fixture-phone');
 assert.ok(scheduled.length>0);assert.equal(checkpoints.hinge.session.count,1000);assert.equal(checkpoints.hinge.verificationArmed,true);
 x.app.emit('before-quit');x.windows[0].emit('closed');
 assert.equal(checkpoints.hinge.verificationArmed,true);assert.ok(checkpoints.hinge.pendingAction);
 assert.equal(checkpoints.hinge.session.runId,s.runId);assert.equal(x.commands.length,0);
 const paused=structuredClone(checkpoints);paused.hinge.session={...paused.hinge.session,status:'paused',phase:'paused',count:10,completionReason:''};
 paused.hinge.pendingAction.count=10;paused.hinge.verificationProgress.count=9;
 const y=await setup({platforms:{hinge:{preferredSerial:'fixture-phone',preferredAvd:'fixture-avd'}}},paused,{},durableWebFixture(t));
 await assert.rejects(y.webCall('android:inspect',{platform:'hinge'}),/Select/);y.app.emit('before-quit');
 const interrupted=structuredClone(checkpoints),manualWeb=durableWebFixture(t);manualWeb.deviceAvd='fixture-avd';
 const manual=await setup({platforms:{hinge:{preferredSerial:'fixture-phone',preferredAvd:'fixture-avd'}}},interrupted,{},manualWeb);
 await manual.webCall('android:key',{platform:'hinge',key:'Escape'});
 assert.equal(interrupted.hinge.verificationArmed,false);manual.app.emit('before-quit');
 const foreground=structuredClone(checkpoints);foreground.hinge.config.swipe.allowBackground=false;foreground.hinge.session.config.allowBackground=false;
 const hiddenWeb=durableWebFixture(t);hiddenWeb.deviceAvd='fixture-avd';
 const hidden=await setup({platforms:{hinge:{preferredSerial:'fixture-phone',preferredAvd:'fixture-avd'}}},foreground,{},hiddenWeb);
 await assert.rejects(hidden.webCall('android:inspect',{platform:'hinge'}),/Select/);
 assert.equal(foreground.hinge.verificationArmed,false);hidden.app.emit('before-quit');

});

test('an explicit device selection during terminal checkpoint load wins over startup reconnection',async t=>{
 const web=durableWebFixture(t);web.deviceAvd='fixture-avd';let release;
 web.loadGate=new Promise(resolve=>release=resolve);
 const config=require('../desktop/mobile-config.cjs').normalize({swipe:{maxSwipes:1000,sessionMinutes:null,allowBackground:true}});
 const checkpoints={hinge:{version:1,platform:'hinge',config,binding:{serial:'saved-phone',avd:'fixture-avd'},
  session:{status:'complete',phase:'complete',count:1000,limit:1000,runId:'fixture-run',endsAt:null,nextActionAt:null,error:'',completionReason:'limit',config:config.swipe,nextBreakAt:50,breakUntil:null},
  pendingAction:{kind:'like',identity:'fixture-previous',name:'Fixture',runId:'fixture-run',sessionEndsAt:null,count:1000,createdAt:Date.now(),issued:true},
  verificationArmed:true,verificationProgress:{runId:'fixture-run',count:999},recoveryAttempts:0}};
 const x=await setup({platforms:{hinge:{preferredSerial:'saved-phone',preferredAvd:'fixture-avd'}}},checkpoints,{},web);
 await x.webCall('android:select',{platform:'hinge',serial:'chosen-phone'});release();
 for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await x.webCall('android:inspect',{platform:'hinge'})).serial,'chosen-phone');
 assert.equal(checkpoints.hinge.verificationArmed,false);assert.equal(checkpoints.hinge.session.count,1000);
 assert.ok(checkpoints.hinge.pendingAction);x.app.emit('before-quit');
});
