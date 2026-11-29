const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const Android = require('../desktop/android.cjs');

const launcherPackage = 'com.google.android.apps.nexuslauncher';
const launcher = launcherPackage+'/com.google.android.apps.nexuslauncher.NexusLauncherActivity';
function homeWindows(component = launcher, windowType = 'BASE_APPLICATION') {
  return [
    '  mCurrentFocus=Window{abc123 u0 '+component+'}',
    '  mFocusedApp=ActivityRecord{ef456 u0 '+launcher+' t16}',
    '  Window #9 Window{abc123 u0 '+component+'}:',
    '    mAttrs={(0,0)(fillxfill) ty='+windowType+' fmt=TRANSLUCENT}'
  ].join('\n');
}
for (const scenario of ['home','other activity','dialog','in-package dialog','permission dialog','unresolved','wrong app','canceled','storage failure','ambiguous write']) {
  test('HOME recovery checks the focused launcher and guards the app start: '+scenario, async t => {
    const f=fixture(t);await f.android.select('emulator-5554');
    let reserved=0,valid=true;
    f.setHandler(args=>{
      if(args.includes('android.intent.category.HOME'))return scenario==='unresolved'?'No activity found':launcherPackage+'/.NexusLauncherActivity';
      if(args.includes('resolve-activity'))return scenario==='wrong app'?'different.app/.Main':'co.hinge.app/.MainActivity';
      if(args.includes('window')){
        if(args.at(-1)!=='window')return 'WINDOW MANAGER WINDOWS\n';
        if(scenario==='canceled')valid=false;
        if(scenario==='other activity')return homeWindows(launcherPackage+'/.SettingsActivity');
        if(scenario==='permission dialog')return homeWindows('com.android.permissioncontroller/.permission.ui.GrantPermissionsActivity');
        if(scenario==='dialog')return homeWindows('Application Error: '+launcherPackage);
        if(scenario==='in-package dialog')return homeWindows(launcher,'APPLICATION_ATTACHED_DIALOG');
        return homeWindows();
      }
      if(args.includes('start')){
        assert.equal(reserved,1);
        if(scenario==='ambiguous write')throw Object.assign(Error('lost acknowledgement'),{code:1});
      }
    });
    const operation=f.android.reopenFromHome('hinge',{
      foreground:launcherPackage,valid:()=>valid,
      reserve:()=>{if(scenario==='storage failure')throw Error('save failed');reserved++;}
    });
    if(['canceled','storage failure','ambiguous write'].includes(scenario))await assert.rejects(operation);
    else assert.equal(await operation,scenario==='home');
    const launches=f.calls.filter(c=>c.args.includes('start'));
    assert.equal(launches.length,['home','ambiguous write'].includes(scenario)?1:0);
    if(launches.length)assert.equal(launches[0].args.at(-1),'co.hinge.app/.MainActivity');
    assert.ok(!f.calls.some(c=>c.args.some(arg=>['force-stop','input','monkey','kill','clear'].includes(arg))));
  });
}

// Each test file runs in its own process. Exercise synthetic SDK discovery,
// independent of Android SDK paths inherited from a developer or CI runner.
delete process.env.ANDROID_HOME;
delete process.env.ANDROID_SDK_ROOT;

function fixture(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spicyswipe-android-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const platform = options.platform || 'darwin';
  const relative = platform === 'darwin' ? 'Library/Android/sdk' : platform === 'win32' ? 'AppData/Local/Android/Sdk' : 'Android/Sdk';
  const sdkRoot = path.join(home, relative);
  for (const bin of ['platform-tools/adb', 'emulator/emulator']) {
    const file = path.join(sdkRoot, bin + (platform === 'win32' ? '.exe' : ''));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
  }
  const calls = [], children = [];
  const png = Buffer.from('89504e470d0a1a0a0000000d494844520000043800000960', 'hex');
  let devices = 'List of devices attached\nemulator-5554\tdevice product:sdk\nemulator-5556\toffline\n';
  let handler;
  const execFile = (file, args, settings, callback) => {
    calls.push({ file, args, settings });
    let result;
    try {
      result = handler?.(args);
      if (result === undefined) {
        if (args[0] === '-list-avds') result = 'Pixel_6_API_34\n';
        else if (args[0] === 'devices') result = devices;
        else if (args.includes('screencap')) result = png;
        else if (args.includes('size')) result = 'Physical size: 1080x2400\n';
        else if (args.includes('packages')) result = args.at(-1) === 'co.hinge.app' ? 'package:co.hinge.app\n' : '';
        else result = '';
      }
      queueMicrotask(() => callback(null, result, ''));
    } catch (error) { queueMicrotask(() => callback(error, '', '')); }
  };
  const spawn = (file, args, settings) => {
    const child = new EventEmitter();
    child.killed = false; child.exitCode = null;
    child.kill = () => { child.killed = true; child.emit('exit', 0, 'SIGTERM'); return true; };
    children.push({ file, args, settings, child });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  };
  const android = new Android({ home, platform, arch: 'arm64', execFile, spawn, graphicsMode:options.graphicsMode });
  t.after(() => android.dispose());
  return { android, calls, children, home, sdkRoot, png, setDevices: value => { devices = value; }, setHandler: value => { handler = value; } };
}

test('missing SDK reports setup steps and never executes an arbitrary PATH binary', async () => {
  let called = false;
  const android = new Android({ sdkRoot: '/not-a-real-android-sdk', execFile: () => { called = true; } });
  const status = await android.status();
  assert.equal(status.available, false);
  assert.match(status.issues.join(' '), /Android Studio|SDK/);
  await assert.rejects(android.select('emulator-5554'), /SDK|adb/i);
  assert.equal(called, false);
});

for (const platform of ['darwin', 'win32', 'linux']) {
  test(`${platform} discovers its SDK default and executable suffix`, async t => {
    const f = fixture(t, { platform });
    const status = await f.android.status();
    assert.equal(status.sdkRoot, f.sdkRoot);
    assert.equal(status.available, true);
    assert.equal(status.recommendedAbi, 'arm64-v8a');
    assert.deepEqual(status.avds, ['Pixel_6_API_34']);
    assert.deepEqual(status.devices, [{ id: 'emulator-5554', state: 'device' }, { id: 'emulator-5556', state: 'offline' }]);
    assert.ok(f.calls.every(c => c.file.startsWith(f.sdkRoot)));
    assert.ok(f.calls.every(c => c.file.endsWith('.exe') === (platform === 'win32')));
    assert.ok(f.calls.every(c => c.settings.shell === false && c.settings.timeout > 0 && c.settings.maxBuffer > 0));
  });
}

test('requires explicit online selection and never switches to another attached device', async t => {
  const f = fixture(t);
  await assert.rejects(f.android.tap(10, 10), /select/i);
  await assert.rejects(f.android.select('emulator-5556'), /offline|online/i);
  await assert.rejects(f.android.select('emulator-5554; touch x'), /serial|device/i);
  await f.android.select('emulator-5554');
  const info = await f.android.inspect();
  assert.deepEqual(info, { serial: 'emulator-5554', apps: { hinge: true, bumble: false }, width: 1080, height: 2400 });
  f.setDevices('List of devices attached\nemulator-5558\tdevice\n');
  await assert.rejects(f.android.back(), /disconnect|online|unavailable/i);
  assert.equal(f.calls.some(c => c.args.includes('keyevent')), false);
});

test('device commands use exact serial, bounds and shell-safe text without accidental send', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  await f.android.tap(30, 40);
  await f.android.swipe('up');
  await f.android.back();
  await f.android.type("Hi; $(touch x) & 'hello'");
  const input = f.calls.filter(c => c.args[2] === 'shell' && c.args[3] === 'input');
  assert.ok(input.every(c => c.args[0] === '-s' && c.args[1] === 'emulator-5554'));
  assert.deepEqual(input[0].args.slice(2), ['shell', 'input', 'tap', '30', '40']);
  assert.deepEqual(input[1].args.slice(2), ['shell', 'input', 'swipe', '540', '1728', '540', '672', '400']);
  assert.deepEqual(input[2].args.slice(2), ['shell', 'input', 'keyevent', '4']);
  assert.equal(input[3].args.at(-1), "'Hi;%s$(touch%sx)%s&%s'\\''hello'\\''' ".trim());
  await assert.rejects(f.android.tap(-1, 0), /coordinate|bounds/i);
  await assert.rejects(f.android.tap(1080, 40), /coordinate|bounds/i);
  await assert.rejects(f.android.swipe('up; reboot'), /direction/i);
  await assert.rejects(f.android.type('hello\nSEND'), /ASCII|line|control/i);
  await assert.rejects(f.android.type('hi 😊'), /ASCII|Unicode/i);
  assert.equal(f.calls.filter(c => c.args[2] === 'shell' && c.args[3] === 'input').length, 4);
});

test('app launches are allowlisted and missing apps link to official Play listing', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  await assert.rejects(f.android.openApp('bumble'), /install/i);
  await assert.rejects(f.android.openApp('com.attacker.app'), /platform|app/i);
  await f.android.openApp('hinge');
  await f.android.openStore('bumble');
  assert.ok(f.calls.some(c => c.args.includes('monkey') && c.args.includes('co.hinge.app')));
  assert.ok(f.calls.some(c => c.args.includes("'market://details?id=com.bumble.app'")));
});

test('screenshots retain binary PNG and reject invalid device output', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  assert.equal(await f.android.screenshot(), 'data:image/png;base64,' + f.png.toString('base64'));
  f.setHandler(args => args.includes('screencap') ? Buffer.from('error: no image') : undefined);
  await assert.rejects(f.android.screenshot(), /PNG|screenshot/i);
});

test('starts only an existing AVD without shell and disposes only its own process', async t => {
  const f = fixture(t);
  await assert.rejects(f.android.start('Pixel_6_API_34; touch x'), /AVD/i);
  await assert.rejects(f.android.start('Missing_AVD'), /AVD/i);
  assert.equal(f.children.length, 0);
  assert.deepEqual(await f.android.start('Pixel_6_API_34'), { avd: 'Pixel_6_API_34', starting: true });
  assert.equal(f.children[0].settings.shell, false);
  assert.deepEqual(f.children[0].args, ['-avd', 'Pixel_6_API_34', '-no-window', '-no-boot-anim']);
  assert.equal((await f.android.status()).selectedSerial, null);
  f.android.dispose();
  assert.equal(f.children[0].child.killed, true);
  assert.equal(f.calls.some(c => c.args.includes('kill') || c.args.includes('kill-server')), false);
});


test('package inspection distinguishes exact installed IDs and unavailable launchers', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  f.setHandler(args => args.includes('packages') ? 'package:co.hinge.app.clone\n' : undefined);
  assert.equal((await f.android.inspect()).apps.hinge, false);
  f.setHandler(args => args.includes('monkey') ? '** No activities found to run, monkey aborted.\n' : undefined);
  await assert.rejects(f.android.openApp('hinge'), /launch|open/i);
  await assert.rejects(f.android.openApp(['hinge']), /platform|app/i);
});

test('screen coordinates follow current screenshot orientation', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  const landscape = Buffer.from(f.png);
  landscape.writeUInt32BE(2400, 16); landscape.writeUInt32BE(1080, 20);
  f.setHandler(args => args.includes('screencap') ? landscape : undefined);
  await f.android.tap(2000, 500);
  await assert.rejects(f.android.tap(500, 2000), /bounds/i);
});

test('timeout and Android activity errors surface rather than reporting a successful open', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  f.setHandler(args => args.includes('am') ? 'Error: Activity not started, unable to resolve Intent' : undefined);
  await assert.rejects(f.android.openStore('hinge'), /Google Play|open/i);
  f.setHandler(args => { if (args.includes('screencap')) throw Object.assign(new Error('arbitrary command payload'), { killed: true }); });
  await assert.rejects(f.android.screenshot(), /timed out/i);
});

test('closing during AVD lookup cannot launch a late emulator process', async t => {
  const f = fixture(t);
  let finish;
  f.android.execFile = (file, args, options, callback) => { finish = callback; };
  const start = f.android.start('Pixel_6_API_34');
  f.android.dispose();
  finish(null, 'Pixel_6_API_34\n', '');
  await assert.rejects(start, /closed/i);
  assert.equal(f.children.length, 0);
});

test('switching devices discards screenshot results from the previous device', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  const original = f.android.execFile;
  let finish;
  f.android.execFile = (file, args, options, callback) => {
    if (args.includes('screencap')) finish = callback;
    else original(file, args, options, callback);
  };
  const pending = f.android.screenshot();
  await new Promise(resolve => setImmediate(resolve));
  f.setDevices('List of devices attached\nemulator-5554\tdevice\nemulator-5558\tdevice\n');
  await f.android.select('emulator-5558');
  finish(null, f.png, '');
  await assert.rejects(pending, /selection changed/i);
});

test('tap and scroll validate the active display without encoding another screenshot', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  f.setHandler(args => args.includes('dumpsys') ? 'Viewport INTERNAL: displayId=0, orientation=0, logicalFrame=[0, 0, 1080, 2400], isActive=[1]' : undefined);
  await f.android.tap(30, 40);
  await f.android.swipe('up');
  await assert.rejects(f.android.tap(1080, 40), /bounds/);
  assert.equal(f.calls.filter(c => c.args.includes('screencap')).length, 0);
  assert.deepEqual(f.calls.find(c => c.args.includes('swipe')).args.slice(-5), ['540', '1728', '540', '672', '400']);
});

test('display validation reads fresh logical dimensions after rotation', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  let dimensions = '1080, 2400';
  f.setHandler(args => args.includes('dumpsys') ? `Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, ${dimensions}], isActive=[1]` : undefined);
  await f.android.tap(500, 2000);
  dimensions = '2400, 1080';
  await f.android.tap(2000, 500);
  await assert.rejects(f.android.tap(500, 2000), /bounds/);
});

test('unavailable or ambiguous display metadata falls back to screenshot bounds', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  const invalid = [
    'Viewport INTERNAL: displayId=1, logicalFrame=[0, 0, 2400, 1080], isActive=[1]',
    'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 2400, 1080], isActive=[0]',
    'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 99999, 99999], isActive=[1]',
    'Viewport INTERNAL: displayId=0, logicalFrame=[1, 0, 2400, 1080], isActive=[1]',
    'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 2400, 1080], isActive=[1]\nViewport INTERNAL: displayId=0, logicalFrame=[0, 0, 1080, 2400], isActive=[1]'
  ];
  for (const output of invalid) {
    f.setHandler(args => args.includes('dumpsys') ? output : undefined);
    await assert.rejects(f.android.tap(2000, 500), /bounds/);
  }
  assert.equal(f.calls.filter(c => c.args.includes('screencap')).length, invalid.length);
});

test('keyboard navigation is allowlisted and bound to the selected device', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  for (const key of ['Backspace', 'Delete', 'Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Home', 'End']) await f.android.key(key);
  const keys = f.calls.filter(c => c.args.includes('keyevent'));
  assert.deepEqual(keys.map(c => c.args.at(-1)), ['67','112','66','61','21','22','19','20','4','122','123']);
  assert.ok(keys.every(c => c.args[1] === 'emulator-5554'));
  await assert.rejects(f.android.key('66; reboot'), /key/i);
  await assert.rejects(f.android.key('__proto__'), /key/i);
});

test('typed and pasted percent sequences remain literal with shell quoting', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  await f.android.type("a%s 100% '$(no)'%");
  const commands = f.calls.filter(c => c.args[3] === 'input');
  assert.deepEqual(commands.map(c => c.args.at(-1)), ["'a'", "'%'", "'s%s100'", "'%'", "'%s'\\''$(no)'\\'''", "'%'"]);
  assert.ok(commands.every(c => c.args[1] === 'emulator-5554' && c.args[4] === 'text'));
});

test('closing the input context cancels remaining chunks of an in-flight paste', async t => {
 const f=fixture(t);await f.android.select('emulator-5554');
 const original=f.android.execFile;let finish;
 f.android.execFile=(file,args,options,callback)=>{if(args[3]==='input'){f.calls.push({args});finish=callback;}else original(file,args,options,callback);};
 const pending=f.android.type('a%s');await new Promise(r=>setImmediate(r));
 f.android.cancelInput();finish(null,'','');
 await assert.rejects(pending,/changed|cancel/i);
 assert.equal(f.calls.filter(c=>c.args[3]==='input').length,1);
});

test('startup readiness identifies the requested AVD and waits for Android boot completion', async t => {
 const f=fixture(t);let boot='0';
 f.setHandler(args=>args.includes('emu')?'Pixel_6_API_34\nOK\n':args.includes('getprop')?boot:undefined);
 assert.deepEqual(await f.android.bootStatus('Another_AVD'),{avd:'Another_AVD',phase:'waiting'});
 assert.deepEqual(await f.android.bootStatus('Pixel_6_API_34'),{avd:'Pixel_6_API_34',serial:'emulator-5554',phase:'booting'});
 boot='1';assert.equal((await f.android.bootStatus('Pixel_6_API_34')).phase,'ready');
 assert.equal((await f.android.status()).selectedSerial,null);
 await assert.rejects(f.android.bootStatus('bad;name'),/AVD/);
});

test('starting an already running AVD reuses it instead of launching a duplicate', async t => {
 const f=fixture(t);f.setHandler(args=>args.includes('emu')?'Pixel_6_API_34\nOK\n':args.includes('getprop')?'1':undefined);
 const result=await f.android.start('Pixel_6_API_34');assert.equal(result.alreadyRunning,true);assert.equal(result.serial,'emulator-5554');assert.equal(f.children.length,0);
});

test('an emulator exit during startup reports failure for that AVD', async t => {
 const f=fixture(t);await f.android.start('Pixel_6_API_34');f.children[0].child.emit('exit',1);
 await assert.rejects(f.android.bootStatus('Pixel_6_API_34'),/exited|start/i);
});

test('hierarchy reads a unique device dump and returns verified foreground on the exact serial', async t => {
 const f = fixture(t); await f.android.select('emulator-5554');
 f.setHandler(args => args.includes('activity') ? 'mResumedActivity: ActivityRecord{123 u0 co.hinge.app/.MainActivity t4}' : args.includes('cat') ? '<?xml version="1.0"?><hierarchy />' : undefined);
 const result = await f.android.hierarchy(); assert.equal(result.foreground, 'co.hinge.app'); assert.equal(result.xml, '<?xml version="1.0"?><hierarchy />');
 const dump=f.calls.find(c=>c.args.includes('uiautomator')); const read=f.calls.find(c=>c.args.includes('cat'));
 assert.equal(dump.args[1], 'emulator-5554'); assert.match(dump.args.at(-1), /^\/data\/local\/tmp\/spicyswipe-[a-f0-9-]+\.xml$/); assert.equal(read.args.at(-1),dump.args.at(-1));
});

test('hierarchy rejects a foreground switch and cannot return stale dumps after cancellation', async t => {
 const f = fixture(t); await f.android.select('emulator-5554'); let foreground=0;
 f.setHandler(args=>args.includes('activity') ? `mResumedActivity: ActivityRecord{1 u0 ${++foreground===1?'co.hinge.app':'com.android.launcher3'}/.Main}` : args.includes('cat') ? '<hierarchy/>' : undefined);
 await assert.rejects(f.android.hierarchy(),/foreground|app changed/i);
 const original=f.android.execFile; let finish;
 f.android.execFile=(file,args,settings,callback)=>{if(args.includes('uiautomator')) finish=callback; else original(file,args,settings,callback);};
 const pending=f.android.hierarchy(); await new Promise(r=>setImmediate(r)); f.android.cancelInput(); finish(null,'dumped','');
 await assert.rejects(pending,/cancel|changed/i); assert.equal(f.calls.filter(c=>c.args.includes('cat')).length,1);
});

test('hierarchy ignores a stale selected-device lookup and never dumps the newly selected device', async t => {
 const f = fixture(t); await f.android.select('emulator-5554'); const original=f.android.execFile; let finish;
 f.android.execFile=(file,args,settings,callback)=>{if(args[0]==='devices') finish=callback; else original(file,args,settings,callback);};
 const pending=f.android.hierarchy(); f.android.serial='emulator-5558'; f.android.cancelInput(); finish(null,'emulator-5554 device\nemulator-5558 device\n','');
 await assert.rejects(pending,/changed|cancel/i); assert.equal(f.calls.some(c=>c.args.includes('uiautomator')),false);
});

test('tapControl validates complete fresh bounds and checks session validity after dimensions', async t => {
 const f=fixture(t); await f.android.select('emulator-5554'); let valid=true;
 f.setHandler(args=>args.includes('dumpsys') ? 'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 1080, 2400], isActive=[1]' : undefined);
 await f.android.tapControl({x:100,y:200,width:80,height:60},()=>valid);
 assert.deepEqual(f.calls.find(c=>c.args.includes('tap')).args.slice(-2),['140','230']);
 await assert.rejects(f.android.tapControl({x:1000,y:200,width:100,height:60},()=>true),/bounds/i);
 await assert.rejects(f.android.tapControl({x:1,y:1,width:0,height:30},()=>true),/bounds/i);
 await assert.rejects(f.android.tapControl({x:1,y:1,width:30,height:30},()=>Promise.resolve(true)),/cancel|valid|changed/i);
 const original=f.android.execFile; let finish;
 f.android.execFile=(file,args,settings,callback)=>{if(args.includes('dumpsys')) finish=callback;else original(file,args,settings,callback);};
 const pending=f.android.tapControl({x:100,y:200,width:80,height:60},()=>valid); await new Promise(r=>setImmediate(r)); valid=false; finish(null,'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 1080, 2400], isActive=[1]','');
 await assert.rejects(pending,/cancel|valid|changed/i); assert.equal(f.calls.filter(c=>c.args.includes('tap')).length,1);
});

test('scrollProfile bounds vertical review away from app and system navigation', async t => {
 const f=fixture(t);await f.android.select('emulator-5554');
 f.setHandler(args=>args.includes('dumpsys') ? 'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 1080, 2400], isActive=[1]' : undefined);
 await f.android.scrollProfile({fraction:.65,duration:900,direction:'up'});
 const command=f.calls.find(c=>c.args.includes('swipe')).args; const coords=command.slice(-5).map(Number);
 assert.equal(coords[0],coords[2]);assert.ok(coords[1]<=2040 && coords[1]>=480);assert.ok(coords[3]>=480 && coords[3]<=2040);assert.ok(coords[1]>coords[3]);assert.equal(coords[4],900);
 for(const options of [{fraction:.7,duration:400,direction:'up'},{fraction:.3,duration:1000,direction:'up'},{fraction:.3,duration:400,direction:'left'}]) await assert.rejects(f.android.scrollProfile(options),/scroll|fraction|duration|direction/i);
});

test('compressed Hinge review scrolls wholly inside verified content in both directions',async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');
 f.setHandler(args=>args.includes('dumpsys')?'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 720, 1280], isActive=[1]':undefined);
 const surface={x:40,y:774,width:640,height:338};
 for(const [direction,fraction] of [['up',.2],['down',.65]]){
  await f.android.scrollProfile({direction,fraction,surface},()=>true);
  const [x,y1,x2,y2]=f.calls.filter(c=>c.args.includes('swipe')).at(-1).args.slice(-5).map(Number);
  assert.equal(x,360);assert.equal(x2,x);
  assert.ok(Math.min(y1,y2)>774&&Math.max(y1,y2)<1112);
  assert.ok(Math.abs(y2-y1)>=90);assert.equal(y1>y2,direction==='up');
 }
 for(const invalid of [{...surface,height:10},{...surface,y:1200},{...surface,x:100},{...surface,y:1,height:60},null]){
  await assert.rejects(f.android.scrollProfile({surface:invalid},()=>true),/surface|bounds|display/i);
 }
 await assert.rejects(f.android.scrollProfile({surface}),/validity/i);
 assert.equal(f.calls.filter(c=>c.args.includes('swipe')).length,2);
});

test('final control dispatch is accounted once even if cancellation occurs during native input', async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');let issued=0,release;
 f.setHandler(args=>args.includes('dumpsys')?'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 1080, 2400], isActive=[1]':undefined);
 const original=f.android.execFile;f.android.execFile=(file,args,settings,callback)=>{if(args.includes('tap'))release=callback;else original(file,args,settings,callback)};
 const pending=f.android.tapControl({x:20,y:20,width:60,height:60},()=>true,()=>issued++);await new Promise(r=>setImmediate(r));assert.equal(issued,1);f.android.cancelInput();release(null,'','');await assert.rejects(pending,/canceled|changed/i);assert.equal(issued,1);
});

test('a stale device discovery cannot overwrite a newer selection',async t=>{const {android}=fixture(t);let resolve;android._devices=()=>new Promise(r=>resolve=r);const old=android.select('phone-a');const rejected=assert.rejects(old,/changed|cancel/i);android._devices=async()=>[{id:'phone-b',state:'device'}];await android.select('phone-b');resolve([{id:'phone-a',state:'device'}]);await rejected;assert.equal(android.serial,'phone-b');});

test('Windows headless emulator uses software graphics to avoid host GPU startup hangs',async t=>{const f=fixture(t,{platform:'win32'});await f.android.start('Pixel_6_API_34');assert.deepEqual(f.children[0].args,['-avd','Pixel_6_API_34','-no-window','-no-boot-anim','-gpu','swiftshader','-no-snapshot-load']);assert.equal(f.children[0].settings.windowsHide,true);assert.equal(f.children[0].args.includes('-wipe-data'),false);});

for(const direction of ['left','right'])test('profile '+direction+' swipe uses the verified card and dispatches exactly once',async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');let issued=0;
 await f.android.swipeProfile(direction,{x:40,y:250,width:1000,height:1600},()=>true,()=>issued++);
 const cmd=f.calls.find(c=>c.args.includes('swipe'));assert.ok(cmd);const points=cmd.args.slice(-5,-1).map(Number);
 assert.equal(points[1],points[3]);assert.equal(direction==='right',points[2]>points[0]);assert.ok(points[0]>=40&&points[2]<=1040);assert.equal(issued,1);
});
test('profile swipe rejects stale validity, offscreen cards and invalid directions before input',async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');let issued=0;
 await assert.rejects(f.android.swipeProfile('right',{x:40,y:250,width:1000,height:1600},()=>false,()=>issued++),/cancel|changed/i);
 await assert.rejects(f.android.swipeProfile('right',{x:40,y:250,width:2000,height:1600},()=>true),/bounds|display/i);
 await assert.rejects(f.android.swipeProfile('up',{x:40,y:250,width:1000,height:1600},()=>true),/direction/i);
 assert.equal(issued,0);assert.equal(f.calls.filter(c=>c.args.includes('swipe')).length,0);
});

test('Windows opt-in native OpenGL bypasses the crashing software renderer and disables Vulkan',async t=>{const f=fixture(t,{platform:'win32',graphicsMode:'host-opengl'});await f.android.start('Pixel_6_API_34');assert.deepEqual(f.children[0].args,['-avd','Pixel_6_API_34','-no-window','-no-boot-anim','-gpu','host','-feature','-Vulkan','-no-snapshot-load']);assert.equal(f.children[0].settings.windowsHide,true);assert.equal(f.children[0].args.includes('-wipe-data'),false);});
test('unrecognized graphics modes cannot add emulator arguments',async t=>{const f=fixture(t,{platform:'win32',graphicsMode:'host -wipe-data'});await f.android.start('Pixel_6_API_34');assert.deepEqual(f.children[0].args,['-avd','Pixel_6_API_34','-no-window','-no-boot-anim','-gpu','swiftshader','-no-snapshot-load']);});
test('Windows graphics preference leaves Mac startup unchanged',async t=>{const f=fixture(t,{platform:'darwin',graphicsMode:'host-opengl'});await f.android.start('Pixel_6_API_34');assert.equal(f.children[0].args.includes('-gpu'),false);assert.equal(f.children[0].args.includes('-feature'),false);});


test('Android process failures expose a stable recovery code without command payloads',async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');
 for(const timedOut of [false,true]){f.setHandler(args=>{if(args.includes('screencap'))throw Object.assign(Error('private payload'),{killed:timedOut})});
 await assert.rejects(f.android.screenshot(),error=>error.code===(timedOut?'ANDROID_COMMAND_TIMEOUT':'ANDROID_COMMAND_FAILED')&&!error.message.includes('private payload'));}
});

test('recovery leaves a healthy verified emulator running',async t=>{const f=fixture(t);await f.android.select('emulator-5554');f.setHandler(args=>args.includes('name')?'Pixel_6_API_34\nOK':args.includes('echo')?'spicyswipe-health':undefined);const result=await f.android.recover({avd:'Pixel_6_API_34',platform:'hinge',valid:()=>true,wait:async()=>{}});assert.equal(result.restarted,false);assert.ok(!f.calls.some(c=>c.args.includes('kill')));assert.equal(f.children.length,0)});
test('recovery refuses another AVD and physical devices without killing anything',async t=>{const f=fixture(t);await f.android.select('emulator-5554');f.setHandler(args=>args.includes('name')?'Other_AVD\nOK':undefined);await assert.rejects(f.android.recover({avd:'Pixel_6_API_34',platform:'hinge',valid:()=>true,wait:async()=>{}}),/identity|AVD|device/i);assert.ok(!f.calls.some(c=>c.args.includes('kill')));});
test('recovery cancellation after a failed health probe prevents restart',async t=>{const f=fixture(t);await f.android.select('emulator-5554');let valid=true;f.setHandler(args=>{if(args.includes('name'))return 'Pixel_6_API_34\nOK';if(args.includes('echo')){valid=false;throw Object.assign(Error('timeout'),{killed:true})}});await assert.rejects(f.android.recover({avd:'Pixel_6_API_34',platform:'hinge',valid:()=>valid,wait:async()=>{}}),/cancel/i);assert.ok(!f.calls.some(c=>c.args.includes('kill')))});
test('failed health check restarts only verified emulator and reopens its app',async t=>{const f=fixture(t);await f.android.select('emulator-5554');let killed=false,bootChecks=0;f.setHandler(args=>{if(args.includes('name'))return 'Pixel_6_API_34\nOK';if(args.includes('echo'))throw Object.assign(Error('timeout'),{killed:true});if(args.includes('kill')){killed=true;f.setDevices('List of devices attached\n');return 'OK'}if(args.includes('getprop'))return '1';});const result=await f.android.recover({avd:'Pixel_6_API_34',platform:'hinge',valid:()=>true,wait:async()=>{if(killed&&++bootChecks>=2)f.setDevices('List of devices attached\nemulator-5558 device\n')}});assert.equal(result.restarted,true);assert.equal(f.android.serial,'emulator-5558');assert.equal(f.children.length,1);assert.ok(f.calls.some(c=>c.args.join(' ')==='-s emulator-5554 emu kill'));assert.ok(f.calls.some(c=>c.args.includes('monkey')&&c.args[1]==='emulator-5558'));assert.ok(!f.calls.some(c=>c.args.includes('kill-server')));});

test('cancellation during restart discovery prevents a late emulator launch',async t=>{const f=fixture(t);let valid=true;f.setHandler(args=>{if(args[0]==='-list-avds'){valid=false;return 'Pixel_6_API_34\n'}});await assert.rejects(f.android.start('Pixel_6_API_34',{valid:()=>valid}),/cancel/i);assert.equal(f.children.length,0)});

test('recovery waits for the owned emulator process to exit before relaunching',async t=>{const f=fixture(t);await f.android.start('Pixel_6_API_34');await f.android.select('emulator-5554');let killed=false,waits=0;f.setHandler(args=>{if(args.includes('name'))return 'Pixel_6_API_34\nOK';if(args.includes('echo'))throw Object.assign(Error('timeout'),{killed:true});if(args.includes('kill')){killed=true;f.setDevices('List of devices attached\n');return 'OK'}if(args.includes('getprop'))return '1';});const result=await f.android.recover({avd:'Pixel_6_API_34',platform:'hinge',valid:()=>true,wait:async()=>{if(killed){waits++;if(waits===2)f.children[0].child.emit('exit',0);if(f.children.length===2)f.setDevices('List of devices attached\nemulator-5558 device\n')}}});assert.equal(result.restarted,true);assert.equal(f.children.length,2);});

test('feed refresh relaunches only the selected app and waits for its foreground',async t=>{const f=fixture(t);await f.android.select('emulator-5554');let reads=0;f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity\n';if(args.includes('activities'))return ++reads<2?'':'mResumedActivity: ActivityRecord{x u0 co.hinge.app/.MainActivity t1}';});await f.android.refreshFeed('hinge',()=>true,async()=>{});const commands=f.calls.map(c=>c.args.join(' '));assert.ok(commands.includes('-s emulator-5554 shell am force-stop co.hinge.app'));assert.ok(commands.includes('-s emulator-5554 shell am start -n co.hinge.app/.MainActivity'));assert.ok(!commands.some(c=>c.includes(' clear ')||c.includes('kill-server')||c.includes('emu kill')));assert.equal(reads,2)});
test('canceling a feed refresh after stopping the app prevents a late launch',async t=>{const f=fixture(t);await f.android.select('emulator-5554');let valid=true;f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity\n';if(args.includes('force-stop'))valid=false;});await assert.rejects(f.android.refreshFeed('hinge',()=>valid,async()=>{}),/cancel|context/i);assert.ok(!f.calls.some(c=>c.args.includes('start')))});
test('feed refresh refuses another package launcher before stopping the app',async t=>{const f=fixture(t);await f.android.select('emulator-5554');f.setHandler(args=>args.includes('resolve-activity')?'other.app/.MainActivity':undefined);await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),/launcher|activity/i);assert.ok(!f.calls.some(c=>c.args.includes('force-stop')))});

for (const [args, operation] of [
  [['shell','cmd','package','resolve-activity','private-profile'], 'launcher-resolve'],
  [['shell','am','force-stop','co.hinge.app'], 'app-stop'],
  [['shell','am','start','-n','co.hinge.app/.PrivateActivity'], 'app-launch'],
  [['shell','dumpsys','activity','activities'], 'foreground-read'],
  [['shell','uiautomator','dump','/private-profile.xml'], 'hierarchy-dump'],
  [['shell','input','text','private-profile'], 'text-input']
]) test(`Android ${operation} failures retain safe native diagnostics`, async t => {
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(()=>{throw Object.assign(Error('private-profile device-secret'),{code:1,signal:'SIGTERM',stderr:'private-profile'});});
  await assert.rejects(f.android._on('emulator-5554',args),error=>{
    assert.deepEqual(error.diagnostics,{operation,category:'exit',nativeCode:1,signal:'SIGTERM'});
    assert.doesNotMatch(JSON.stringify(error),/private-profile|device-secret|emulator-5554|PrivateActivity/);
    return true;
  });
});

test('Android diagnostics omit unrecognized native codes and signals', async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(args=>{if(args.includes('screencap'))throw Object.assign(Error('private-profile'),{code:'private-profile',signal:'device-secret'});});
  await assert.rejects(f.android.screenshot(),error=>{
    assert.deepEqual(error.diagnostics,{operation:'screenshot',category:'process'});
    assert.doesNotMatch(JSON.stringify(error),/private-profile|device-secret/);return true;
  });
});

for(const platform of ['hinge','bumble'])test(`${platform} feed refresh observes ambiguous launch success without repeating writes`,async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');const app=platform==='hinge'?'co.hinge.app':'com.bumble.app';let reads=0;
  f.setHandler(args=>{
    if(args.includes('resolve-activity'))return app+'/.MainActivity';
    if(args.includes('start'))throw Object.assign(Error('lost acknowledgement'),{code:1});
    if(args.includes('activities'))return ++reads===1?'':`mResumedActivity: ActivityRecord{x u0 ${app}/.MainActivity t1}`;
  });
  assert.deepEqual(await f.android.refreshFeed(platform,()=>true,async()=>{}),{refreshed:platform});
  assert.equal(reads,2);assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
  assert.equal(f.calls.filter(c=>c.args.includes('force-stop')).length,1);
  assert.ok(f.calls.every(c=>!c.args.includes('clear')&&!c.args.includes('kill')));
});

test('feed refresh tolerates bounded transient foreground command failures',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');let reads=0;
  f.setHandler(args=>{
    if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';
    if(args.includes('activities')){if(++reads<3)throw Object.assign(Error('temporary'),{code:'ECONNRESET'});return 'mResumedActivity: ActivityRecord{x u0 co.hinge.app/.MainActivity t1}';}
  });
  assert.deepEqual(await f.android.refreshFeed('hinge',()=>true,async()=>{}),{refreshed:'hinge'});
  assert.equal(reads,3);assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
});

test('feed refresh preserves the native diagnostic when foreground reads remain broken',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');let reads=0;
  f.setHandler(args=>{
    if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';
    if(args.includes('activities')){reads++;throw Object.assign(Error('temporary'),{code:'ECONNRESET'});}
  });
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),error=>{
    assert.equal(error.code,'ANDROID_COMMAND_FAILED');assert.deepEqual(error.diagnostics,{operation:'foreground-read',category:'transport',nativeCode:'ECONNRESET'});return true;
  });
  assert.equal(reads,3);assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
});

test('feed refresh preserves failed launch diagnostics when readiness is never established',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');let reads=0;
  f.setHandler(args=>{
    if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';
    if(args.includes('start'))throw Object.assign(Error('timeout'),{code:'ETIMEDOUT',killed:true});
    if(args.includes('activities')){reads++;return '';}
  });
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),error=>{
    assert.equal(error.code,'ANDROID_COMMAND_TIMEOUT');assert.equal(error.diagnostics.operation,'app-launch');assert.equal(error.diagnostics.nativeCode,'ETIMEDOUT');return true;
  });
  assert.equal(reads,30);assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
});

for(const code of ['ENOENT','EACCES','ERR_CHILD_PROCESS_STDIO_MAXBUFFER'])test(`feed refresh stops immediately for nontransient ${code} launch failure`,async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes('start'))throw Object.assign(Error('failure'),{code});});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),error=>error.diagnostics?.nativeCode===code);
  assert.equal(f.calls.filter(c=>c.args.includes('activities')).length,0);assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
});

for(const stage of ['start','activities'])test(`feed refresh cancellation during failed ${stage} prevents further observation`,async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes(stage)){f.android.cancelInput();throw Object.assign(Error('temporary'),{code:1});}});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),/cancel|context/i);
  assert.equal(f.calls.filter(c=>c.args.includes('activities')).length,stage==='activities'?1:0);
  assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
});

test('changing the device during launch failure cannot inspect or launch the replacement',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes('start')){f.android.serial='emulator-5558';throw Object.assign(Error('temporary'),{code:1});}});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),/cancel|context|changed/i);
  assert.equal(f.calls.filter(c=>c.args.includes('activities')).length,0);assert.ok(!f.calls.some(c=>c.args.includes('emulator-5558')));
});

test('feed refresh deadline bounds slow reads and preserves the last native diagnostic',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');let elapsed=0,reads=0;
  t.mock.method(Date,'now',()=>elapsed);
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes('activities')){reads++;elapsed+=15000;throw Object.assign(Error('timeout'),{killed:true,code:'ETIMEDOUT'});}});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{elapsed+=1000;}),error=>error.code==='ANDROID_COMMAND_TIMEOUT'&&error.diagnostics.operation==='foreground-read');
  assert.equal(reads,2);assert.equal(f.calls.filter(c=>c.args.includes('start')).length,1);
});

test('feed refresh fails promptly on a permanent foreground command error',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');let reads=0;
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes('activities')){reads++;throw Object.assign(Error('denied'),{code:'EACCES'});}});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),error=>error.diagnostics?.category==='permission');assert.equal(reads,1);
});

test('feed refresh never relaunches after force-stop fails',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes('force-stop'))throw Object.assign(Error('failed'),{code:1});});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),error=>error.diagnostics?.operation==='app-stop');
  assert.equal(f.calls.filter(c=>c.args.includes('start')).length,0);assert.equal(f.calls.filter(c=>c.args.includes('force-stop')).length,1);
});

test('feed refresh rejects explicit activity errors without treating them as ambiguous launch success',async t=>{
  const f=fixture(t);await f.android.select('emulator-5554');
  f.setHandler(args=>{if(args.includes('resolve-activity'))return 'co.hinge.app/.MainActivity';if(args.includes('start'))return 'Error type 3: Activity class does not exist';});
  await assert.rejects(f.android.refreshFeed('hinge',()=>true,async()=>{}),/reopen/i);assert.equal(f.calls.filter(c=>c.args.includes('activities')).length,0);
});
test('a supervised phone waits for its assigned emulator to restart', async t => {
  const f = fixture(t);
  await f.android.select('emulator-5554');
  f.setDevices('List of devices attached\n');
  let polls = 0;
  f.setHandler(args => {
    if (args.includes('name')) return 'Pixel_6_API_34\nOK';
    if (args.includes('getprop')) return '1';
  });
  const result = await f.android.recover({
    platform:'hinge', avd:'Pixel_6_API_34', supervised:true, valid:()=>true,
    wait:async () => {
      polls++;
      const serial = polls === 1 ? 'emulator-5560' : 'emulator-5554';
      f.setDevices('List of devices attached\n' + serial + ' device\n');
    }
  });
  assert.equal(result.serial, 'emulator-5554');
  assert.equal(f.children.length, 0);
});
test('Advanced settings opens Android Settings only on the selected phone', async t => {
  const f = fixture(t);
  await assert.rejects(f.android.openSettings(), /select/i);
  await f.android.select('emulator-5554');
  assert.deepEqual(await f.android.openSettings(), {opened:'settings'});
  assert.deepEqual(f.calls.at(-1).args, ['-s','emulator-5554','shell','am','start','-a','android.settings.SETTINGS']);
});

test('blank Discover relaunch reserves the write after launcher verification and before force-stop', async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');
 let launcher='', reserved=0, writes=0;
 f.setHandler(args=>{
  if(args.includes('resolve-activity'))return launcher;
  if(args.includes('force-stop')){assert.equal(reserved,1);writes++;}
  if(args.includes('activities'))return 'mResumedActivity: ActivityRecord{x u0 co.hinge.app/.MainActivity t1}';
 });
 const refresh=beforeStop=>f.android.refreshFeed('hinge',()=>true,async()=>{},beforeStop);
 await assert.rejects(refresh(()=>{reserved++;}),/launcher/);
 assert.equal(reserved,0);assert.equal(writes,0);
 launcher='co.hinge.app/.MainActivity';
 await assert.rejects(refresh(async()=>{throw Error('screen changed');}),/screen changed/);
 assert.equal(writes,0);
 await refresh(async()=>{reserved++;});assert.equal(writes,1);
});

test('wheelDiscover dispatches one bounded generic mouse scroll to the foreground Hinge phone',async t=>{
 const f=fixture(t);await f.android.select('emulator-5554');let pkg='co.hinge.app';
 f.setHandler(args=>args.includes('activities')?'mResumedActivity: ActivityRecord{123 u0 '+pkg+'/.Main t1}':
  args.includes('dumpsys')?'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 720, 1280], isActive=[1]':undefined);
 const point={x:320,y:375};
 await f.android.wheelDiscover(point,()=>true);
 const commands=()=>f.calls.filter(c=>c.args.includes('mouse')||c.args.includes('tap')||c.args.includes('swipe')).map(c=>c.args);
 assert.deepEqual(commands(),[['-s','emulator-5554','shell','input','mouse','scroll','320','375','--axis','VSCROLL,-1']]);
 for(const invalid of [null,{x:720,y:375},{x:-1,y:375},{x:320,y:1300},{x:1.5,y:375}]){
  await assert.rejects(f.android.wheelDiscover(invalid,()=>true),/point|coordinate|display/i);
 }
 await assert.rejects(f.android.wheelDiscover(point),/valid/i);
 await assert.rejects(f.android.wheelDiscover(point,()=>false),/cancel|valid|changed/i);
 pkg='other.app';await assert.rejects(f.android.wheelDiscover(point,()=>true),{code:'ANDROID_FOREGROUND_UNAVAILABLE'});
 assert.equal(commands().length,1);
 pkg='co.hinge.app';await f.android.wheelDiscover(point,()=>true,'backward');
 assert.deepEqual(commands().at(-1),['-s','emulator-5554','shell','input','mouse','scroll','320','375','--axis','VSCROLL,1']);
 for(const direction of ['up','down','',null,1])await assert.rejects(f.android.wheelDiscover(point,()=>true,direction),/direction/i);
 assert.equal(commands().length,2);
});

test('Bumble profile wheel sends only bounded ACTION_SCROLL to the visible focused main activity',async t=>{
 const main='com.bumble.app/.ui.main.AppMainActivity';
 for(const mode of ['up','down','old-synthetic-component','viewer','dialog','hidden','wrong-display','wrong-package','missing-focus','cancel','selection','epoch','lost']){
  const f=fixture(t);await f.android.select('emulator-5554');let valid=true;
  f.setHandler(args=>{
   if(args.includes('window')){
    // The windows subcommand omits focus lines on the managed Android image.
    if(args.at(-1)!=='window')return 'WINDOW MANAGER WINDOWS\n';
    if(mode==='cancel')valid=false;if(mode==='selection')f.android.serial='emulator-5556';if(mode==='epoch')f.android.cancelInput();
    const component=mode==='viewer'?'com.bumble.app/.ui.profile2.fullscreen.PhotoBrowserActivity':mode==='old-synthetic-component'?'com.bumble.app/.AppMainActivity':main;
    let output=homeWindows(component,mode==='dialog'?'APPLICATION_ATTACHED_DIALOG':'BASE_APPLICATION').replace(launcher+' t16',component+' t16')+
     '\n mDisplayId=0 mOwnerUid=10123 package=com.bumble.app\n mHasSurface=true isReadyForDisplay()=true\n Surface: shown=true isOnScreen=true\n isVisible=true';
    if(mode==='hidden')output=output.replace('isVisible=true','isVisible=false');
    if(mode==='wrong-display')output=output.replace('mDisplayId=0','mDisplayId=1');
    if(mode==='wrong-package')output=output.replace('package=com.bumble.app','package=other.app');
    if(mode==='missing-focus')output=output.replace('mCurrentFocus=','unknown=');
    return output;
   }
   if(args.includes('dumpsys'))return 'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, 720, 1280], isActive=[1]';
   if(args.includes('mouse')&&mode==='lost')throw Object.assign(Error('lost acknowledgement'),{code:1});
  });
  const operation=f.android.wheelBumbleProfile({x:360,y:652},()=>valid,mode==='down'?'down':'up',4);
  if(['up','down'].includes(mode))await operation;else await assert.rejects(operation,undefined,mode);
  const inputs=f.calls.filter(c=>c.args.includes('input')&&!c.args.includes('dumpsys')).map(c=>c.args);
  assert.deepEqual(inputs,['up','down','lost'].includes(mode)?[['-s','emulator-5554','shell','input','mouse','scroll','360','652','--axis',mode==='down'?'VSCROLL,4':'VSCROLL,-4']]:[],mode);
 }
 const f=fixture(t);await f.android.select('emulator-5554');
 for(const [point,valid,direction,amount] of [
  [null,()=>true,'up',1],[{x:360,y:652},null,'up',1],[{x:360,y:652},()=>true,'forward',1],
  ...[0,5,1.5,NaN].map(amount=>[{x:360,y:652},()=>true,'up',amount]),
  ...[{x:-1,y:652},{x:1080,y:652},{x:360,y:1},{x:360.5,y:652}].map(point=>[point,()=>true,'up',1])
 ])await assert.rejects(f.android.wheelBumbleProfile(point,valid,direction,amount));
 assert.equal(f.calls.filter(c=>c.args.includes('mouse')).length,0);
});

test('Bumble viewer Back requires exact resumed and focused base activity before its durable reservation',async t=>{
 const viewer='com.bumble.app/.ui.profile2.fullscreen.PhotoBrowserActivity',main='com.bumble.app/.AppMainActivity';
 for(const mode of ['viewer','main','dialog','resumed-other','ambiguous','cancel','reserve-cancel','storage','lost']){
  const f=fixture(t);await f.android.select('emulator-5554');let reserved=0,valid=true;
  f.setHandler(args=>{
   if(args.includes('activities'))return 'mResumedActivity: ActivityRecord{abcdef u0 '+(mode==='resumed-other'?main:viewer)+' t59}\n'+
    (mode==='ambiguous'?'topResumedActivity=ActivityRecord{aaa u0 '+main+' t59}':'');
   if(args.includes('window')){
    if(args.at(-1)!=='window')return 'WINDOW MANAGER WINDOWS\n';
    if(mode==='cancel')valid=false;
    const focused=mode==='main'?main:viewer;
    return homeWindows(focused,mode==='dialog'?'APPLICATION_ATTACHED_DIALOG':'BASE_APPLICATION').replace(launcher+' t16',focused+' t59');
   }
   if(args.includes('keyevent')){assert.equal(reserved,1);if(mode==='lost')throw Object.assign(Error('lost acknowledgment'),{code:1})}
  });
  const operation=f.android.backBumblePhotoViewer(()=>valid,()=>{
   if(mode==='storage')throw Error('save failed');reserved++;if(mode==='reserve-cancel')valid=false;
  });
  if(['cancel','reserve-cancel','storage','lost'].includes(mode))await assert.rejects(operation);
  else assert.equal(await operation,mode==='viewer');
  const inputs=f.calls.filter(call=>call.args.includes('input'));
  assert.equal(inputs.length,['viewer','lost'].includes(mode)?1:0,mode);
  if(inputs.length)assert.deepEqual(inputs[0].args.slice(-3),['input','keyevent','4']);
 }
});

const managedBinding={serial:'emulator-5554',avd:'SpicySwipe_Phone_API_36',bootId:'12345678-1234-4234-9234-123456789abc'};
function systemUiWindows(underlying=launcher){
 return ['mCurrentFocus=Window{abc123 u0 Application Not Responding: com.android.systemui}',
  'mFocusedApp=ActivityRecord{ef456 u0 '+underlying+' t16}',
  'Window #5 Window{abc123 u0 Application Not Responding: com.android.systemui}:',
  ' mDisplayId=0 mSession=Session{123 655:1000}',
  ' mOwnerUid=1000 showForAllUsers=true package=android appop=SYSTEM_ALERT_WINDOW',
  ' mAttrs={(0,0)(wrapxwrap) ty=SYSTEM_ALERT fmt=TRANSLUCENT',
  '  pfl=SHOW_FOR_ALL_USERS SYSTEM_ERROR}',
  ' mHasSurface=true isReadyForDisplay()=true mWindowRemovalAllowed=false',
  ' Surface: shown=true isOnScreen=true',
  ' isVisible=true'].join('\n');
}
async function managedStartupFixture(t){
 const f=fixture(t);await f.android.select(managedBinding.serial);
 let window=systemUiWindows(),xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/managed-system-ui-anr.xml'),'utf8');
 let boot=managedBinding.bootId,avd=managedBinding.avd,windows=0,hierarchies=0,hook=()=>{},width=720;
 f.setHandler(args=>{
  hook(args);
  if(args.includes('getprop'))return '1';if(args.includes('name'))return avd+'\nOK';
  if(args.at(-1)==='/proc/sys/kernel/random/boot_id')return boot;
  if(args.includes('window')){windows++;return args.at(-1)==='window'?window:'WINDOW MANAGER WINDOWS\n';}
  if(args.includes('uiautomator')){hierarchies++;return 'UI hierarchy dumped';}
  if(args.includes('cat'))return xml;
  if(args.includes('dumpsys')&&args.at(-1)==='input')return 'Viewport INTERNAL: displayId=0, logicalFrame=[0, 0, '+width+', 1280], isActive=[1]';
 });
 return {...f,setWindow:value=>window=value,setXml:value=>xml=value,setBoot:value=>boot=value,setAvd:value=>avd=value,
  setHook:value=>hook=value,setWidth:value=>width=value,window:()=>window,xml:()=>xml,windows:()=>windows,hierarchies:()=>hierarchies};
}
async function managedHingeAnrFixture(t){
 const f=await managedStartupFixture(t);
 f.setWindow(systemUiWindows('co.hinge.app/.ui.AppActivity').replaceAll('Application Not Responding: com.android.systemui','Application Not Responding: co.hinge.app'));
 f.setXml(f.xml().replace("System UI isn't responding","Hinge isn't responding"));
 return f;
}
test('managed startup recognizes only the exact visible Hinge ANR on its canonical phone and current boot',async t=>{
 for(const mode of ['hinge','full-component','launcher','wrong-activity','wrong-window','system-ui-title','unknown-title','wrong-owner','wrong-package','wrong-type','wrong-display','hidden','not-ready','not-shown','not-system-error','duplicate-focus','changed-window','changed-boot','other-phone','other-target']){
  const f=await managedHingeAnrFixture(t),binding={...managedBinding};
  const edits={
   'full-component':['co.hinge.app/.ui.AppActivity','co.hinge.app/co.hinge.app.ui.AppActivity'],
   launcher:['co.hinge.app/.ui.AppActivity',launcher],'wrong-activity':['co.hinge.app/.ui.AppActivity','co.hinge.app/.OtherActivity'],
   'wrong-window':['Application Not Responding: co.hinge.app','Application Not Responding: com.bumble.app'],
   'wrong-owner':['mOwnerUid=1000','mOwnerUid=10123'],'wrong-package':['package=android','package=co.hinge.app'],
   'wrong-type':['ty=SYSTEM_ALERT','ty=APPLICATION_ATTACHED_DIALOG'],'wrong-display':['mDisplayId=0','mDisplayId=1'],
   hidden:['isVisible=true','isVisible=false'],'not-ready':['isReadyForDisplay()=true','isReadyForDisplay()=false'],
   'not-shown':['shown=true','shown=false'],'not-system-error':['SYSTEM_ERROR','OTHER_FLAG']};
  if(edits[mode])f.setWindow(f.window().replaceAll(...edits[mode]));
  if(mode==='system-ui-title')f.setXml(f.xml().replace("Hinge isn't responding","System UI isn't responding"));
  if(mode==='unknown-title')f.setXml(f.xml().replace("Hinge isn't responding","Other app isn't responding"));
  if(mode==='duplicate-focus')f.setWindow(f.window()+'\nmCurrentFocus=Window{def456 u0 Other}');
  if(mode==='changed-window')f.setHook(args=>{if(args.includes('uiautomator'))f.setWindow(f.window().replaceAll('abc123','def456'))});
  if(mode==='changed-boot')f.setHook(args=>{if(args.includes('uiautomator'))f.setBoot('ffffffff-ffff-4fff-9fff-ffffffffffff')});
  if(mode==='other-phone'){Object.assign(binding,require('../desktop/managed-phone.cjs').phones.bumble);f.android.serial=binding.serial;f.setAvd(binding.avd);}
  const state=await f.android.managedStartupState(binding,mode==='other-target'?'com.android.vending':'co.hinge.app',()=>true).catch(()=>null);
  assert.equal(Boolean(state?.hingeAnr),['hinge','full-component'].includes(mode),mode);
  assert.equal(Boolean(state?.ready),false,mode);assert.equal(Boolean(state?.systemUi),false,mode);
  if(state?.hingeAnr){assert.match(state.hingeAnr.key,/^[a-f0-9]{64}$/);assert.deepEqual(state.hingeAnr.wait,{x:50,y:692,width:620,height:96});assert.ok(f.windows()>=2);assert.ok(f.hierarchies()>0);}
  assert.equal(f.calls.filter(c=>c.args.includes('input')&&!c.args.includes('dumpsys')).length,0,mode);
 }
});
test('managed Hinge ANR Wait reserves synchronously after final boot and window checks and sends at most one input',async t=>{
 for(const mode of ['wait','different-key','system-ui-window','system-ui-title','outside-display','changed-boot','changed-final-focus','false','async','storage','cancel','binding','lost','other-phone','other-target']){
  const f=await managedHingeAnrFixture(t),binding={...managedBinding};let reservations=0,boots=0;
  const key=require('../desktop/managed-phone.cjs').knownHingeAnrWait(f.xml()).key;
  if(mode==='system-ui-window')f.setWindow(systemUiWindows('co.hinge.app/.ui.AppActivity'));
  if(mode==='system-ui-title')f.setXml(f.xml().replace("Hinge isn't responding","System UI isn't responding"));
  if(mode==='outside-display')f.setWidth(600);
  if(mode==='other-phone'){Object.assign(binding,require('../desktop/managed-phone.cjs').phones.bumble);f.android.serial=binding.serial;f.setAvd(binding.avd);}
  f.setHook(args=>{
   if(mode==='changed-boot'&&args.includes('uiautomator'))f.setBoot('ffffffff-ffff-4fff-9fff-ffffffffffff');
   if(mode==='changed-final-focus'&&args.at(-1)==='/proc/sys/kernel/random/boot_id'&&++boots===2)f.setWindow(homeWindows());
   if(args.includes('tap')){assert.equal(reservations,1);assert.deepEqual(args.slice(-3),['tap','360','740']);if(mode==='lost')throw Object.assign(Error('lost acknowledgement'),{code:1});}
  });
  const operation=f.android.waitForManagedHingeAnr(binding,mode==='other-target'?'com.android.vending':'co.hinge.app',mode==='different-key'?'f'.repeat(64):key,()=>true,()=>{
   reservations++;assert.equal(f.calls.at(-1).args.at(-1),'window');
   if(mode==='storage')throw Error('reservation save failed');if(mode==='false')return false;if(mode==='async')return Promise.resolve(true);
   if(mode==='cancel')f.android.cancelInput();if(mode==='binding')binding.bootId='ffffffff-ffff-4fff-9fff-ffffffffffff';return true;
  });
  if(['changed-boot','storage','cancel','binding','lost','other-phone','other-target'].includes(mode))await assert.rejects(operation,undefined,mode);
  else assert.equal(await operation,mode==='wait',mode);
  const inputs=f.calls.filter(c=>c.args.includes('input')&&!c.args.includes('dumpsys'));
  assert.equal(inputs.length,['wait','lost'].includes(mode)?1:0,mode);
  if(['different-key','system-ui-window','system-ui-title','outside-display','changed-boot','changed-final-focus','other-phone','other-target'].includes(mode))assert.equal(reservations,0,mode);
 }
});
test('managed Hinge and System UI Wait markers cannot authorize one another',async t=>{
 const hinge=await managedHingeAnrFixture(t),system=await managedStartupFixture(t),parser=require('../desktop/managed-phone.cjs');
 const h=parser.knownHingeAnrWait(hinge.xml()),s=parser.knownSystemUiWait(system.xml());assert.notEqual(h.key,s.key);
 const reserve=()=>assert.fail('A different dialog cannot reserve an input');
 assert.equal(await hinge.android.waitForManagedSystemUi({...managedBinding},'co.hinge.app',s.key,()=>true,reserve),false);
 assert.equal(await system.android.waitForManagedHingeAnr({...managedBinding},'co.hinge.app',h.key,()=>true,reserve),false);
 assert.equal(await hinge.android.waitForManagedHingeAnr({...managedBinding},'co.hinge.app',s.key,()=>true,reserve),false);
 assert.equal(hinge.calls.concat(system.calls).filter(c=>c.args.includes('tap')).length,0);
});
test('managed startup requires a stable boot and focused base app, leaving all dialogs untouched',async t=>{
 for(const mode of ['app','dialog','hidden','unknown','stale-window','stale-boot']){
  const f=await managedStartupFixture(t),app='co.hinge.app/.MainActivity';
  f.setWindow(homeWindows(app,mode==='dialog'?'APPLICATION_ATTACHED_DIALOG':'BASE_APPLICATION').replace(launcher+' t16',app+' t16')+
   '\n mDisplayId=0 mOwnerUid=10123 package=co.hinge.app\n mHasSurface=true isReadyForDisplay()=true\n Surface: shown=true isOnScreen=true\n isVisible='+(mode==='hidden'?'false':'true'));
  if(mode==='unknown')f.setWindow(homeWindows());
  f.setHook(args=>{
   if(mode==='stale-window'&&args.at(-1)==='window'&&f.windows()===1)f.setWindow(homeWindows());
   if(mode==='stale-boot'&&args.at(-1)==='window')f.setBoot('ffffffff-ffff-4fff-9fff-ffffffffffff');
  });
  const state=await f.android.managedStartupState({...managedBinding},'co.hinge.app',()=>true).catch(()=>({ready:false,systemUi:null}));
  assert.equal(state.ready,mode==='app',mode);assert.equal(state.systemUi,null,mode);
  assert.equal(f.calls.filter(c=>c.args.includes('input')&&!c.args.includes('dumpsys')).length,0);
 }
});
test('managed startup exposes manual attention only for a stable visible foreign base application',async t=>{
 for(const mode of ['attention','dialog','hidden','wrong-package','changed-focus','launcher','android','system-ui']){
  const f=await managedStartupFixture(t),component=mode==='launcher'?launcher:mode==='android'?'android/.Main':mode==='system-ui'?'com.android.systemui/.Main':'com.google.android.gms/.auth.LoginActivity';
  f.setWindow(homeWindows(component,mode==='dialog'?'APPLICATION_ATTACHED_DIALOG':'BASE_APPLICATION').replace(launcher+' t16',component+' t16')+
   '\n mDisplayId=0 mOwnerUid=10123 package='+ (mode==='wrong-package'?'other.app':component.split('/')[0])+
   '\n mHasSurface=true isReadyForDisplay()=true\n Surface: shown=true isOnScreen=true\n isVisible='+(mode==='hidden'?'false':'true'));
  if(mode==='changed-focus')f.setHook(args=>{if(args.at(-1)==='window'&&f.windows()===1)f.setWindow(homeWindows());});
  const state=await f.android.managedStartupState({...managedBinding},'co.hinge.app',()=>true);
  assert.equal(state.ready,false);assert.equal(state.systemUi,null);assert.equal(Boolean(state.attention),mode==='attention',mode);
  assert.equal(f.calls.filter(c=>c.args.includes('tap')||c.args.includes('keyevent')).length,0);
 }
});
test('managed startup recognizes only the visible owned System UI window and fresh exact native dialog',async t=>{
 for(const mode of ['known','target-underlying','wrong-owner','wrong-display','hidden','not-ready','not-shown','wrong-type','not-system-error','unknown-underlying','duplicate-focus','changed-token','changed-xml']){
  const f=await managedStartupFixture(t);
  if(mode==='target-underlying')f.setWindow(systemUiWindows('co.hinge.app/.MainActivity'));
  const edits={'wrong-owner':['mOwnerUid=1000','mOwnerUid=10001'],'wrong-display':['mDisplayId=0','mDisplayId=1'],
   hidden:['isVisible=true','isVisible=false'],'not-ready':['isReadyForDisplay()=true','isReadyForDisplay()=false'],
   'not-shown':['shown=true','shown=false'],'wrong-type':['ty=SYSTEM_ALERT','ty=APPLICATION_ATTACHED_DIALOG'],
   'not-system-error':['SYSTEM_ERROR','OTHER_FLAG'],'unknown-underlying':[launcher,'unknown.app/.MainActivity']};
  if(edits[mode])f.setWindow(f.window().replace(...edits[mode]));
  if(mode==='duplicate-focus')f.setWindow(f.window()+'\nmCurrentFocus=Window{aa u0 Other}');
  if(mode==='changed-xml')f.setXml(f.xml().replace('Wait','Close everything'));
  if(mode==='changed-token')f.setHook(args=>{if(args.includes('uiautomator'))f.setWindow(f.window().replaceAll('abc123','def456'));});
  const state=await f.android.managedStartupState({...managedBinding},'co.hinge.app',()=>true);
  assert.equal(state.ready,false,mode);assert.equal(Boolean(state.systemUi),['known','target-underlying'].includes(mode),mode);
  if(state.systemUi){assert.match(state.systemUi.key,/^[a-f0-9]{64}$/);assert.ok(f.hierarchies()>0);assert.ok(f.windows()>=2);}
  assert.equal(f.calls.filter(c=>c.args.includes('tap')||c.args.includes('keyevent')).length,0);
 }
});
test('managed startup refuses stale canonical binding and canceled observations before reserving input',async t=>{
 for(const mode of ['serial','avd','boot','malformed','package','input-epoch','selection','not-current']){
  const f=await managedStartupFixture(t),binding={...managedBinding};let valid=true;
  if(mode==='serial')binding.serial='emulator-5558';if(mode==='avd')binding.avd='other';
  if(mode==='boot')f.setBoot('ffffffff-ffff-4fff-9fff-ffffffffffff');if(mode==='malformed')binding.bootId='not-a-uuid';
  if(['input-epoch','selection','not-current'].includes(mode))f.setHook(args=>{if(args.includes('uiautomator')){
   if(mode==='input-epoch')f.android.cancelInput();if(mode==='selection')f.android.serial='emulator-5556';if(mode==='not-current')valid=false;
  }});
  const result=await f.android.managedStartupState(binding,mode==='package'?'other.app':'co.hinge.app',()=>valid).catch(()=>null);
  assert.ok(!result?.ready&&!result?.systemUi,mode);assert.equal(f.calls.filter(c=>c.args.includes('tap')).length,0);
 }
});
test('managed System UI Wait requires a fresh marker and synchronous reservation before one guarded input',async t=>{
 for(const mode of ['wait','different-marker','outside-display','changed-boot','changed-final-focus','unknown-window','false','async','storage','cancel','binding','lost']){
  const f=await managedStartupFixture(t),binding={...managedBinding};let reservations=0,boots=0;
  const key=require('../desktop/managed-phone.cjs').knownSystemUiWait(f.xml()).key;
  if(mode==='unknown-window')f.setWindow(homeWindows());
  if(mode==='outside-display')f.setWidth(600);
  f.setHook(args=>{
   if(mode==='changed-boot'&&args.includes('uiautomator'))f.setBoot('ffffffff-ffff-4fff-9fff-ffffffffffff');
   if(mode==='changed-final-focus'&&args.at(-1)==='/proc/sys/kernel/random/boot_id'&&++boots===2)f.setWindow(homeWindows());
   if(args.includes('tap')){
    assert.equal(reservations,1);assert.deepEqual(args.slice(-3),['tap','360','740']);
    if(mode==='lost')throw Object.assign(Error('lost acknowledgment'),{code:1});
   }
  });
  const operation=f.android.waitForManagedSystemUi(binding,'co.hinge.app',mode==='different-marker'?'f'.repeat(64):key,()=>true,()=>{
   reservations++;if(mode==='storage')throw Error('reservation save failed');
   if(mode==='false')return false;if(mode==='async')return Promise.resolve(true);
   if(mode==='cancel')f.android.cancelInput();if(mode==='binding')binding.bootId='ffffffff-ffff-4fff-9fff-ffffffffffff';
   return true;
  });
  if(['changed-boot','storage','cancel','binding','lost'].includes(mode))await assert.rejects(operation,undefined,mode);
  else assert.equal(await operation,mode==='wait',mode);
  const inputs=f.calls.filter(c=>c.args.includes('tap')||c.args.includes('keyevent')||c.args.includes('swipe'));
  assert.equal(inputs.length,['wait','lost'].includes(mode)?1:0,mode);
  if(['different-marker','outside-display','changed-boot','changed-final-focus','unknown-window'].includes(mode))assert.equal(reservations,0,mode);
 }
});
