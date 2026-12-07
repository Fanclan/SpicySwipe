const {test}=require('node:test');const assert=require('node:assert/strict');const {JSDOM}=require('jsdom');const fs=require('node:fs');const C=require('../shared/core');
async function setup(t,html,options={}){
 const dom=new JSDOM(html,{url:options.url||'https://tinder.com/app/messages/A',runScripts:'outside-only',pretendToBeVisual:true});t.after(()=>dom.window.close());
 dom.window.HTMLElement.prototype.getClientRects=function(){return [{width:10,height:10}]};
 let state=C.publicSettings(C.migrate({sidebarConsentGiven:true,hasCompletedOnboarding:true,swipeConfig:options.config||{},messagingConfig:options.messaging||{}}));const calls=[];let subscriber;
 dom.window.SSClient={rpc:async(action,data)=>{calls.push({action,data});if(options.onRpc)await options.onRpc(action,data);return state},subscribe:fn=>{subscriber=fn}};
 for(const file of ['shared/core.js','shared/session.js'])dom.window.eval(fs.readFileSync(file,'utf8'));
 if(options.wait){const Original=dom.window.SSSession;dom.window.SSSession=class extends Original {constructor(args){super({...args,wait:options.wait});options.onSession?.(this)}}}
 dom.window.eval(fs.readFileSync('content/tinder.js','utf8'));
 await dom.window.SSTinder.init();return {dom,api:dom.window.SSTinder,calls,update:patch=>{state={...state,...patch};subscriber({type:"settings",data:state})}};
}
test('inserting a draft rejects a different conversation identity',async t=>{
 const x=await setup(t,'<main><form><textarea id="chat-text-area"></textarea><button type="submit">Send</button></form></main>');
 await assert.rejects(x.api.request('insert',{text:'Hello A',conversationId:'B'}),/changed/);assert.equal(x.dom.window.document.querySelector('textarea').value,'');
});
test('send selects the composer form button, never another send control',async t=>{
 const x=await setup(t,'<button aria-label="Send" id="unrelated">Send unrelated</button><main><form><textarea id="chat-text-area"></textarea><button type="submit" id="actual">Send</button></form></main>');
 let wrong=0,right=0;x.dom.window.document.querySelector('#unrelated').onclick=()=>wrong++;
 x.dom.window.document.querySelector('#actual').onclick=e=>{e.preventDefault();right++;x.dom.window.document.querySelector('textarea').value=''};
 await x.api.request('send',{text:'Hello A',conversationId:'A'});assert.equal(wrong,0);assert.equal(right,1);
 assert.equal(x.calls.filter(c=>c.action==='record'&&c.data.kind==='message').length,1);
});
test('missing history selectors are not proof that a conversation is empty',async t=>{
 const x=await setup(t,'<main><form><textarea id="chat-text-area"></textarea></form></main>');
 assert.equal(x.api.context().emptyConversationConfirmed,false);
});
test('simultaneous send requests cannot duplicate a message',async t=>{
 const x=await setup(t,'<main><form><textarea id="chat-text-area"></textarea><button type="submit">Send</button></form></main>');let clicks=0;
 x.dom.window.document.querySelector('button').onclick=e=>{e.preventDefault();clicks++;x.dom.window.document.querySelector('textarea').value=''};
 const sends=await Promise.allSettled([x.api.request('send',{text:'Hi',conversationId:'A'}),x.api.request('send',{text:'Hi',conversationId:'A'})]);
 assert.equal(clicks,1);assert.equal(sends.filter(s=>s.status==='rejected').length,1);
});

const tick=()=>new Promise(r=>setImmediate(r));
const profile='<button aria-label="Next photo" id="outside">Unrelated</button><article data-testid="recs-card" data-user-id="person-a"><h2>Alex</h2><img src="https://example.test/1.jpg"><button aria-label="Next photo" id="photo">Next</button></article><button data-testid="gamepad-like" id="like">Like</button>';
async function swipeSetup(t,config={},options={}){
 const waits=[];const x=await setup(t,profile,{...options,url:'https://tinder.com/app/recs',config:{maxSwipes:2,delaySeconds:3,browsePhotos:true,maxPhotos:1,minPhotoSeconds:1,maxPhotoSeconds:1,likeRatio:1,...config},wait:()=>new Promise(r=>waits.push(r))});return {...x,waits};
}
test('a location reload continues the original session without repeating the previous Like',async t=>{
 const old=await swipeSetup(t,{allowBackground:true,browsePhotos:false,maxSwipes:3});
 await old.api.request('start');old.waits.shift()();await tick();
 const checkpoint=old.api.prepareLocationReload();
 assert.equal(old.api.snapshot().session.status,'paused');
 const replacement=await swipeSetup(t,{allowBackground:true,maxSwipes:40});
 let clicks=0;replacement.dom.window.document.querySelector('#like').onclick=()=>clicks++;
 replacement.api.restoreLocationReload(checkpoint);
 const restored=replacement.api.snapshot().session;
 assert.equal(restored.status,'running');assert.equal(restored.count,1);assert.equal(restored.limit,3);
 assert.equal(restored.endsAt,old.api.snapshot().session.endsAt);
 replacement.waits.shift()();await tick();
 assert.equal(clicks,0);assert.equal(replacement.api.snapshot().session.phase,'waiting for next profile');
});
test('a location reload preserves a break and completes with exactly the original budget',async t=>{
 // Waits resolve on demand, so both Session clocks must also be deterministic.
 const now=1700000000000,onSession=session=>{session.now=()=>now};
 const old=await swipeSetup(t,{allowBackground:true,browsePhotos:false,maxSwipes:2,breaksEnabled:true,breakEvery:1},{onSession});
 await old.api.request('start');old.waits.shift()();await tick();
 const checkpoint=old.api.prepareLocationReload();const replacement=await swipeSetup(t,{},{onSession});
 replacement.dom.window.document.querySelector('article').setAttribute('data-user-id','next');
 replacement.api.restoreLocationReload(checkpoint);
 assert.equal(replacement.api.snapshot().session.phase,'break');
 assert.equal(replacement.api.snapshot().session.nextActionAt,checkpoint.session.breakUntil);
 replacement.waits.shift()();await tick();replacement.waits.shift()();await tick();
 assert.equal(replacement.api.snapshot().session.status,'complete');assert.equal(replacement.api.snapshot().session.count,2);
});
test('an ended, paused, or foreground-only run cannot restart in the background after a location reload',async t=>{
 const old=await swipeSetup(t,{allowBackground:false});await old.api.request('start');
 const checkpoint=old.api.prepareLocationReload();
 const hidden=await swipeSetup(t);hidden.update({desktopHost:true,desktopVisible:false});
 hidden.api.restoreLocationReload(checkpoint);assert.equal(hidden.api.snapshot().session.status,'paused');
 const manual=await swipeSetup(t);manual.api.restoreLocationReload(old.api.prepareLocationReload());
 assert.equal(manual.api.snapshot().session.status,'paused');
 const expired=await swipeSetup(t);checkpoint.session.endsAt=Date.now()-1000;expired.api.restoreLocationReload(checkpoint);
 assert.equal(expired.api.snapshot().session.status,'complete');assert.equal(expired.api.snapshot().session.completionReason,'time');
 await old.api.request('stop');assert.equal(old.api.prepareLocationReload(),null);
});
test('photo review uses only controls in the current card and rejects an unchanged card after swiping',async t=>{
 const x=await swipeSetup(t);let photo=0,outside=0,likes=0;const d=x.dom.window.document;
 d.querySelector('#outside').onclick=()=>outside++;d.querySelector('#photo').onclick=()=>{photo++;d.querySelector('img').src='https://example.test/2.jpg'};d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(photo,1);assert.equal(likes,0);assert.equal(outside,0);
 x.waits.shift()();await tick();assert.equal(likes,1);x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(x.api.snapshot().session.phase,'waiting for next profile');
});
test('stop during photo dwell prevents the later swipe',async t=>{
 const x=await swipeSetup(t);let likes=0;x.dom.window.document.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(x.api.snapshot().session.phase,'photos');await x.api.request('stop');x.waits.shift()();await tick();assert.equal(likes,0);assert.equal(x.api.snapshot().session.count,0);
});
test('a replacement profile during photo dwell is never swiped',async t=>{
 const x=await swipeSetup(t);let likes=0;x.dom.window.document.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();x.dom.window.document.querySelector('article').dataset.userId='person-b';x.waits.shift()();await tick();assert.equal(likes,0);assert.equal(x.api.snapshot().session.status,'error');
});
test('a blocking dialog prevents photo and swipe actions',async t=>{
 const x=await swipeSetup(t);let clicks=0;for(const b of x.dom.window.document.querySelectorAll('button'))b.onclick=()=>clicks++;
 x.dom.window.document.body.insertAdjacentHTML('beforeend','<div role="dialog">Out of likes</div>');await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,0);assert.equal(x.api.snapshot().session.status,'error');
});
test('hidden tabs run only when background operation is explicitly enabled',async t=>{
 for(const allowBackground of [false,true]){
  const x=await swipeSetup(t,{allowBackground,browsePhotos:false,maxSwipes:1});Object.defineProperty(x.dom.window.document,'hidden',{value:true,configurable:true});let clicks=0;x.dom.window.document.querySelector('#like').onclick=()=>clicks++;
  await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,allowBackground?1:0);
 }
});
test('changing gallery images after an ignored swipe cannot bypass the duplicate-profile guard',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false});let likes=0;x.dom.window.document.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(likes,1);
 x.dom.window.document.querySelector('img').src='https://example.test/another-photo.jpg';x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(x.api.snapshot().session.phase,'waiting for next profile');
});
test('profile scrolling stays inside the card and returns before swiping',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false,scrollProfile:true,maxSwipes:1});const card=x.dom.window.document.querySelector('article');Object.defineProperties(card,{scrollHeight:{value:1000},clientHeight:{value:200}});let clicks=0;x.dom.window.document.querySelector('#like').onclick=()=>{assert.equal(card.scrollTop,0);clicks++};
 await x.api.request('start');x.waits.shift()();await tick();assert.ok(card.scrollTop>0);assert.equal(x.api.snapshot().session.phase,'reading');assert.equal(clicks,0);x.waits.shift()();await tick();assert.equal(clicks,1);assert.equal(card.scrollTop,0);
});

const liveCard=(name,age,active)=>`<div data-keyboard-gamepad="true" aria-hidden="${!active}" ${active?'':'inert'}><div aria-label="${name}'s photos"><button aria-label="Next Photo">Next</button></div><button><span class="activity">Recently Active</span><span itemprop="name">${name}</span><span itemprop="age">${age}</span><span class="bio">About me</span></button></div>`;
async function stackSetup(t){
 const waits=[];
 const x=await setup(t,`<div class="recsCardboard__cardsContainer"><div class="recsCardboard__cards">${liveCard('Taylor',28,false)}${liveCard('Alex',25,true)}</div></div><button data-testid="gamepad-like" id="like">Like</button>`,{url:'https://tinder.com/app/recs',config:{maxSwipes:2,delaySeconds:3,browsePhotos:true,maxPhotos:1,minPhotoSeconds:1,maxPhotoSeconds:1,likeRatio:1},wait:()=>new Promise(r=>waits.push(r))});
 return {...x,waits};
}
test('current Tinder stack reviews only the active card and ignores changing details',async t=>{
 const x=await stackSetup(t),d=x.dom.window.document;let hiddenPhotos=0,photos=0,likes=0;
 d.querySelector('[inert] button').onclick=()=>hiddenPhotos++;
 d.querySelector('[aria-hidden="false"] button').onclick=()=>photos++;
 d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();
 assert.equal(photos,1);assert.equal(hiddenPhotos,0);assert.equal(likes,0);
 d.querySelector('[aria-hidden="false"] .activity').textContent='Active now';
 d.querySelector('[aria-hidden="false"] .bio').textContent='A newly loaded detail';
 d.querySelector('[inert] [itemprop="name"]').textContent='Someone else';
 x.waits.shift()();await tick();assert.equal(likes,1);
 d.querySelector('[aria-hidden="false"] .bio').textContent='Another photo caption';
 x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(x.api.snapshot().session.phase,'waiting for next profile');
});
test('a redraw of the same identified card continues review using its new controls',async t=>{
 const x=await swipeSetup(t,{maxPhotos:2,maxSwipes:1});const d=x.dom.window.document;let photos=0,likes=0;
 x.dom.window.Math.random=()=>0.9;
 d.querySelector('#photo').onclick=()=>{photos++;const old=d.querySelector('article'),replacement=old.cloneNode(true);replacement.querySelector('#photo').onclick=()=>photos++;old.replaceWith(replacement)};
 d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(photos,1);
 x.waits.shift()();await tick();assert.equal(photos,2);
 x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(x.api.snapshot().session.status,'complete');
});
test('an active-card switch is rejected even if the old card stays in the stack',async t=>{
 const x=await stackSetup(t),d=x.dom.window.document;let likes=0;d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();
 const active=d.querySelector('[aria-hidden="false"]'),queued=d.querySelector('[inert]');
 active.setAttribute('aria-hidden','true');active.setAttribute('inert','');queued.removeAttribute('inert');queued.setAttribute('aria-hidden','false');
 x.waits.shift()();await tick();assert.equal(likes,0);assert.match(x.api.snapshot().session.error,/changed during review/);
});
test('cards without stable identity cannot trigger a swipe',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false});const d=x.dom.window.document;let likes=0;
 d.querySelector('article').removeAttribute('data-user-id');d.querySelector('h2').remove();d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(likes,0);assert.equal(x.api.snapshot().session.status,'error');
});
test('semantic name and age survive a card redraw without an exposed user ID',async t=>{
 const x=await stackSetup(t),d=x.dom.window.document;let likes=0;d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();
 const card=d.querySelector('[aria-hidden="false"]'),replacement=card.cloneNode(true);replacement.querySelector('.bio').textContent='New photo caption';card.replaceWith(replacement);
 x.waits.shift()();await tick();assert.equal(likes,1);
});
test('switching to a queued card with the same name and age still stops review',async t=>{
 const x=await stackSetup(t),d=x.dom.window.document;let likes=0;d.querySelector('#like').onclick=()=>likes++;
 const active=d.querySelector('[aria-hidden="false"]'),queued=d.querySelector('[inert]');
 queued.querySelector('[itemprop="name"]').textContent='Alex';queued.querySelector('[itemprop="age"]').textContent='25';
 await x.api.request('start');x.waits.shift()();await tick();
 active.setAttribute('aria-hidden','true');active.setAttribute('inert','');queued.removeAttribute('inert');queued.setAttribute('aria-hidden','false');
 x.waits.shift()();await tick();assert.equal(likes,0);assert.match(x.api.snapshot().session.error,/changed during review/);
});

function upgradePrompt(d,{title='Upgrade Your Like!',disabled=false}={}){
 const dialog=d.createElement('div');dialog.setAttribute('role','dialog');
 dialog.innerHTML=`<h2>${title}</h2><p>You just liked a popular profile.</p><button id="super-like">Send Super Like</button><button id="no-thanks" ${disabled?'disabled':''}><span>No Thanks</span></button>`;
 d.body.append(dialog);return dialog;
}
test('declines the like-upgrade offer before reviewing the next profile',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let likes=0,declines=0,upgrades=0;
 d.querySelector('#like').onclick=()=>{likes++;if(likes===1){const dialog=upgradePrompt(d);dialog.querySelector('#super-like').onclick=()=>upgrades++;dialog.querySelector('#no-thanks').onclick=()=>{declines++;dialog.remove();d.querySelector('article').dataset.userId='person-b'}}};
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(likes,1);
 x.waits.shift()();await tick();assert.equal(declines,1);assert.equal(likes,1);
 x.waits.shift()();await tick();assert.equal(likes,2);assert.equal(upgrades,0);assert.equal(x.api.snapshot().session.count,2);
});
test('a like-upgrade prompt during photo review is dismissed without changing the reviewed person',async t=>{
 const x=await swipeSetup(t,{maxSwipes:1}),d=x.dom.window.document;let likes=0,declines=0;
 d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();
 const dialog=upgradePrompt(d);dialog.querySelector('#no-thanks').onclick=()=>{declines++;dialog.remove()};
 x.waits.shift()();await tick();assert.equal(declines,1);assert.equal(likes,0);
 x.waits.shift()();await tick();assert.equal(likes,1);
});
test('unrecognized dialogs and disabled decline controls remain blocking',async t=>{
 for(const options of [{title:'Enable notifications'},{disabled:true}]){
  const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let clicks=0;
  const dialog=upgradePrompt(d,options);for(const b of d.querySelectorAll('button'))b.onclick=()=>clicks++;
  await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,0);assert.equal(x.api.snapshot().session.status,'error');assert.ok(dialog.isConnected);
 }
});
test('a stuck upgrade dialog is clicked once and stops the session without a swipe',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let likes=0,declines=0;
 const dialog=upgradePrompt(d);dialog.querySelector('#no-thanks').onclick=()=>declines++;d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(declines,1);
 for(let i=0;i<40&&x.api.snapshot().session.status==='running';i++){assert.ok(x.waits.length);x.waits.shift()();await tick()}
 assert.equal(declines,1);assert.equal(likes,0);assert.equal(x.api.snapshot().session.status,'error');
});
test('stopping while an upgrade dialog closes prevents the next swipe',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let likes=0,declines=0;
 const dialog=upgradePrompt(d);dialog.querySelector('#no-thanks').onclick=()=>{declines++;dialog.remove()};d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(declines,1);
 await x.api.request('stop');x.waits.shift()();await tick();assert.equal(likes,0);assert.equal(x.api.snapshot().session.count,0);
});
test('declining an upgrade cannot bypass the identity check during review',async t=>{
 const x=await swipeSetup(t),d=x.dom.window.document;let likes=0;d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();
 const dialog=upgradePrompt(d);dialog.querySelector('#no-thanks').onclick=()=>{dialog.remove();d.querySelector('article').dataset.userId='person-b'};
 x.waits.shift()();await tick();x.waits.shift()();await tick();assert.equal(likes,0);assert.match(x.api.snapshot().session.error,/changed during review/);
});

function homeScreenPrompt(d,title='Add Tinder to your Home Screen'){
 const dialog=d.createElement('div');dialog.setAttribute('role','dialog');
 dialog.innerHTML=`<h2>${title}</h2><p>Get Tinder easily and quickly by adding it to your Home Screen</p><button id="add-home">Add</button><button id="decline-home"><span>Not interested</span></button>`;
 d.body.append(dialog);return dialog;
}
test('declines the home-screen offer using only its own Not interested button',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:1}),d=x.dom.window.document;let likes=0,declines=0,adds=0,outside=0;
 const unrelated=d.createElement('button');unrelated.textContent='Not interested';unrelated.onclick=()=>outside++;d.body.prepend(unrelated);
 const dialog=homeScreenPrompt(d,'Add Tinder to your\n Home Screen');dialog.querySelector('#add-home').onclick=()=>adds++;
 dialog.querySelector('#decline-home').onclick=()=>{declines++;dialog.remove()};d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(declines,1);assert.equal(likes,0);
 x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(adds,0);assert.equal(outside,0);assert.equal(x.api.snapshot().session.count,1);
});
test('Not interested in an unrelated dialog is never auto-clicked',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let clicks=0;
 homeScreenPrompt(d,'Try a different feature');for(const b of d.querySelectorAll('button'))b.onclick=()=>clicks++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,0);assert.equal(x.api.snapshot().session.status,'error');
});
test('home-screen offers with unavailable or missing controls stay blocking',async t=>{
 for(const state of ['disabled','aria-disabled','missing-add']){
  const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let clicks=0;const dialog=homeScreenPrompt(d);
  if(state==='missing-add')dialog.querySelector('#add-home').remove();else dialog.querySelector('#decline-home').setAttribute(state,'true');
  for(const b of d.querySelectorAll('button'))b.onclick=()=>clicks++;
  await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,0);assert.equal(x.api.snapshot().session.status,'error');
 }
});

test('a slow dialog dismissal continues polling without another click or an early swipe',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:1}),d=x.dom.window.document;let declines=0,likes=0;
 const dialog=homeScreenPrompt(d);dialog.querySelector('#decline-home').onclick=()=>declines++;d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(declines,1);
 for(let i=0;i<5;i++){x.waits.shift()();await tick();assert.equal(x.api.snapshot().session.status,'running');assert.equal(likes,0)}
 dialog.remove();x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(declines,1);
});
test('CSS-hidden dialog remnants do not block the next swipe',async t=>{
 for(const hide of ['visibility','display','ancestor']){
  const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:1}),d=x.dom.window.document;let likes=0;
  const dialog=homeScreenPrompt(d);dialog.querySelector('#decline-home').onclick=()=>{
   if(hide==='ancestor'){const wrapper=d.createElement('div');dialog.replaceWith(wrapper);wrapper.append(dialog);wrapper.style.visibility='hidden'}
   else dialog.style[hide]=hide==='display'?'none':'hidden';
  };d.querySelector('#like').onclick=()=>likes++;
  await x.api.request('start');x.waits.shift()();await tick();x.waits.shift()();await tick();assert.equal(likes,1);assert.ok(dialog.isConnected);
 }
});
test('a different visible dialog after dismissal still blocks swiping',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let likes=0;
 const dialog=homeScreenPrompt(d);dialog.querySelector('#decline-home').onclick=()=>{dialog.remove();upgradePrompt(d,{title:'Out of likes'})};d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();
 for(let i=0;i<40&&x.api.snapshot().session.status==='running';i++){assert.ok(x.waits.length);x.waits.shift()();await tick()}
 assert.equal(likes,0);assert.equal(x.api.snapshot().session.status,'error');
});

function matchPrompt(d){
 const overlay=d.createElement('section');overlay.innerHTML='<div class="Bg($its-a-match-gradient)"></div><div><h1>You matched with Alex</h1><textarea placeholder="Say something nice!"></textarea><button aria-label="Send message">Send</button><button aria-label="Wave">👋</button></div><div><button title="Back to Tinder"><span class="Hidden">Close</span></button></div><div role="dialog" aria-modal="true" style="visibility:hidden">Hidden sheet</div>';
 d.body.append(overlay);return overlay;
}
async function matchSetup(t,messaging={}){
 const waits=[];const x=await setup(t,profile,{url:'https://tinder.com/app/recs',messaging,config:{maxSwipes:1,browsePhotos:false,likeRatio:1,delaySeconds:3},wait:()=>new Promise(r=>waits.push(r))});
 return {...x,waits};
}
test('closes an unmarked match overlay when automatic messaging is off',async t=>{
 const x=await matchSetup(t),d=x.dom.window.document;let closed=0,likes=0,messages=0;
 const overlay=matchPrompt(d);overlay.querySelector('[title="Back to Tinder"]').onclick=()=>{closed++;overlay.remove()};
 for(const b of overlay.querySelectorAll('[aria-label]'))b.onclick=()=>messages++;
 d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(closed,1);assert.equal(likes,0);
 x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(messages,0);assert.equal(x.api.snapshot().session.count,1);
});
test('match overlays remain open when automatic drafting or sending is enabled',async t=>{
 for(const messaging of [{autoMessageOnMatch:true},{autoSend:true},{autoMessageOnMatch:true,autoSend:true}]){
  const x=await matchSetup(t,messaging),d=x.dom.window.document;let clicks=0;const overlay=matchPrompt(d);
  for(const b of d.querySelectorAll('button'))b.onclick=()=>clicks++;
  await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,0);assert.ok(overlay.isConnected);assert.equal(x.api.snapshot().session.status,'error');
 }
});
test('a match with an unsent message is preserved',async t=>{
 const x=await matchSetup(t),d=x.dom.window.document;let clicks=0;const overlay=matchPrompt(d);overlay.querySelector('textarea').value='Hi Alex';
 for(const b of d.querySelectorAll('button'))b.onclick=()=>clicks++;
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(clicks,0);assert.equal(overlay.querySelector('textarea').value,'Hi Alex');assert.equal(x.api.snapshot().session.status,'error');
});
test('a match overlay without an available close control blocks swiping',async t=>{
 for(const disabled of [false,true]){
  const x=await matchSetup(t),d=x.dom.window.document;let likes=0;const overlay=matchPrompt(d),close=overlay.querySelector('[title]');
  if(disabled)close.disabled=true;else close.remove();d.querySelector('#like').onclick=()=>likes++;
  await x.api.request('start');x.waits.shift()();await tick();assert.equal(likes,0);assert.equal(x.api.snapshot().session.status,'error');
 }
});

test('desktop platform inactivity preserves paused session deadline and blocks controls',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false});let clicks=0;x.dom.window.document.querySelector('#like').onclick=()=>clicks++;
 await x.api.request('start');const before=x.api.snapshot().session;
 x.update({desktopActive:false});const paused=x.api.snapshot().session;
 assert.equal(paused.status,'paused');assert.equal(paused.endsAt,before.endsAt);assert.equal(paused.count,before.count);
 await assert.rejects(x.api.request('start'),/active Tinder/);
 x.waits.shift()();await tick();assert.equal(clicks,0);
 x.update({desktopActive:true});assert.equal(x.api.snapshot().session.status,'paused');
 await x.api.request('start');assert.equal(x.api.snapshot().session.endsAt,before.endsAt);
});

test('desktop child view hiding does not pause Tinder while its host remains visible',async t=>{
 const x=await swipeSetup(t);x.update({desktopHost:true,desktopVisible:true,desktopActive:true});
 Object.defineProperty(x.dom.window.document,'hidden',{value:true,configurable:true});x.dom.window.document.dispatchEvent(new x.dom.window.Event('visibilitychange'));
 await x.api.request('start');await tick();assert.equal(x.api.snapshot().session.status,'running');
 x.update({desktopHost:true,desktopVisible:false});assert.equal(x.api.snapshot().session.status,'paused');await x.api.request('stop');
});


test('a temporarily absent initial card is awaited before any Like',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:1}),d=x.dom.window.document,card=d.querySelector('article');let likes=0;d.querySelector('#like').onclick=()=>likes++;
 card.remove();await x.api.request('start');x.waits.shift()();await tick();assert.equal(x.api.snapshot().session.status,'running');assert.equal(likes,0);
 d.body.append(card);x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(x.api.snapshot().session.count,1);
});
test('a persistently absent initial card waits for profiles without counting',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;let likes=0;d.querySelector('#like').onclick=()=>likes++;d.querySelector('article').remove();
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(x.api.snapshot().session.status,'running');
 for(let i=0;i<25&&x.api.snapshot().session.status==='running'&&x.api.snapshot().session.phase!=='waiting for profiles';i++){assert.ok(x.waits.length);x.waits.shift()();await tick()}
 assert.equal(x.api.snapshot().session.status,'running');assert.equal(x.api.snapshot().session.phase,'waiting for profiles');assert.equal(x.api.snapshot().session.count,0);assert.equal(x.api.snapshot().session.error,'');assert.equal(likes,0);await x.api.request('stop');
});
test('stop or a new blocking dialog during card loading prevents Likes',async t=>{
 for(const mode of ['stop','dialog']){
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document,card=d.querySelector('article');let likes=0;d.querySelector('#like').onclick=()=>likes++;card.remove();
 await x.api.request('start');x.waits.shift()();await tick();assert.equal(x.api.snapshot().session.status,'running');
 d.body.append(card);if(mode==='stop')await x.api.request('stop');else d.body.insertAdjacentHTML('beforeend','<div role="dialog">Account requires attention</div>');
 x.waits.shift()();await tick();assert.equal(likes,0);assert.equal(x.api.snapshot().session.status,mode==='stop'?'idle':'error');
 }
});

test('Tinder resumes when a profile appears after an empty-queue wait without renewing the deadline',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:2}),d=x.dom.window.document,card=d.querySelector('article');let likes=0;d.querySelector('#like').onclick=()=>likes++;card.remove();await x.api.request('start');const deadline=x.api.snapshot().session.endsAt;
 for(let i=0;i<22&&x.api.snapshot().session.phase!=='waiting for profiles';i++){x.waits.shift()();await tick()}
 assert.equal(x.api.snapshot().session.phase,'waiting for profiles');assert.equal(x.api.snapshot().session.count,0);d.body.append(card);x.waits.shift()();await tick();x.waits.shift()();await tick();assert.equal(likes,1);assert.equal(x.api.snapshot().session.count,1);assert.equal(x.api.snapshot().session.endsAt,deadline);await x.api.request('stop');
});

test('hosted Tinder refreshes a persistently empty Discover and retains the cooldown across reloads',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:5}),d=x.dom.window.document;
 let now=Date.now();x.dom.window.Date.now=()=>now;
 const refreshes=[];x.dom.window.SSClient.refreshEmpty=runId=>refreshes.push(runId);
 d.querySelector('article').remove();await x.api.request('start');
 async function untilWaiting(fixture){
  for(let i=0;i<30;i++){fixture.waits.shift()();await tick();if(fixture.api.snapshot().session.phase==='waiting for profiles')return;}
  assert.fail('empty feed did not schedule its next check');
 }
 await untilWaiting(x);assert.deepEqual(refreshes,[]);
 now+=300001;await untilWaiting(x);assert.equal(refreshes.length,1);
 const checkpoint=x.api.prepareEmptyRefresh(refreshes[0]);assert.equal(checkpoint.session.count,0);
 assert.equal(checkpoint.session.status,'running');assert.equal(x.api.prepareEmptyRefresh('stale-run'),null);
 const replacement=await swipeSetup(t,{browsePhotos:false});replacement.dom.window.Date.now=()=>now;
 replacement.dom.window.SSClient.refreshEmpty=runId=>refreshes.push(runId);
 const card=replacement.dom.window.document.querySelector('article');card.remove();
 replacement.api.restoreLocationReload(checkpoint);await untilWaiting(replacement);assert.equal(refreshes.length,1);
 replacement.dom.window.document.body.append(card);assert.equal(replacement.api.prepareEmptyRefresh(refreshes[0]),null);
 replacement.waits.shift()();await tick();replacement.waits.shift()();await tick();
 assert.equal(replacement.api.snapshot().session.count,1);await replacement.api.request('stop');await x.api.request('stop');
});

async function step(fixture,times=1){
 for(let i=0;i<times;i++){assert.ok(fixture.waits.length);fixture.waits.shift()();await tick()}
}

async function unchangedFixture(t){
 const x=await swipeSetup(t,{browsePhotos:false,maxSwipes:2,sessionMinutes:null});
 const {document:d}=x.dom.window;
 let now=Date.now(),likes=0;
 const requests=[];
 x.dom.window.Date.now=()=>now;
 x.dom.window.SSClient.refreshEmpty=runId=>requests.push(runId);
 d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');
 const run=x.api.snapshot().session;
 await step(x,2);
 assert.equal(x.api.snapshot().session.phase,'waiting for next profile');
 return {...x,d,run,requests,likes:()=>likes,advance:ms=>{now+=ms}};
}

test('a repeated card waits, then the next identified profile completes the original budget',async t=>{
 const x=await unchangedFixture(t);
 assert.equal(x.api.snapshot().session.count,1);
 await step(x,2);assert.equal(x.likes(),1);assert.deepEqual(x.requests,[]);
 x.d.querySelector('article').dataset.userId='person-b';
 await step(x,2);
 const session=x.api.snapshot().session;
 assert.equal(x.likes(),2);assert.equal(session.count,2);assert.equal(session.status,'complete');
 assert.equal(session.completionReason,'limit');assert.equal(session.runId,x.run.runId);assert.equal(session.endsAt,null);
});

test('a guarded repeated-card refresh retains the previous Like, cooldown and run in the new document',async t=>{
 const x=await unchangedFixture(t);
 x.advance(300001);await step(x,2);
 assert.deepEqual(x.requests,[x.run.runId]);assert.equal(x.likes(),1);
 assert.equal(x.api.prepareEmptyRefresh('wrong-run'),null);
 const saved=x.api.prepareEmptyRefresh(x.run.runId);
 assert.ok(saved);assert.equal(saved.session.count,1);assert.equal(saved.session.runId,x.run.runId);
 assert.equal(x.api.prepareEmptyRefresh(x.run.runId),null);
 const next=await swipeSetup(t);
 next.dom.window.Date.now=()=>saved.nextFeedRefreshAt-300000;
 next.dom.window.SSClient.refreshEmpty=id=>x.requests.push(id);
 let clicks=0;next.dom.window.document.querySelector('#like').onclick=()=>clicks++;
 next.api.restoreLocationReload(saved);await step(next);
 assert.equal(next.api.snapshot().session.phase,'waiting for next profile');assert.equal(clicks,0);
 assert.deepEqual(x.requests,[x.run.runId]);
 next.dom.window.document.querySelector('article').dataset.userId='person-b';
 await step(next,2);
 assert.equal(clicks,1);assert.equal(next.api.snapshot().session.count,2);
 assert.equal(next.api.snapshot().session.runId,x.run.runId);assert.equal(next.api.snapshot().session.status,'complete');
});

test('a delayed repeated-card refresh cannot act on a different screen, card, or run state',async t=>{
 for(const change of ['new card','redraw','no card','dialog','draft','navigation','pause/resume','next review due']){
  const x=await unchangedFixture(t),card=x.d.querySelector('article');
  x.advance(300001);await step(x,2);
  assert.deepEqual(x.requests,[x.run.runId]);
  if(change==='new card')card.dataset.userId='person-b';
  if(change==='redraw')card.replaceWith(card.cloneNode(true));
  if(change==='no card')card.remove();
  if(change==='dialog')x.d.body.insertAdjacentHTML('beforeend','<div role="dialog">Attention</div>');
  if(change==='draft')x.d.body.insertAdjacentHTML('beforeend','<textarea>Unsent</textarea>');
  if(change==='navigation')x.dom.window.history.pushState({},'', '/app/messages');
  if(change==='pause/resume'){await x.api.request('pause');await x.api.request('start')}
  if(change==='next review due')await step(x);
  assert.equal(x.api.prepareEmptyRefresh(x.run.runId),null,change);
  assert.equal(x.likes(),1,change);
 }
});

test('a name-only duplicate can wait for a different profile without reloading a weak identity',async t=>{
 const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document;
 d.querySelector('article').removeAttribute('data-user-id');
 let now=Date.now(),likes=0;const requests=[];
 x.dom.window.Date.now=()=>now;x.dom.window.SSClient.refreshEmpty=id=>requests.push(id);
 d.querySelector('#like').onclick=()=>likes++;
 await x.api.request('start');await step(x,2);now+=300001;await step(x,2);
 assert.equal(x.api.snapshot().session.phase,'waiting for next profile');
 assert.deepEqual(requests,[]);assert.equal(likes,1);
});

test('partially loaded identity fields cannot turn a previously seen card into a distinct profile',async t=>{
 for(const variant of ['missing id','missing age','missing name and age']){
  const x=await swipeSetup(t,{browsePhotos:false}),d=x.dom.window.document,card=d.querySelector('article');
  if(variant!=='missing id'){
   card.removeAttribute('data-user-id');
   card.insertAdjacentHTML('beforeend','<span itemprop="age">25</span>');
  }
  let clicks=0;d.querySelector('#like').onclick=()=>clicks++;
  await x.api.request('start');await step(x,2);
  if(variant==='missing id')card.removeAttribute('data-user-id');
  else{
   card.querySelector('[itemprop="age"]').remove();
   if(variant==='missing name and age')card.querySelector('h2').remove();
  }
  await step(x,2);
  assert.equal(x.api.snapshot().session.phase,'waiting for next profile',variant);assert.equal(clicks,1,variant);
  if(variant==='missing id')card.dataset.userId='person-b';
  else card.innerHTML='<h2>Jamie</h2><span itemprop="age">26</span>';
  await step(x,2);
  assert.equal(x.api.snapshot().session.status,'complete',variant);assert.equal(clicks,2,variant);
 }
});

const recoveryConfig={maxSwipes:750,allowBackground:true,sessionMinutes:null,likeRatio:1,browsePhotos:false};
const idleGuard={previousStatus:'idle',previousRunId:null,previousCount:0,maxSwipes:750};
const guardedStart=(fixture,guard)=>fixture.api.request('start',{budgetGuard:guard});

test('a stale saved cap cannot open an oversized Tinder successor',async t=>{
 const x=await swipeSetup(t,{...recoveryConfig,maxSwipes:1000});
 const before=x.api.snapshot().session;
 await assert.rejects(guardedStart(x,idleGuard),/settings/i);
 assert.deepEqual(x.api.snapshot().session,before);
 assert.equal(x.calls.filter(c=>c.data?.kind==='session').length,0);
});

test('malformed and partial Tinder budget guards preserve the idle session',async t=>{
 const x=await swipeSetup(t,recoveryConfig),before=x.api.snapshot().session;
 const malformed=[null,{},[],false,'750',
  {...idleGuard,previousRunId:undefined},{...idleGuard,previousRunId:''},{...idleGuard,previousStatus:'paused'},
  {...idleGuard,previousCount:'0'},{...idleGuard,previousCount:1},{...idleGuard,previousRunId:'a'.repeat(32)},
  {...idleGuard,maxSwipes:'750'},{...idleGuard,maxSwipes:0},{...idleGuard,maxSwipes:2.4},{...idleGuard,maxSwipes:10001},
  {...idleGuard,allowPossibleRepeat:1},{...idleGuard,wrongField:true},
  {previousStatus:'idle',previousCount:0,maxSwipes:750}];
 for(const guard of malformed)await assert.rejects(guardedStart(x,guard),/guard|predecessor/i);
 for(const malformedData of [null,[],idleGuard,{budgetGuard:idleGuard,maxSwipes:1000}])
  await assert.rejects(x.api.request('start',malformedData),/guard/i);
 assert.deepEqual(x.api.snapshot().session,before);
});

test('a guarded Tinder successor needs the full saved swipe and messaging scope',async t=>{
 for(const patch of [{sessionMinutes:60},{likeRatio:.8},{allowBackground:false},{autoSend:true},{autoMessageOnMatch:true}]){
  const x=await swipeSetup(t,{...recoveryConfig,...patch},{messaging:patch}),before=x.api.snapshot().session;
  await assert.rejects(guardedStart(x,idleGuard),/settings/i);assert.deepEqual(x.api.snapshot().session,before);
 }
});

test('guarded Tinder Start requires an identified, ordinary Discover card with a working Like and no open composer',async t=>{
 for(const mode of ['unknown card','name only','no Like','disabled Like','hidden Like','second Like','second card','native dialog','dialog','draft','textbox','explore']){
  const x=await swipeSetup(t,recoveryConfig),d=x.dom.window.document;
  if(mode==='unknown card')d.querySelector('article').remove();
  if(mode==='name only')d.querySelector('article').removeAttribute('data-user-id');
  if(mode==='no Like')d.querySelector('#like').remove();
  if(mode==='disabled Like')d.querySelector('#like').setAttribute('aria-disabled','true');
  if(mode==='hidden Like')d.querySelector('#like').style.visibility='hidden';
  if(mode==='second Like')d.body.append(d.querySelector('#like').cloneNode(true));
  if(mode==='second card')d.body.append(d.querySelector('article').cloneNode(true));
  if(mode==='native dialog')d.body.insertAdjacentHTML('beforeend','<dialog open>Attention required</dialog>');
  if(mode==='dialog')upgradePrompt(d);
  if(mode==='draft')d.body.insertAdjacentHTML('beforeend','<textarea hidden>unsent</textarea>');
  if(mode==='textbox')d.body.insertAdjacentHTML('beforeend','<div role="textbox" contenteditable="plaintext-only"></div>');
  if(mode==='explore')x.dom.window.history.pushState({},'', '/app/explore');
  const before=x.api.snapshot().session;
  await assert.rejects(guardedStart(x,idleGuard),/Discover/i,mode);assert.deepEqual(x.api.snapshot().session,before);
 }
});

test('concurrent guarded requests create exactly one run with the requested cap and no deadline',async t=>{
 const x=await swipeSetup(t,recoveryConfig);
 const ctx=await x.api.request('context');assert.equal(ctx.capabilities?.budgetGuard,1);
 const results=await Promise.allSettled([guardedStart(x,idleGuard),guardedStart(x,idleGuard)]);
 assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');
 const accepted=results[0].value.session;
 assert.equal(accepted.status,'running');assert.match(accepted.runId,/^[a-f0-9]{32}$/);
 assert.equal(accepted.count,0);assert.equal(accepted.limit,750);assert.equal(accepted.endsAt,null);
 assert.deepEqual(x.api.snapshot().session,accepted);
 assert.deepEqual(x.calls.filter(c=>c.action==='record').map(c=>c.data.kind),['session']);
 await x.api.request('stop');
 await assert.rejects(guardedStart(x,idleGuard),/predecessor/i);
});

test('only an exact duplicate-card error with explicit repeat consent permits a capped direct successor',async t=>{
 const duplicate='The profile has not changed. Check Tinder before continuing.';
 for(const detail of [duplicate,'No available swipe control']){
  let engine;const x=await swipeSetup(t,{...recoveryConfig,maxSwipes:3},{onSession:s=>{engine=s}});
  await x.api.request('start');await step(x);
  const normal=engine.act;engine.act=async()=>{throw Error(detail)};await step(x);engine.act=normal;
  const before=x.api.snapshot().session;assert.equal(before.count,1);assert.equal(before.status,'error');
  x.update({swipeConfig:{...recoveryConfig,maxSwipes:2}});
  const guard={previousStatus:'error',previousRunId:before.runId,previousCount:1,maxSwipes:2,allowPossibleRepeat:true};
  for(const invalid of [{...guard,previousCount:0},{...guard,previousRunId:'b'.repeat(32)},
    {...guard,allowPossibleRepeat:false},{...guard,allowPossibleRepeat:undefined}]){
   await assert.rejects(guardedStart(x,invalid),/predecessor|guard/i);assert.deepEqual(x.api.snapshot().session,before);
  }
  x.update({swipeConfig:{...recoveryConfig,maxSwipes:3}});
  await assert.rejects(guardedStart(x,{...guard,maxSwipes:3}),/predecessor|budget/i);
  x.update({swipeConfig:{...recoveryConfig,maxSwipes:2}});
  if(detail!==duplicate){await assert.rejects(guardedStart(x,guard),/predecessor/i);assert.deepEqual(x.api.snapshot().session,before);continue}
  const next=(await guardedStart(x,guard)).session;
  assert.equal(next.status,'running');assert.equal(next.limit,2);assert.equal(next.endsAt,null);assert.notEqual(next.runId,before.runId);
  await assert.rejects(guardedStart(x,guard),/predecessor/i);
 }
});

test('budget readiness reads the actual Discover and settings without spending the single guarded Start',async t=>{
 const x=await swipeSetup(t,recoveryConfig),d=x.dom.window.document,before=x.api.snapshot().session;
 const ready=()=>x.api.request('context',{budgetGuard:idleGuard});
 assert.equal((await ready()).guardedStartReady,true);
 const dialog=upgradePrompt(d);assert.equal((await ready()).guardedStartReady,false);
 assert.ok(dialog.isConnected);dialog.remove();assert.equal((await ready()).guardedStartReady,true);
 x.update({swipeConfig:{...recoveryConfig,maxSwipes:1000}});
 assert.equal((await ready()).guardedStartReady,false);
 await assert.rejects(guardedStart(x,idleGuard),/settings/i);
 assert.deepEqual(x.api.snapshot().session,before);
 assert.equal(x.calls.filter(c=>c.action==='record').length,0);
 x.update({swipeConfig:recoveryConfig,sidebarConsentGiven:false});
 assert.equal((await ready()).guardedStartReady,false);
});

test('a guarded Tinder acknowledgement cannot bind a replacement run created while recording activity',async t=>{
 let release;const wait=new Promise(resolve=>{release=resolve});let count=0;
 const x=await swipeSetup(t,recoveryConfig,{onRpc:async(action,data)=>{
  if(action==='record'&&data.kind==='session'&&++count===1)await wait;
 }});
 const pending=guardedStart(x,idleGuard),original=x.api.snapshot().session.runId;
 await x.api.request('stop');const other=(await x.api.request('start')).session;
 assert.notEqual(other.runId,original);release();
 await assert.rejects(pending,/successor changed/i);
 assert.equal(x.api.snapshot().session.runId,other.runId);
});

test('resuming a capped successor requires the exact paused run and preserves the remaining budget',async t=>{
 const x=await swipeSetup(t,recoveryConfig);
 const started=(await guardedStart(x,idleGuard)).session;
 const resume={resumeRunId:started.runId,expectedCount:0};
 await assert.rejects(x.api.request('start',resume));
 await step(x);
 const paused=(await x.api.request('pause')).session;
 assert.equal(paused.count,1);
 for(const invalid of [resume,{resumeRunId:'b'.repeat(32),expectedCount:1},{resumeRunId:started.runId},null]){
  await assert.rejects(x.api.request('start',invalid));
  assert.deepEqual(x.api.snapshot().session,paused);
 }
 x.update({swipeConfig:{...recoveryConfig,maxSwipes:1000}});
 const match={resumeRunId:started.runId,expectedCount:1};
 const resumed=(await x.api.request('start',match)).session;
 assert.deepEqual([resumed.status,resumed.runId,resumed.count,resumed.limit,resumed.endsAt],
  ['running',started.runId,1,750,null]);
 await x.api.request('stop');
 await assert.rejects(x.api.request('start',match));
 const fresh=await swipeSetup(t,recoveryConfig);
 await assert.rejects(fresh.api.request('start',match));
 assert.equal(fresh.api.snapshot().session.runId,null);
});
