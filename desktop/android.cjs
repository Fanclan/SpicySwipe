'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');

const APPS = Object.freeze({ hinge: 'co.hinge.app', bumble: 'com.bumble.app' });
const KEYS = Object.freeze({ Backspace: 67, Delete: 112, Enter: 66, Tab: 61, ArrowLeft: 21, ArrowRight: 22, ArrowUp: 19, ArrowDown: 20, Escape: 4, Home: 122, End: 123 });
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const managedLaunchers = new Set(['com.google.android.apps.nexuslauncher','com.android.launcher3']);
const pixelLauncherHome='com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity';
const componentPattern = /^([A-Za-z][A-Za-z0-9_.]*)\/(\.?[A-Za-z][A-Za-z0-9_.]*)$/;
const watchdogLimit=1024*1024;
function watchdogHeaders(text){
  if(typeof text!=='string'||Buffer.byteLength(text)>watchdogLimit)return null;
  const entries=[],seen=new Set();
  for(const line of text.split(/\r?\n/).filter(line=>/^\d{4}-/.test(line))){
    const match=/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) system_server_watchdog \((?:compressed )?text, ([1-9]\d*) bytes\)$/.exec(line);
    if(!match||seen.has(match[1])||!Number.isSafeInteger(Number(match[2])))return null;
    const local=Date.parse(match[1].replace(' ','T')+'Z');
    if(!Number.isFinite(local)||new Date(local).toISOString().slice(0,19).replace('T',' ')!==match[1])return null;
    seen.add(match[1]);entries.push({header:line,stamp:match[1],local});
  }
  return entries;
}
async function boundedWatchdogReports(read,{deviceTimeMs,uptimeMs,offsetMinutes}){
  const entries=watchdogHeaders(await read('dumpsys','dropbox','system_server_watchdog'));
  if(!entries||!Number.isFinite(deviceTimeMs)||!Number.isFinite(uptimeMs)||uptimeMs<120000||
     !Number.isInteger(offsetMinutes)||Math.abs(offsetMinutes)>840)return;
  const recent=entries.filter(entry=>{
    const at=entry.local-offsetMinutes*60000;
    return at<=deviceTimeMs&&deviceTimeMs-at<=600000&&at>=deviceTimeMs-uptimeMs+5000;
  }).sort((a,b)=>a.local-b.local).slice(-2);
  let combined='';
  for(const entry of recent){
    const report=await read('dumpsys','dropbox','--print','system_server_watchdog',...entry.stamp.split(' '));
    const headers=watchdogHeaders(report);
    // Exact filters must return exactly the selected immutable entry. Android's
    // stored-entry [[TRUNCATED]] tail is allowed; missing transport/end data is not.
    if(headers?.length!==1||headers[0].header!==entry.header||!/(?:^|\n)End Data File\s*$/.test(report))return;
    combined+=(combined?'\n':'')+report;
    if(Buffer.byteLength(combined)>watchdogLimit)return;
  }
  return combined||undefined;
}
function normalizedComponent(value) {
  const match = componentPattern.exec(value || '');
  if (!match) return null;
  return match[1]+'/'+(match[2].startsWith('.') ? match[1]+match[2] : match[2]);
}
function resolvedComponent(output, pkg) {
  const components = output.split(/\r?\n/).map(line=>line.trim()).filter(line=>componentPattern.test(line));
  return components.length===1 && components[0].startsWith(pkg+'/') ? components[0] : null;
}
function focusedHomeWindow(output, home) {
  const lines=output.split(/\r?\n/).map(line=>line.trim());
  const focusedWindows=lines.filter(line=>line.startsWith('mCurrentFocus='));
  const focusedApps=lines.filter(line=>line.startsWith('mFocusedApp='));
  if(focusedWindows.length!==1||focusedApps.length!==1)return false;
  const window=/^mCurrentFocus=(Window\{[a-f\d]+ u0 ([^\s}]+)\})$/i.exec(focusedWindows[0]);
  const activity=/^mFocusedApp=ActivityRecord\{[^}]*?\bu0 ([^\s}]+)(?:\s|})/.exec(focusedApps[0]);
  if(!window||!activity||normalizedComponent(window[2])!==home||normalizedComponent(activity[1])!==home)return false;
  // A dialog can use its owner's activity name. Check the type of the actual focused window.
  const header=lines.findIndex(line=>/^Window #\d+ Window\{/.test(line)&&line.endsWith(' '+window[1]+':'));
  if(header===-1)return false;
  for(const line of lines.slice(header+1)){
    if(/^Window #\d+ Window\{/.test(line))break;
    if(line.startsWith('mAttrs='))return /\bty=BASE_APPLICATION\b/.test(line);
  }
  return false;
}
function managedStartupWindow(output, expectedPackage) {
  const lines=output.split(/\r?\n/).map(line=>line.trim());
  const focus=lines.filter(line=>line.startsWith('mCurrentFocus=')),apps=lines.filter(line=>line.startsWith('mFocusedApp='));
  if(focus.length!==1||apps.length!==1)return null;
  const activity=/^mFocusedApp=ActivityRecord\{[^}]*?\bu0 ([^\s}]+)(?:\s|})/.exec(apps[0]);
  const component=normalizedComponent(activity?.[1]);
  if(!component)return null;
  const pkg=component.split('/')[0];
  const window=/^mCurrentFocus=(Window\{[a-f\d]+ u0 [^}]+\})$/i.exec(focus[0]);
  if(!window)return null;
  const headers=lines.flatMap((line,index)=>/^Window #\d+ Window\{/.test(line)&&line.endsWith(' '+window[1]+':')?[index]:[]);
  if(headers.length!==1)return null;
  const end=lines.findIndex((line,index)=>index>headers[0]&&/^Window #\d+ Window\{/.test(line));
  const block=lines.slice(headers[0]+1,end<0?undefined:end).join('\n');
  const one=(pattern,value)=>{const matches=[...block.matchAll(pattern)];return matches.length===1&&matches[0][1]===value};
  const visible=one(/\bmDisplayId=(\d+)/g,'0')&&one(/\bmHasSurface=(true|false)/g,'true')&&
    one(/\bisReadyForDisplay\(\)=(true|false)/g,'true')&&one(/\bshown=(true|false)/g,'true')&&
    one(/\bisOnScreen=(true|false)/g,'true')&&one(/\bisVisible=(true|false)/g,'true');
  if(visible&&one(/\bpackage=(\S+)/g,pkg)&&focusedHomeWindow(output,component)){
    if(pkg===expectedPackage)return {kind:'ready',key:JSON.stringify([focus[0],component])};
    if(Object.values(APPS).includes(expectedPackage)&&component===pixelLauncherHome)
      return {kind:'pixel-launcher-home',key:JSON.stringify([focus[0],component])};
    if(!managedLaunchers.has(pkg)&&!['android','com.android.systemui'].includes(pkg))
      return {kind:'attention',key:JSON.stringify([focus[0],component])};
  }
  // This native promo uses APPLICATION instead of BASE_APPLICATION. Its exact
  // window grants only a provisional state; the hierarchy must prove Close below.
  const promo=normalizedComponent('com.bumble.app/.ui.promocard.PromoCardActivity');
  const focused=/^Window\{[a-f\d]+ u0 ([^\s}]+)\}$/i.exec(window[1]);
  const owners=[...block.matchAll(/\bmOwnerUid=(\d+)/g)],attrs=block.split('\n').filter(line=>line.startsWith('mAttrs='));
  const requested=[...block.matchAll(/^Requested w=(\d+) h=(\d+)(?:\s|$)/gm)];
  if(visible&&expectedPackage==='com.bumble.app'&&component===promo&&normalizedComponent(focused?.[1])===promo&&
     one(/\bpackage=(\S+)/g,'com.bumble.app')&&one(/\bty=([A-Z_]+)/g,'APPLICATION')&&one(/\bappop=(\S+)/g,'NONE')&&
     owners.length===1&&Number(owners[0][1])>=10000&&Number(owners[0][1])<20000&&attrs.length===1&&requested.length===1&&
     requested[0].slice(1).every(value=>Number(value)>0&&Number(value)<=16384))
    return {kind:'bumble-promo',key:JSON.stringify([focus[0],component,owners[0][1],attrs[0],...requested[0].slice(1)])};
  const systemError=visible&&one(/\bmOwnerUid=(\d+)/g,'1000')&&one(/\bpackage=(\S+)/g,'android')&&
    one(/\bty=([A-Z_]+)/g,'SYSTEM_ALERT')&&/^\s*pfl=.*\bSYSTEM_ERROR\b/m.test(block);
  if(systemError&&Object.values(APPS).includes(expectedPackage)&&component===pixelLauncherHome&&
     /^mCurrentFocus=Window\{[a-f\d]+ u0 Application Not Responding: com\.google\.android\.apps\.nexuslauncher\}$/i.test(focus[0]))
    return {kind:'pixel-launcher',key:JSON.stringify([focus[0],component])};
  if(systemError&&expectedPackage==='co.hinge.app'&&component===normalizedComponent('co.hinge.app/.ui.AppActivity')&&
     /^mCurrentFocus=Window\{[a-f\d]+ u0 Application Error: com\.google\.android\.bluetooth\}$/i.test(focus[0]))
    return {kind:'bluetooth-crash',key:JSON.stringify([focus[0],component])};
  if(systemError&&expectedPackage==='co.hinge.app'&&component===normalizedComponent('co.hinge.app/.ui.AppActivity')&&
     /^mCurrentFocus=Window\{[a-f\d]+ u0 Application Not Responding: co\.hinge\.app\}$/i.test(focus[0]))
    return {kind:'hinge-app',key:JSON.stringify([focus[0],component])};
  if(systemError&&expectedPackage==='com.bumble.app'&&component===normalizedComponent('com.bumble.app/.ui.main.AppMainActivity')&&
     /^mCurrentFocus=Window\{[a-f\d]+ u0 Application Not Responding: com\.bumble\.app\}$/i.test(focus[0]))
    return {kind:'bumble-app',key:JSON.stringify([focus[0],component])};
  if(!systemError||(pkg!==expectedPackage&&!managedLaunchers.has(pkg))||
     !/^mCurrentFocus=Window\{[a-f\d]+ u0 Application Not Responding: com\.android\.systemui\}$/i.test(focus[0]))return null;
  return {kind:'system-ui',key:JSON.stringify([focus[0],component])};
}

// Fixed labels only: never attach command arguments, serials, output or native messages.
const OPERATIONS = [
  [['devices'], 'device-list'], [['-list-avds'], 'avd-list'],
  [['shell','cmd','package','resolve-activity'], 'launcher-resolve'],
  [['shell','am','force-stop'], 'app-stop'], [['shell','am','start'], 'app-launch'],
  [['shell','monkey'], 'app-launch'], [['shell','dumpsys','activity'], 'foreground-read'],
  [['shell','dumpsys','window'], 'foreground-read'],
  [['shell','dumpsys','input'], 'display-read'], [['exec-out','screencap'], 'screenshot'],
  [['shell','uiautomator','dump'], 'hierarchy-dump'], [['shell','cat'], 'hierarchy-read'],
  [['shell','rm'], 'hierarchy-cleanup'], [['shell','pm','list','packages'], 'package-list'],
  [['shell','input','text'], 'text-input'], [['shell','input','keyevent'], 'key-input'],
  [['shell','input','tap'], 'tap'], [['shell','input','swipe'], 'swipe'],
  [['emu','avd','name'], 'emulator-identity'], [['emu','kill'], 'emulator-stop'],
  [['shell','getprop'], 'boot-status'], [['shell','echo'], 'health-check']
];
const NATIVE_CODES = new Set(['ETIMEDOUT','ECONNRESET','ECONNREFUSED','EPIPE','EIO','ENOTCONN','ENOENT','EACCES','EPERM','EINVAL','ENOMEM','EAGAIN','ENOBUFS','ERR_CHILD_PROCESS_STDIO_MAXBUFFER']);
function commandDiagnostics(args, error) {
  const command = args[0] === '-s' ? args.slice(2) : args;
  const operation = OPERATIONS.find(([prefix]) => prefix.every((part, i) => command[i] === part))?.[1] || 'android-command';
  const nativeCode = Number.isSafeInteger(error.code) || NATIVE_CODES.has(error.code) ? error.code : undefined;
  const category = error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output-limit'
    : error.killed || error.code === 'ETIMEDOUT' ? 'timeout'
    : ['ENOENT'].includes(error.code) ? 'tool-unavailable'
    : ['EACCES','EPERM'].includes(error.code) ? 'permission'
    : ['ECONNRESET','ECONNREFUSED','EPIPE','EIO','ENOTCONN'].includes(error.code) ? 'transport'
    : Number.isSafeInteger(error.code) || error.code == null ? 'exit' : 'process';
  const diagnostics = { operation, category };
  if (nativeCode !== undefined) diagnostics.nativeCode = nativeCode;
  if (['SIGTERM','SIGKILL','SIGINT','SIGABRT','SIGSEGV','SIGPIPE'].includes(error.signal)) diagnostics.signal = error.signal;
  return diagnostics;
}
const transientCommandFailure = error => ['ANDROID_COMMAND_TIMEOUT','ANDROID_COMMAND_FAILED'].includes(error.code)
  && ['timeout','transport','exit'].includes(error.diagnostics?.category);
class Android {
  constructor({ sdkRoot, graphicsMode, platform = process.platform, arch = process.arch, home = os.homedir(), execFile = childProcess.execFile, spawn = childProcess.spawn } = {}) {
    this.platform = platform;
    this.graphicsMode = graphicsMode === 'host-opengl' ? 'host-opengl' : 'software';
    this.arch = arch;
    this.execFile = execFile;
    this.spawn = spawn;
    this.serial = null;
    this.inputEpoch = 0;
    this.children = new Map();
    this.launchFailures = new Map();
    this.processIssue = '';
    this.disposed = false;
    const suffix = platform === 'win32' ? '.exe' : '';
    const fallback = platform === 'darwin' ? path.join(home, 'Library', 'Android', 'sdk') : platform === 'win32' ? path.join(home, 'AppData', 'Local', 'Android', 'Sdk') : path.join(home, 'Android', 'Sdk');
    const candidates = sdkRoot ? [sdkRoot] : [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, fallback].filter(Boolean);
    this.sdkRoot = candidates.find(root => fs.existsSync(path.join(root, 'platform-tools', 'adb' + suffix))) || candidates[0] || fallback;
    this.adb = path.join(this.sdkRoot, 'platform-tools', 'adb' + suffix);
    this.emulator = path.join(this.sdkRoot, 'emulator', 'emulator' + suffix);
  }

  _run(file, args, binary = false) {
    if (this.disposed) return Promise.reject(new Error('Android connection has closed. Reopen SpicySwipe.'));
    if (!fs.existsSync(file)) return Promise.reject(new Error('Android SDK tool is missing. Install Android Studio and its SDK platform-tools and emulator.'));
    return new Promise((resolve, reject) => {
      this.execFile(file, args, { shell: false, windowsHide: true, timeout: binary ? 45000 : 15000, maxBuffer: binary ? 25 * 1024 * 1024 : 1024 * 1024, encoding: binary ? null : 'utf8' }, (error, stdout) => {
        if (this.disposed) return reject(new Error('Android connection has closed. Reopen SpicySwipe.'));
        if (error) {
          const diagnostics = commandDiagnostics(args, error);
          const timedOut = diagnostics.category === 'timeout';
          reject(Object.assign(new Error(timedOut ? 'Android command timed out. Check the selected device and try again.' : 'Android command failed. Check the SDK, device connection and USB debugging authorization.'), {
            code: timedOut ? 'ANDROID_COMMAND_TIMEOUT' : 'ANDROID_COMMAND_FAILED', diagnostics
          }));
        } else resolve(binary ? Buffer.from(stdout) : String(stdout));
      });
    });
  }

  async _devices() {
    const output = await this._run(this.adb, ['devices', '-l']);
    return output.split(/\r?\n/).flatMap(line => {
      const match = line.match(/^([A-Za-z0-9][A-Za-z0-9_.:\[\]-]{0,199})\s+(device|offline|unauthorized|recovery|sideload|bootloader|no permissions)(?:\s|$)/);
      return match ? [{ id: match[1], state: match[2] }] : [];
    });
  }

  async _avds() {
    const output = await this._run(this.emulator, ['-list-avds']);
    return output.split(/\r?\n/).map(s => s.trim()).filter(s => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(s));
  }

  async status() {
    const issues = [];
    const available = fs.existsSync(this.adb);
    const hasEmulator = fs.existsSync(this.emulator);
    if (!available) issues.push('Install Android Studio and SDK Platform-Tools, or configure your Android SDK folder.');
    if (!hasEmulator) issues.push('Install Android Emulator through Android Studio’s SDK Manager to use virtual devices.');
    const [devices, avds] = await Promise.all([
      available ? this._devices().catch(error => { issues.push(error.message); return []; }) : [],
      hasEmulator ? this._avds().catch(error => { issues.push(error.message); return []; }) : []
    ]);
    if (hasEmulator && !avds.length) issues.push('Create a Google Play virtual device in Android Studio’s Device Manager.');
    if (this.processIssue) issues.push(this.processIssue);
    return { sdkRoot: this.sdkRoot, available, architecture: this.arch, recommendedAbi: this.arch === 'arm64' ? 'arm64-v8a' : 'x86_64', avds, devices, selectedSerial: this.serial, issues };
  }

  async bootStatus(avd) {
    if (typeof avd !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(avd)) throw new Error('Choose a valid existing AVD.');
    if (this.launchFailures.has(avd)) throw new Error(this.launchFailures.get(avd));
    const devices = await this._devices();
    // Inspect emulator identity directly. Never infer the requested AVD from the first online serial.
    for (const device of devices.filter(d => /^emulator-\d+$/.test(d.id) && d.state === 'device')) {
      const name = await this._run(this.adb, ['-s', device.id, 'emu', 'avd', 'name']).catch(() => '');
      if (name.split(/\r?\n/)[0].trim() !== avd) continue;
      const boot = await this._run(this.adb, ['-s', device.id, 'shell', 'getprop', 'sys.boot_completed']).catch(() => '');
      return { avd, serial: device.id, phase: boot.trim() === '1' ? 'ready' : 'booting' };
    }
    if (this.launchFailures.has(avd)) throw new Error(this.launchFailures.get(avd));
    return { avd, phase: 'waiting' };
  }

  async managedBoot(serial, avd) {
    const devices = await this._devices();
    if (!devices.some(device => device.id === serial && device.state === 'device')) {
      return { phase: 'waiting', detail: 'Waiting for the assigned phone to connect.' };
    }
    const read = (...args) => this._run(this.adb, ['-s', serial, 'shell', ...args]).then(value => value.trim());
    if (await read('getprop', 'sys.boot_completed') !== '1') {
      return { phase: 'booting', detail: 'Android is starting.' };
    }
    const identity = await this._run(this.adb, ['-s', serial, 'emu', 'avd', 'name']);
    const name = identity.split(/\r?\n/)[0].trim();
    if (name !== avd) throw Error('The assigned Android phone has an unexpected identity. Check its device configuration in Advanced settings.');
    const bootId = await read('cat', '/proc/sys/kernel/random/boot_id');
    return { phase: 'ready', bootId };
  }

  async managedFrameworkProbe(binding, valid, {diagnostics=false}={}) {
    const {phones}=require('./managed-phone.cjs'),serial=binding?.serial,epoch=this.inputEpoch;
    if(!Object.values(phones).some(p=>p.serial===serial&&p.avd===binding.avd)||typeof valid!=='function')throw Error('A managed framework binding is required.');
    const check=()=>this._guard(serial,epoch,valid),run=args=>this._guardedOn(serial,epoch,args,valid);
    check();const reply=await run(['emu','avd','name']);
    // An empty reply or a lone console acknowledgement supplies no identity.
    // Defer the probe without accepting any partial or mismatched name.
    const evidence=reply.trim();
    if(!evidence||evidence==='OK')throw Object.assign(Error('Android did not report its AVD name.'),{code:'ANDROID_DEVICE_UNAVAILABLE'});
    if(reply.split(/\r?\n/)[0].trim()!==binding.avd)throw Error('The managed framework AVD changed.');
    const read=async(...args)=>(await run(['shell',...args])).trim();
    const bootId=await read('cat','/proc/sys/kernel/random/boot_id');
    const uptimeMs=Number((await read('cat','/proc/uptime')).split(/\s+/)[0])*1000;
    const deviceTimeMs=Number(await read('date','+%s'))*1000,zone=await read('date','+%z');
    const offset=/^([+-])(\d\d)(\d\d)$/.exec(zone),offsetMinutes=offset&&Number(offset[2])<=14&&Number(offset[3])<60?
      (offset[1]==='-'?-1:1)*(Number(offset[2])*60+Number(offset[3])):null;
    const systemServer=await read('pidof','system_server'),bootComplete=await read('getprop','sys.boot_completed')==='1';
    let responsive=false,frameworkFailure=null;
    try{
      const window=await read('dumpsys','window');
      const flags=[...window.matchAll(/^\s*mSafeMode=(?:true|false) mSystemReady=(true|false) mSystemBooted=(true|false)\s*$/gm)];
      if(flags.length===1){
        responsive=flags[0][1]==='true'&&flags[0][2]==='true'&&/^[1-9]\d*$/.test(systemServer)&&bootComplete;
        if(flags[0][1]==='false'||flags[0][2]==='false')frameworkFailure='not-ready';
      }
    }catch(error){check();if(!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT'].includes(error.code))throw error;}
    let watchdog;
    if(diagnostics&&!responsive){try{watchdog=await boundedWatchdogReports(read,{deviceTimeMs,uptimeMs,offsetMinutes})}catch(error){check();if(!['ANDROID_COMMAND_FAILED','ANDROID_COMMAND_TIMEOUT'].includes(error.code))throw error;}}
    const after=await read('cat','/proc/sys/kernel/random/boot_id'),afterPid=await read('pidof','system_server');check();
    if(after!==bootId)throw Object.assign(Error('Android rebooted during its framework probe.'),{code:'ANDROID_DEVICE_UNAVAILABLE'});
    if(afterPid!==systemServer)throw Object.assign(Error('Android restarted its framework during the probe.'),{code:'ANDROID_DEVICE_UNAVAILABLE'});
    return {bootId,systemServer,uptimeMs,deviceTimeMs,offsetMinutes,bootComplete,responsive,frameworkFailure,...(watchdog!==undefined?{watchdog}:{})};
  }

  async rebootManagedFramework(binding, bootId, valid, reserve) {
    const {phones}=require('./managed-phone.cjs'),serial=binding?.serial,epoch=this.inputEpoch;
    if(!Object.values(phones).some(p=>p.serial===serial&&p.avd===binding.avd)||typeof valid!=='function'||typeof reserve!=='function'||
       !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(bootId||''))throw Error('A current managed reboot reservation is required.');
    const check=()=>this._guard(serial,epoch,valid),run=args=>this._guardedOn(serial,epoch,args,valid);
    check();const name=(await run(['emu','avd','name'])).split(/\r?\n/)[0].trim();
    if(name!==binding.avd||(await run(['shell','cat','/proc/sys/kernel/random/boot_id'])).trim()!==bootId)throw Error('The managed reboot binding changed.');
    check();reserve();check();await run(['reboot']);check();
  }

  _managedStartupOwner(binding, expectedPackage, valid) {
    const {phones}=require('./managed-phone.cjs');
    const platform=Object.keys(phones).find(key=>phones[key].serial===binding?.serial&&phones[key].avd===binding?.avd);
    if(!platform||typeof valid!=='function'||!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(binding?.bootId||'')||
       ![APPS[platform],'com.android.vending'].includes(expectedPackage))
      throw Error('A current managed phone, boot and target app are required.');
    const serial=binding.serial,epoch=this.inputEpoch,scope=JSON.stringify(binding);
    const check=()=>this._guard(serial,epoch,()=>JSON.stringify(binding)===scope&&valid()===true);
    check();
    return {serial,epoch,check,boot:async()=>{
      check();const current=await this.managedBoot(serial,binding.avd);check();
      if(current.phase!=='ready'||current.bootId!==binding.bootId)throw Error('The managed Android boot changed. Wait for the phone to be ready.');
    }};
  }

  async managedStartupState(binding, expectedPackage, valid) {
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const run=args=>this._guardedOn(serial,epoch,['shell',...args],()=>{check();return true});
    const unavailable={ready:false,systemUi:null};
    await owner.boot();
    const before=managedStartupWindow(await run(['dumpsys','window']),expectedPackage);
    if(!before)return unavailable;
    let systemUi=null,hingeAnr=null,bumbleAnr=null,pixelLauncher=null,bluetoothCrash=null;
    if(['system-ui','hinge-app','bumble-app','pixel-launcher','bumble-promo','bluetooth-crash'].includes(before.kind)){
      const dimensions=await this._dimensions(serial);check();
      const dumpPath='/data/local/tmp/spicyswipe-'+randomUUID()+'.xml';
      try{
        const status=await run(['uiautomator','dump',dumpPath]);
        if(/error|exception|could not|failed/i.test(status))return unavailable;
        const xml=await run(['cat',dumpPath]);
        if(!xml.trim().startsWith('<')||Buffer.byteLength(xml)>1024*1024)return unavailable;
        let b;
        if(before.kind==='bumble-promo'){
          const screen=require('./mobile-screen.cjs').readScreen(xml,{platform:'bumble',foreground:expectedPackage});
          const controls=Object.entries(screen.controls||{}).filter(([,value])=>value);
          if(screen.kind!=='promoOffer'||controls.length!==1||controls[0][0]!=='dismiss'||controls[0][1].label!=='Close'||
             screen.identity!==null||screen.name!==''||screen.profileDiscriminator!==null||screen.photos?.length||screen.prompts?.length||
             screen.composerText||screen.bumbleWheelPoint||screen.bumbleWheelKey||screen.bumblePhotoViewerKey)return unavailable;
          b=controls[0][1].bounds;
        }else{
          const parser=require('./managed-phone.cjs');
          if(before.kind==='hinge-app')hingeAnr=parser.knownHingeAnrWait(xml);
          else if(before.kind==='bumble-app')bumbleAnr=parser.knownBumbleAnrWait(xml);
          else if(before.kind==='pixel-launcher')pixelLauncher=parser.knownPixelLauncherWait(xml);
          else if(before.kind==='bluetooth-crash')bluetoothCrash=parser.knownBluetoothCrashClose(xml);
          else systemUi=parser.knownSystemUiWait(xml);
          b=bluetoothCrash?.close||(hingeAnr||bumbleAnr||systemUi||pixelLauncher)?.wait;
        }
        if(!b||!['x','y','width','height'].every(k=>Number.isInteger(b[k]))||b.x<0||b.y<0||b.width<=0||b.height<=0||
           b.x+b.width>dimensions.width||b.y+b.height>dimensions.height)return unavailable;
      }finally{
        try{check();await run(['rm','-f',dumpPath])}catch{}check();
      }
    }
    await owner.boot();check();
    const after=managedStartupWindow(await run(['dumpsys','window']),expectedPackage);
    if(!after||after.kind!==before.kind||after.key!==before.key)return unavailable;
    return {ready:['ready','bumble-promo'].includes(before.kind),systemUi,...(hingeAnr?{hingeAnr}:{}),...(bumbleAnr?{bumbleAnr}:{}),...(pixelLauncher?{pixelLauncher}:{}),
      ...(bluetoothCrash?{bluetoothCrash}:{}),
      ...(before.kind==='pixel-launcher-home'?{launcherHome:{key:createHash('sha256').update(before.key).digest('hex')}}:{}),
      ...(before.kind==='attention'?{attention:true}:{})};
  }

  async waitForManagedSystemUi(binding, expectedPackage, expectedKey, valid, reserve) {
    if(typeof reserve!=='function'||!/^[a-f\d]{64}$/.test(expectedKey||''))throw Error('A current System UI marker and durable reservation are required.');
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const observed=await this.managedStartupState(binding,expectedPackage,()=>{check();return true});check();
    if(observed.ready||observed.systemUi?.key!==expectedKey)return false;
    const {x,y,width,height}=observed.systemUi.wait;
    // No await between this durable, synchronous reservation and the guarded
    // native input. An uncertain acknowledgement must be observed, never replayed.
    if(reserve()!==true)return false;
    check();
    await this._guardedOn(serial,epoch,['shell','input','tap',String(Math.round(x+width/2)),String(Math.round(y+height/2))],()=>{check();return true});
    return true;
  }

  async waitForManagedHingeAnr(binding, expectedPackage, expectedKey, valid, reserve) {
    if(expectedPackage!=='co.hinge.app'||typeof reserve!=='function'||!/^[a-f\d]{64}$/.test(expectedKey||''))
      throw Error('A current Hinge app marker and durable reservation are required.');
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const observed=await this.managedStartupState(binding,expectedPackage,()=>{check();return true});check();
    if(observed.ready||observed.hingeAnr?.key!==expectedKey)return false;
    const {x,y,width,height}=observed.hingeAnr.wait;
    // The final window read follows boot verification. No asynchronous work may
    // intervene between the synchronous receipt and this one guarded Wait tap.
    if(reserve()!==true)return false;
    check();
    await this._guardedOn(serial,epoch,['shell','input','tap',String(Math.round(x+width/2)),String(Math.round(y+height/2))],()=>{check();return true});
    return true;
  }

  async waitForManagedBumbleAnr(binding, expectedPackage, expectedKey, valid, reserve) {
    if(expectedPackage!=='com.bumble.app'||typeof reserve!=='function'||!/^[a-f\d]{64}$/.test(expectedKey||''))
      throw Error('A current Bumble app marker and durable reservation are required.');
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const observed=await this.managedStartupState(binding,expectedPackage,()=>{check();return true});check();
    if(observed.ready||observed.bumbleAnr?.key!==expectedKey)return false;
    const {x,y,width,height}=observed.bumbleAnr.wait;
    // Reserve synchronously after the final boot/window observation. A lost
    // acknowledgment can be observed, but this per-boot Wait cannot be replayed.
    if(reserve()!==true)return false;
    check();
    await this._guardedOn(serial,epoch,['shell','input','tap',String(Math.round(x+width/2)),String(Math.round(y+height/2))],()=>{check();return true});
    return true;
  }

  async closeManagedBluetoothCrash(binding, expectedPackage, expectedKey, valid, reserve) {
    if(expectedPackage!=='co.hinge.app'||typeof reserve!=='function'||!/^[a-f\d]{64}$/.test(expectedKey||''))
      throw Error('A current Bluetooth crash marker and durable reservation are required.');
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const observed=await this.managedStartupState(binding,expectedPackage,()=>{check();return true});check();
    if(observed.ready||observed.bluetoothCrash?.key!==expectedKey)return false;
    const {x,y,width,height}=observed.bluetoothCrash.close;
    // Only the observed system-component Close is allowed. The per-boot receipt
    // is durable before input; an uncertain acknowledgment never permits replay.
    if(reserve()!==true)return false;
    check();
    await this._guardedOn(serial,epoch,['shell','input','tap',String(Math.round(x+width/2)),String(Math.round(y+height/2))],()=>{check();return true});
    return true;
  }

  async waitForManagedPixelLauncher(binding, expectedPackage, expectedKey, valid, reserve) {
    if(!Object.values(APPS).includes(expectedPackage)||typeof reserve!=='function'||!/^[a-f\d]{64}$/.test(expectedKey||''))
      throw Error('A current Pixel Launcher marker and durable reservation are required.');
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const observed=await this.managedStartupState(binding,expectedPackage,()=>{check();return true});check();
    if(observed.ready||observed.pixelLauncher?.key!==expectedKey)return false;
    const {x,y,width,height}=observed.pixelLauncher.wait;
    if(reserve()!==true)return false;
    check();
    await this._guardedOn(serial,epoch,['shell','input','tap',String(Math.round(x+width/2)),String(Math.round(y+height/2))],()=>{check();return true});
    return true;
  }

  async reopenAfterManagedLauncher(binding, expectedPackage, expectedKey, valid, reserve) {
    if(!Object.values(APPS).includes(expectedPackage)||typeof reserve!=='function'||!/^[a-f\d]{64}$/.test(expectedKey||''))
      throw Error('A current managed Home marker and durable reservation are required.');
    const owner=this._managedStartupOwner(binding,expectedPackage,valid),{serial,epoch,check}=owner;
    const run=args=>this._guardedOn(serial,epoch,['shell',...args],()=>{check();return true});
    await owner.boot();
    const resolve=['cmd','package','resolve-activity','--brief','--user','0','-a','android.intent.action.MAIN','-c'];
    const home=resolvedComponent(await run([...resolve,'android.intent.category.HOME']),'com.google.android.apps.nexuslauncher');
    if(normalizedComponent(home)!==pixelLauncherHome)return false;
    const target=resolvedComponent(await run([...resolve,'android.intent.category.LAUNCHER',expectedPackage]),expectedPackage);
    if(!target)return false;
    // Resolve first, then prove the same boot and the visible canonical Home
    // window again. Only the receipt and guarded launch follow the final read.
    const observed=await this.managedStartupState(binding,expectedPackage,()=>{check();return true});check();
    if(observed.ready||observed.launcherHome?.key!==expectedKey)return false;
    if(reserve()!==true)return false;
    check();
    const output=await run(['am','start','--user','0','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n',target]);
    if(/error|exception/i.test(output))throw Error('Android could not reopen the managed app from Home.');
    return true;
  }

  async isAppInstalled(platform) {
    return this._installed(await this._selected(), this._app(platform));
  }

  async start(avd, {valid=()=>true} = {}) {
    const check=()=>{if(this.disposed||!valid())throw Error('Emulator start canceled.');};check();
    if (typeof avd !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(avd)) throw new Error('Choose a valid existing AVD.');
    if (!(await this._avds()).includes(avd)) throw new Error('That AVD does not exist. Create it in Android Studio first.');
    check();
    this.launchFailures.delete(avd);
    this.processIssue = '';
    const existing = await this.bootStatus(avd);check();
    if (existing.serial) return { ...existing, starting: existing.phase !== 'ready', alreadyRunning: true };
    if (this.disposed) throw new Error('Android connection has closed. Reopen SpicySwipe.');
    if (this.children.has(avd)) return { avd, starting: true, alreadyRunning: true };
    this.processIssue = '';
    // Default to software; native OpenGL is an explicit per-device workaround for software-renderer crashes.
    const renderer=this.graphicsMode==='host-opengl'?['-gpu','host','-feature','-Vulkan']:['-gpu','swiftshader'];
    const graphics=this.platform==='win32'?[...renderer,'-no-snapshot-load']:[];
    const child = this.spawn(this.emulator, ['-avd', avd, '-no-window', '-no-boot-anim', ...graphics], { shell: false, windowsHide: true, stdio: 'ignore' });
    this.children.set(avd, child);
    child.on('exit', code => {
      if (this.children.get(avd) === child) this.children.delete(avd);
      if (!this.disposed) {
        this.processIssue = 'The emulator exited. Check its system image and hardware acceleration in Android Studio.';
        this.launchFailures.set(avd, this.processIssue);
      }
    });
    child.on('error', () => {
      if (this.children.get(avd) === child) this.children.delete(avd);
      this.processIssue = 'The emulator could not start. Check Android Studio’s Device Manager.';
      this.launchFailures.set(avd, this.processIssue);
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', () => reject(new Error('The emulator could not start. Check Android Studio’s Device Manager.')));
    });
    return { avd, starting: true };
  }

  cancelInput() { this.inputEpoch++; }

  async select(serial) {
    this.cancelInput();const selectionEpoch=this.inputEpoch;
    if (typeof serial !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:\[\]-]{0,199}$/.test(serial)) throw new Error('Invalid Android device serial.');
    const devices = await this._devices();
    if(this.disposed||selectionEpoch!==this.inputEpoch)throw new Error('Device selection changed or was canceled.');
    if (!devices.some(device => device.id === serial && device.state === 'device')) throw new Error('Selected device is not online. Wait for boot or approve USB debugging.');
    this.serial = serial;
    return { serial };
  }

  async _selected() {
    const serial = this.serial;
    if (!serial) throw new Error('Select an Android device first.');
    const devices = await this._devices();
    if (this.serial !== serial) throw new Error('Device selection changed. Try again.');
    if (!devices.some(device => device.id === serial && device.state === 'device')) throw Object.assign(new Error('Selected Android device disconnected or is unavailable. Reconnect it and select it again.'),{code:'ANDROID_DEVICE_UNAVAILABLE'});
    return serial;
  }

  async _on(serial, args, binary = false) {
    if (serial !== this.serial) throw new Error('Device selection changed. Try again.');
    const result = await this._run(this.adb, ['-s', serial, ...args], binary);
    if (serial !== this.serial) throw new Error('Device selection changed. Try again.');
    return result;
  }

  async _inputOn(serial, args, epoch) {
    if (epoch !== this.inputEpoch) throw new Error('Android input context changed. Pending input was canceled.');
    const result = await this._on(serial, args);
    if (epoch !== this.inputEpoch) throw new Error('Android input context changed. Pending input was canceled.');
    return result;
  }

  async _capture(serial) {
    const bytes = await this._on(serial, ['exec-out', 'screencap', '-p'], true);
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG)) throw new Error('Android did not return a PNG screenshot. Wait for boot and try again.');
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (width < 1 || height < 1 || width > 16384 || height > 16384) throw new Error('Invalid Android screenshot size.');
    return { bytes, width, height };
  }

  async _dimensions(serial) {
    // InputReader's logical frame follows rotation; wm size only reports the natural size.
    // Read it fresh for every action, avoiding an expensive PNG capture before each tap.
    const output = await this._on(serial, ['shell', 'dumpsys', 'input']).catch(() => '');
    const dimensions = new Map();
    for (const line of output.split(/\r?\n/)) {
      if (!/\bViewport\b/.test(line) || !/\bdisplayId=0(?:,|\s|$)/.test(line) || !/\bisActive=\[1\]/.test(line)) continue;
      const match = line.match(/\blogicalFrame=\[0,\s*0,\s*(\d+),\s*(\d+)\]/);
      if (!match) continue;
      const width = Number(match[1]), height = Number(match[2]);
      if (width > 0 && height > 0 && width <= 16384 && height <= 16384) dimensions.set(width + 'x' + height, { width, height });
    }
    if (dimensions.size === 1) return dimensions.values().next().value;
    // Older devices/OEM formats may omit this metadata. Keep the verified screenshot fallback.
    const { width, height } = await this._capture(serial);
    return { width, height };
  }

  async _installed(serial, app) {
    return (await this._on(serial, ['shell', 'pm', 'list', 'packages', app])).split(/\r?\n/).some(line => line.trim() === 'package:' + app);
  }

  async recover({avd,platform,valid,wait,supervised=false}) {
    const serial=this.serial,epoch=this.inputEpoch;
    const check=()=>{if(this.disposed||this.inputEpoch!==epoch||!valid())throw Error('Device recovery canceled.');};
    check();
    if(!/^emulator-\d+$/.test(serial||'')||typeof avd!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(avd))throw Error('Automatic recovery requires a verified emulator AVD.');
    this._app(platform);
    const devices=await this._devices();check();
    if(devices.some(d=>d.id===serial)){
      const name=(await this._run(this.adb,['-s',serial,'emu','avd','name'])).split(/\r?\n/)[0].trim();check();
      if(name!==avd)throw Error('Emulator identity changed. Automatic recovery refused.');
      let healthy=false;
      try{healthy=(await this._run(this.adb,['-s',serial,'shell','echo','spicyswipe-health'])).trim()==='spicyswipe-health'}catch{}
      check();if(healthy)return {restarted:false,serial};
      await this._run(this.adb,['-s',serial,'emu','kill']);check();
      // A console shutdown must be confirmed. Never kill arbitrary host processes or ADB.
      let gone=false;
      for(let i=0;i<10;i++){await wait(1000);check();const current=await this._devices();check();if(!current.some(d=>d.id===serial)){gone=true;break}}
      if(!gone)throw Error('Emulator did not shut down. Restart it manually before resuming.');
    }
    // ADB can disappear before the app-owned emulator process exits. Do not
    // mistake that dying child for an already-running replacement.
    for(let i=0;this.children.has(avd)&&i<10;i++){await wait(1000);check();}
    if(this.children.has(avd))throw Error('Emulator process is still shutting down. Resume after it exits.');
    check();
    if(!supervised)await this.start(avd,{valid:()=>{check();return true}});
    check();
    for(let i=0;i<30;i++){
      await wait(2000);check();const boot=await this.bootStatus(avd);check();
      if(boot.phase!=='ready'||(supervised&&boot.serial!==serial))continue;
      this.serial=boot.serial;
      await this.openApp(platform);check();await wait(1500);check();return {restarted:true,serial:boot.serial}
    }
    throw Error('Emulator recovery timed out. Resume after the device is ready.');
  }

  async deviceIdentity() {
    const serial=await this._selected();
    if(!/^emulator-\d+$/.test(serial))return {serial};
    const avd=(await this._on(serial,['emu','avd','name'])).split(/\r?\n/)[0].trim();
    if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(avd))throw Error('Emulator identity could not be verified.');
    return {serial,avd};
  }

  async inspect() {
    const serial = await this._selected();
    const [dimensions, hinge, bumble] = await Promise.all([this._dimensions(serial), this._installed(serial, APPS.hinge), this._installed(serial, APPS.bumble)]);
    return { serial, apps: { hinge, bumble }, ...dimensions };
  }

  _app(platform) {
    if (typeof platform !== 'string' || !Object.hasOwn(APPS, platform)) throw new Error('Choose Hinge or Bumble as the Android platform.');
    return APPS[platform];
  }

  async openApp(platform) {
    const inputEpoch = this.inputEpoch;
    const app = this._app(platform), serial = await this._selected();
    if (!await this._installed(serial, app)) throw new Error('Install this app from Google Play on the selected device first.');
    const output = await this._inputOn(serial, ['shell', 'monkey', '-p', app, '-c', 'android.intent.category.LAUNCHER', '1'], inputEpoch);
    if (/no activities|aborted|error|exception/i.test(output)) throw new Error('Could not launch this app. Open it manually on the device and check its setup.');
    return { opened: platform };
  }

  async reopenFromHome(platform,{foreground,valid,reserve}) {
    if(platform!=='hinge'||!managedLaunchers.has(foreground))return false;
    const epoch=this.inputEpoch,serial=await this._selected(),app=this._app(platform);
    const run=args=>this._guardedOn(serial,epoch,['shell',...args],valid);
    const resolve=['cmd','package','resolve-activity','--brief','--user','0','-a','android.intent.action.MAIN','-c'];
    const home=resolvedComponent(await run([...resolve,'android.intent.category.HOME']),foreground);
    if(!home)return false;
    const target=resolvedComponent(await run([...resolve,'android.intent.category.LAUNCHER',app]),app);
    if(!target)return false;
    const windows=await run(['dumpsys','window']);
    if(!focusedHomeWindow(windows,normalizedComponent(home)))return false;
    this._guard(serial,epoch,valid);
    reserve(); // The controller checkpoints the cooldown before this single, non-destructive launch.
    const result=await run(['am','start','--user','0','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-n',target]);
    if(/error|exception/i.test(result))throw new Error('Android could not reopen Hinge from Home.');
    return true;
  }

  async refreshFeed(platform,valid,wait,beforeStop) {
    const epoch=this.inputEpoch,serial=await this._selected(),app=this._app(platform);
    const check=()=>this._guard(serial,epoch,valid);check();
    const resolved=await this._guardedOn(serial,epoch,['shell','cmd','package','resolve-activity','--brief','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER',app],valid);
    const components=resolved.split(/\r?\n/).map(s=>s.trim()).filter(s=>s.startsWith(app+'/')&&/^[A-Za-z][A-Za-z0-9_.]*\/[A-Za-z0-9_.$]+$/.test(s));
    if(components.length!==1)throw Error('The selected app launcher activity could not be verified.');
    if(beforeStop){check();await beforeStop();}
    await this._guardedOn(serial,epoch,['shell','am','force-stop',app],valid);
    let launchError;
    try {
      const output=await this._guardedOn(serial,epoch,['shell','am','start','-n',components[0]],valid);
      if(/error|exception/i.test(output))throw Error('The feed refresh could not reopen the app. Open it manually before resuming.');
    } catch(error) {
      check();
      if(!transientCommandFailure(error))throw error;
      // The device may have launched even though ADB lost its acknowledgement.
      // Resolve that uncertainty with reads, never by repeating the write.
      launchError=error;
    }
    const deadline=Date.now()+30000;
    let readFailures=0,lastReadError;
    for(let i=0;i<30;i++){
      await wait(1000);check();
      if(Date.now()>=deadline)break;
      try {
        const foreground=await this._foreground(serial,epoch);check();
        readFailures=0;lastReadError=undefined;
        if(foreground===app)return {refreshed:platform};
      } catch(error) {
        check();
        if(error.code==='ANDROID_FOREGROUND_UNAVAILABLE'){readFailures=0;continue;}
        if(!transientCommandFailure(error))throw error;
        lastReadError=error;
        if(++readFailures>=3)throw error;
      }
    }
    // Preserve the actionable failure instead of replacing it with a generic timeout.
    if(lastReadError)throw lastReadError;
    if(launchError)throw launchError;
    throw Error('The refreshed app did not become ready. Open it on the device and resume.');
  }

  async openStore(platform) {
    const inputEpoch = this.inputEpoch;
    const app = this._app(platform), serial = await this._selected();
    const output = await this._inputOn(serial, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', quote('market://details?id=' + app)], inputEpoch);
    if (/error|exception/i.test(output)) throw new Error('Could not open Google Play. Use a Google Play system image and complete its setup.');
    return { opened: 'store', platform };
  }

  async openSettings() {
    const epoch = this.inputEpoch, serial = await this._selected();
    const result = await this._inputOn(serial, ['shell','am','start','-a','android.settings.SETTINGS'], epoch);
    if (/error|exception/i.test(result)) throw Error('Android could not open settings on this phone.');
    return {opened:'settings'};
  }

  async screenshot() {
    const serial = await this._selected();
    const { bytes } = await this._capture(serial);
    return 'data:image/png;base64,' + bytes.toString('base64');
  }

  _guard(serial, epoch, valid) {
    if (this.disposed || this.serial !== serial || this.inputEpoch !== epoch || (valid && valid() !== true)) throw new Error('Android context changed. Pending operation was canceled.');
  }

  async _guardedOn(serial, epoch, args, valid) {
    this._guard(serial, epoch, valid);
    const output = await this._on(serial, args);
    this._guard(serial, epoch, valid);
    return output;
  }

  async _foreground(serial, epoch) {
    const output = await this._guardedOn(serial, epoch, ['shell', 'dumpsys', 'activity', 'activities']);
    const packages = new Set();
    for (const line of output.split(/\r?\n/)) {
      if (!/\b(?:mResumedActivity|topResumedActivity)\s*[:=]/.test(line)) continue;
      const match = line.match(/\bu\d+\s+([A-Za-z][A-Za-z0-9_.]+)\/[A-Za-z0-9_.$]+/);
      if (match) packages.add(match[1]);
    }
    if (packages.size !== 1) throw Object.assign(new Error('Android foreground app could not be verified. Open the selected app and try again.'),{code:'ANDROID_FOREGROUND_UNAVAILABLE'});
    return [...packages][0];
  }

  async hierarchy() {
    const epoch = this.inputEpoch, serial = await this._selected();
    this._guard(serial, epoch);
    const foreground = await this._foreground(serial, epoch);
    const dumpPath = '/data/local/tmp/spicyswipe-' + randomUUID() + '.xml';
    // A fresh random path prevents failed dumps from reusing earlier profiles.
    // Remove only this internally generated file; cleanup is read-only-device bookkeeping.
    try {
      const status = await this._guardedOn(serial, epoch, ['shell', 'uiautomator', 'dump', dumpPath]);
      if (/error|exception|could not|failed/i.test(status)) throw new Error('Android screen hierarchy is unavailable. Close overlays and try again.');
      const xml = await this._guardedOn(serial, epoch, ['shell', 'cat', dumpPath]);
      if (!xml.trim().startsWith('<') || Buffer.byteLength(xml) > 1024 * 1024) throw new Error('Android returned an invalid or oversized screen hierarchy.');
      const after = await this._foreground(serial, epoch);
      if (foreground !== after) throw new Error('Android foreground app changed while reading the screen.');
      return { xml, foreground };
    } finally {
      // Never run a late cleanup command after device/session invalidation.
      if (!this.disposed && this.serial === serial && this.inputEpoch === epoch) await this._guardedOn(serial, epoch, ['shell', 'rm', '-f', dumpPath]).catch(() => {});
      this._guard(serial, epoch);
    }
  }

  async tapControl(bounds, valid, onIssued) {
    const epoch = this.inputEpoch;
    if (!bounds || typeof bounds !== 'object' || !['x', 'y', 'width', 'height'].every(k => Number.isInteger(bounds[k])) || bounds.x < 0 || bounds.y < 0 || bounds.width <= 0 || bounds.height <= 0) throw new Error('Control bounds must be positive whole screen coordinates.');
    if (typeof valid !== 'function') throw new Error('A current control validity check is required.');
    const serial = await this._selected(); this._guard(serial, epoch, valid);
    const { width, height } = await this._dimensions(serial); this._guard(serial, epoch, valid);
    if (bounds.x + bounds.width > width || bounds.y + bounds.height > height) throw new Error('Control bounds are outside the current display.');
    const x = Math.floor(bounds.x + bounds.width / 2), y = Math.floor(bounds.y + bounds.height / 2);
    this._guard(serial,epoch,valid);
    const pending=this._on(serial,['shell','input','tap',String(x),String(y)]);
    try{onIssued?.()}catch(error){await pending.catch(()=>{});throw error}
    await pending;this._guard(serial,epoch,valid);
    return { ok: true };
  }

  async swipeProfile(direction, bounds, valid, onIssued) {
    const epoch=this.inputEpoch;
    if(!['left','right'].includes(direction))throw new Error('Profile swipe direction must be left or right.');
    if(!bounds||!['x','y','width','height'].every(k=>Number.isInteger(bounds[k]))||bounds.x<0||bounds.y<0||bounds.width<200||bounds.height<200)throw new Error('Invalid profile swipe bounds.');
    if(typeof valid!=='function')throw new Error('A current profile validity check is required.');
    const serial=await this._selected();this._guard(serial,epoch,valid);
    const {width,height}=await this._dimensions(serial);this._guard(serial,epoch,valid);
    if(bounds.x+bounds.width>width||bounds.y+bounds.height>height)throw new Error('Profile bounds are outside the current display.');
    const left=Math.round(bounds.x+bounds.width*.15),right=Math.round(bounds.x+bounds.width*.85),y=Math.round(bounds.y+bounds.height*.5);
    const points=direction==='right'?[left,y,right,y]:[right,y,left,y];
    this._guard(serial,epoch,valid);
    const pending=this._on(serial,['shell','input','swipe',...points.map(String),'450']);
    try{onIssued?.()}catch(error){await pending.catch(()=>{});throw error}
    await pending;this._guard(serial,epoch,valid);return {ok:true};
  }

  async wheelDiscover(point, valid, direction = 'forward') {
    const epoch = this.inputEpoch;
    if (!['forward', 'backward'].includes(direction)) throw new Error('Invalid Discover wheel direction.');
    if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.y)) throw new Error('Invalid Discover wheel point.');
    if (typeof valid !== 'function') throw new Error('A current Discover validity check is required.');
    const serial = await this._selected(); this._guard(serial, epoch, valid);
    const { width, height } = await this._dimensions(serial); this._guard(serial, epoch, valid);
    if (point.x < 0 || point.x >= width || point.y < height * .1 || point.y >= height * .9) throw new Error('Discover wheel point is outside the safe display area.');
    if (await this._foreground(serial, epoch) !== 'co.hinge.app') throw Object.assign(new Error('Hinge is no longer in the foreground.'), { code: 'ANDROID_FOREGROUND_UNAVAILABLE' });
    await this._guardedOn(serial, epoch, ['shell', 'input', 'mouse', 'scroll', String(point.x), String(point.y), '--axis', direction === 'backward' ? 'VSCROLL,1' : 'VSCROLL,-1'], valid);
  }

  async wheelBumbleProfile(point, valid, direction, amount) {
    const epoch=this.inputEpoch;
    if(!point||!Number.isInteger(point.x)||!Number.isInteger(point.y))throw Error('Invalid Bumble wheel point.');
    if(typeof valid!=='function')throw Error('A current Bumble profile validity check is required.');
    if(!['up','down'].includes(direction)||!Number.isInteger(amount)||amount<1||amount>4)throw Error('Invalid Bumble wheel direction or amount.');
    const serial=await this._selected();this._guard(serial,epoch,valid);
    const {width,height}=await this._dimensions(serial);this._guard(serial,epoch,valid);
    if(point.x<0||point.x>=width||point.y<height*.1||point.y>=height*.9)throw Error('Bumble wheel point is outside the safe display area.');
    const windows=await this._guardedOn(serial,epoch,['shell','dumpsys','window'],valid);
    if(!focusedHomeWindow(windows,normalizedComponent('com.bumble.app/.ui.main.AppMainActivity'))||
       managedStartupWindow(windows,'com.bumble.app')?.kind!=='ready')
      throw Object.assign(Error('The visible Bumble People activity no longer owns this input.'),{code:'ANDROID_FOREGROUND_UNAVAILABLE'});
    // ACTION_SCROLL has no touch DOWN/UP, even if Android stalls while dispatching.
    await this._guardedOn(serial,epoch,['shell','input','mouse','scroll',String(point.x),String(point.y),'--axis','VSCROLL,'+(direction==='up'?-amount:amount)],valid);
    return {ok:true};
  }

  async backBumblePhotoViewer(valid, reserve) {
    if(typeof valid!=='function'||typeof reserve!=='function')throw Error('A current viewer check and durable reservation are required.');
    const epoch=this.inputEpoch,serial=await this._selected();this._guard(serial,epoch,valid);
    const viewer=normalizedComponent('com.bumble.app/.ui.profile2.fullscreen.PhotoBrowserActivity');
    const activity=await this._guardedOn(serial,epoch,['shell','dumpsys','activity','activities'],valid);
    const resumed=activity.split(/\r?\n/).filter(line=>/\b(?:mResumedActivity|topResumedActivity)\s*[:=]/.test(line));
    if(!resumed.length||resumed.some(line=>normalizedComponent(line.match(/\bu0\s+([^\s}]+)/)?.[1])!==viewer))return false;
    const windows=await this._guardedOn(serial,epoch,['shell','dumpsys','window'],valid);
    if(!focusedHomeWindow(windows,viewer))return false;
    this._guard(serial,epoch,valid);reserve();this._guard(serial,epoch,valid);
    await this._guardedOn(serial,epoch,['shell','input','keyevent','4'],valid);
    return true;
  }

  async scrollProfile({ fraction = .4, duration = 400, direction = 'up', surface } = {}, valid) {
    const epoch = this.inputEpoch;
    if (!Number.isFinite(fraction) || fraction < .2 || fraction > .65 || !Number.isInteger(duration) || duration < 250 || duration > 900 || !['up', 'down'].includes(direction)) throw new Error('Profile scroll requires fraction 0.2–0.65, duration 250–900 ms, and direction up or down.');
    if (valid !== undefined && typeof valid !== 'function') throw new Error('Invalid profile scroll validity check.');
    if (surface !== undefined && typeof valid !== 'function') throw new Error('A current profile validity check is required for a scroll surface.');
    const serial = await this._selected(); this._guard(serial, epoch, valid);
    const { width, height } = await this._dimensions(serial); this._guard(serial, epoch, valid);
    // Keep every point inside the central content area, away from filters and bottom navigation.
    let x = Math.floor(width * .5), center = height * .525, distance = Math.round(height * .65 * fraction);
    if (surface !== undefined) {
      if (!surface || !['x','y','width','height'].every(k => Number.isInteger(surface[k])) ||
          surface.width < 96 || surface.height < 120 || surface.x < 0 || surface.y < 0 ||
          surface.x + surface.width > width || surface.y + surface.height > height) throw new Error('Invalid profile scroll surface bounds.');
      x = Math.floor(surface.x + surface.width / 2);
      const top = Math.max(surface.y, height * .1), bottom = Math.min(surface.y + surface.height, height * .9);
      if (bottom - top < 120) throw new Error('Profile scroll surface is outside the safe display area.');
      center = (top + bottom) / 2;
      distance = Math.min(distance, (bottom - top) * .72);
    }
    const low = Math.round(center - distance / 2), high = Math.round(center + distance / 2);
    const points = direction === 'up' ? [x, high, x, low] : [x, low, x, high];
    await this._guardedOn(serial, epoch, ['shell', 'input', 'swipe', ...points.map(String), String(duration)], valid);
    return { ok: true };
  }
  async tap(x, y) {
    const inputEpoch = this.inputEpoch;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) throw new Error('Tap coordinates must be positive whole numbers within the screen bounds.');
    const serial = await this._selected();
    const { width, height } = await this._dimensions(serial);
    if (x >= width || y >= height) throw new Error('Tap coordinates are outside the screen bounds.');
    await this._inputOn(serial, ['shell', 'input', 'tap', String(x), String(y)], inputEpoch);
    return { ok: true };
  }

  async swipe(direction) {
    const inputEpoch = this.inputEpoch;
    if (!['up', 'down', 'left', 'right'].includes(direction)) throw new Error('Choose up, down, left or right as the swipe direction.');
    const serial = await this._selected();
    const { width, height } = await this._dimensions(serial);
    const x = Math.round(width / 2), y = Math.round(height / 2);
    const lowX = Math.round(width * 0.28), highX = Math.round(width * 0.72);
    const lowY = Math.round(height * 0.28), highY = Math.round(height * 0.72);
    const points = { up: [x, highY, x, lowY], down: [x, lowY, x, highY], left: [highX, y, lowX, y], right: [lowX, y, highX, y] }[direction];
    await this._inputOn(serial, ['shell', 'input', 'swipe', ...points.map(String), '400'], inputEpoch);
    return { ok: true };
  }

  async back() {
    const inputEpoch = this.inputEpoch;
    const serial = await this._selected();
    await this._inputOn(serial, ['shell', 'input', 'keyevent', '4'], inputEpoch);
    return { ok: true };
  }

  async type(text) {
    const inputEpoch = this.inputEpoch;
    if (typeof text !== 'string' || !text.length || text.length > 2000 || !/^[\x20-\x7e]+$/.test(text)) throw new Error('Android text entry supports 1–2000 printable ASCII characters on one line. Unicode and emoji need the device keyboard.');
    const serial = await this._selected();
    // adb shell joins arguments before Android parses them: host execFile alone is not sufficient quoting.
    // Separate literal percent signs so Android cannot interpret a user-supplied %s as a space.
    for (const part of text.split(/(%)/).filter(Boolean)) {
      await this._inputOn(serial, ['shell', 'input', 'text', quote(part.replace(/ /g, '%s'))], inputEpoch);
    }
    return { ok: true };
  }

  async key(key) {
    const inputEpoch = this.inputEpoch;
    if (typeof key !== 'string' || !Object.hasOwn(KEYS, key)) throw new Error('Unsupported Android keyboard key.');
    const serial = await this._selected();
    await this._inputOn(serial, ['shell', 'input', 'keyevent', String(KEYS[key])], inputEpoch);
    return { ok: true };
  }

  dispose() {
    this.cancelInput();
    this.disposed = true;
    for (const child of this.children.values()) {
      if (!child.killed && child.exitCode === null) child.kill();
    }
    this.children.clear();
    this.serial = null;
  }
}

module.exports = Android;
module.exports.transientCommandFailure = transientCommandFailure;
