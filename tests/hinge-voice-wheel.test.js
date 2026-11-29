const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const fixture=name=>fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-poll-voice-'+name+'.xml'),'utf8');
const beforeXml=fixture('before'),afterXml=fixture('after');
const read=xml=>readScreen(xml,{foreground:'co.hinge.app'});
const noActions=s=>{
 assert.equal(s.identity,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
 assert.equal(s.reviewScrollSurface??null,null);
};
const mutateAt=(xml,box,change)=>xml.replace(/<node\b[^>]*>/g,tag=>tag.includes(`bounds="${box}"`)?change(tag):tag);
const moveBox=(xml,from,to)=>mutateAt(xml,from,tag=>tag.replace(`bounds="${from}"`,`bounds="${to}"`));
const noVoiceRoute=xml=>{
 const s=read(xml);assert.equal(s.reviewScrollFrame??null,null);noActions(s);
};

test('poll-to-voice transition keeps the poll point then uses only the passive voice heading',()=>{
 const before=read(beforeXml),after=read(afterXml);assert.equal(before.kind,'profile');assert.equal(after.kind,'profile');noActions(before);noActions(after);
 assert.deepEqual(before.reviewWheelPoint,{x:64,y:322});
 assert.deepEqual(after.reviewWheelPoint,{x:227,y:709});
 assert.equal(before.reviewScrollFrame.ownerKey,after.reviewScrollFrame.ownerKey);
 assert.equal(before.reviewScrollFrame.chromeKey,after.reviewScrollFrame.chromeKey);
 const a=before.reviewScrollFrame.landmarks,b=after.reviewScrollFrame.landmarks;
 const heading=a.find(m=>m.x===88&&m.y===817&&m.width===278&&m.height===40);
 const play=a.find(m=>m.x===76&&m.y===923&&m.width===96&&m.height===96);
 assert.ok(heading);assert.ok(play);
 for(const mark of [heading,play]){
  const moved=b.find(m=>m.key===mark.key);assert.ok(moved);
  assert.deepEqual([moved.x,moved.width,moved.height],[mark.x,mark.width,mark.height]);
  assert.equal(mark.y-moved.y,128);
 }
 assert.ok(!a.some(m=>m.x===564)); // The clipped Like cannot measure motion.
 assert.ok(b.some(m=>m.x===564&&m.y===961&&m.width===96&&m.height===96));
});

test('known Skip overlap with the Play measurement never makes Play an input target',()=>{
 const s=read(beforeXml),play=s.reviewScrollFrame.landmarks.find(m=>m.x===76&&m.y===923);
 assert.ok(play); // Its box crosses the floating Skip at x40..164,y948..1072.
 assert.deepEqual(s.reviewWheelPoint,{x:64,y:322});
 assert.ok(s.reviewWheelPoint.x<play.x);noActions(s);
});

test('voice route requires the exact single native card, controls, backdrop, and passive heading',()=>{
 const heading='[88,689][366,729]',play='[76,795][172,891]',wrapper='[544,941][680,1077]';
 const variants=[
  afterXml.replace('Voice Prompt: Example recording','Other heading'),
  afterXml.replace('Play Voice Prompt','Pause Voice Prompt'),
  afterXml.replace('Like voice prompt','Like video'),
  ...['clickable','focusable','focused','long-clickable','scrollable','checkable','checked','selected','password']
   .map(key=>mutateAt(afterXml,heading,tag=>tag.replace(`${key}="false"`,`${key}="true"`))),
  mutateAt(afterXml,heading,tag=>tag.replace('enabled="true"','enabled="false"')),
  mutateAt(afterXml,heading,tag=>tag.replace('class="android.view.View"','class="android.widget.EditText"')),
  mutateAt(afterXml,heading,tag=>tag.replace('hint=""','hint="Edit a comment"')),
  mutateAt(afterXml,heading,tag=>tag.replace('resource-id=""','resource-id="unknown"')),
  mutateAt(afterXml,heading,tag=>tag.replace('drawing-order="1"','drawing-order="0"')),
  mutateAt(afterXml,play,tag=>tag.replace('clickable="true"','clickable="false"')),
  mutateAt(afterXml,play,tag=>tag.replace('focusable="true"','focusable="false"')),
  mutateAt(afterXml,wrapper,tag=>tag.replace('clickable="false"','clickable="true"')),
  mutateAt(afterXml,'[40,549][680,1077]',tag=>tag.replace('focusable="false"','focusable="true"')),
 ];
 for(const [index,xml]of variants.entries()){assert.notEqual(xml,afterXml,'variant '+index);noVoiceRoute(xml);}
});

test('voice geometry rejects malformed, shifted, partial, and out-of-card measurements',()=>{
 const heading='[88,689][366,729]',play='[76,795][172,891]',like='[564,961][660,1057]';
 const variants=[
  mutateAt(afterXml,heading,tag=>tag.replace(`bounds="${heading}"`,'')),
  moveBox(afterXml,heading,'[0,0][0,0]'),moveBox(afterXml,heading,'[88,540][366,580]'),
  moveBox(afterXml,play,'[76,795][172,890]'),moveBox(afterXml,play,'[76,715][172,811]'),
  moveBox(afterXml,like,'[564,961][659,1057]'),moveBox(afterXml,like,'[564,962][660,1058]'),
  moveBox(afterXml,'[544,941][680,1077]','[544,941][680,1078]'),
  moveBox(afterXml,'[544,941][680,1077]','[543,941][679,1077]'),
 ];
 for(const xml of variants){assert.notEqual(xml,afterXml);noVoiceRoute(xml);}
 // Before's partial Like is accepted only at the actual viewport edge.
 const partial=moveBox(beforeXml,'[564,1089][660,1112]','[564,1089][660,1111]');
 const parsed=read(partial);assert.deepEqual(parsed.reviewWheelPoint,{x:64,y:322});
 assert.ok(!parsed.reviewScrollFrame.landmarks.some(m=>m.x===76));noActions(parsed);
});

test('voice landmarks reject detached, duplicate, or extra native descendants',()=>{
 const play=afterXml.match(/<node\b[^>]*content-desc="Play Voice Prompt"[^>]*\/>/)[0];
 const like=afterXml.match(/<node\b[^>]*content-desc="Like voice prompt"[^>]*\/>/)[0];
 const heading=afterXml.match(/<node\b[^>]*content-desc="Voice Prompt: Example recording"[^>]*\/>/)[0];
 for(const node of [play,like,heading]){
  noVoiceRoute(afterXml.replace(node,node+node));
  noVoiceRoute(afterXml.replace(node,'').replace('</hierarchy>',node+'</hierarchy>'));
 }
 const extra='<node package="co.hinge.app" class="android.view.View" clickable="false" enabled="true" bounds="[90,690][100,700]"/>';
 noVoiceRoute(afterXml.replace(heading,heading.replace('/>','>')+extra+'</node>'));
});

test('only the passive heading can be targeted and every covering layer blocks it',()=>{
 const extra=(kind,attrs='')=>`<node package="co.hinge.app" class="${kind}" clickable="false" enabled="true" bounds="[210,690][244,728]" ${attrs}/>`;
 for(const overlay of [extra('android.view.View'),extra('android.widget.EditText'),
  extra('android.widget.Button','content-desc="Like"'),extra('android.view.View','focusable="true"')])
  noVoiceRoute(afterXml.replace('</hierarchy>',overlay+'</hierarchy>'));
 noVoiceRoute(moveBox(afterXml,'[40,948][164,1072]','[165,650][289,774]'));
 const foreign=mutateAt(afterXml,'[88,689][366,729]',tag=>tag.replace('package="co.hinge.app"','package="other.app"'));
 noVoiceRoute(foreign);
 const s=readScreen(afterXml,{foreground:'co.hinge.app',photoIdentity:'0123456789abcdef',commentText:''});
 assert.deepEqual(s.reviewWheelPoint,{x:227,y:709});noActions(s);
});

test('a changed heading cannot reuse the prior voice role keys or imply profile identity',()=>{
 const before=read(beforeXml),after=read(afterXml.replace('Voice Prompt: Example recording','Voice Prompt: Different recording'));
 assert.deepEqual(after.reviewWheelPoint,{x:227,y:709});
 assert.ok(!after.reviewScrollFrame.landmarks.some(m=>before.reviewScrollFrame.landmarks.some(n=>n.key===m.key)));
 noActions(after);
});

test('editable or context-clickable semantics cannot enter any recognized voice role',()=>{
 for(const box of ['[88,689][366,729]','[76,795][172,891]','[564,961][660,1057]',
                  '[544,941][680,1077]','[40,549][680,1077]']){
  for(const flag of ['editable','context-clickable'])
   noVoiceRoute(mutateAt(afterXml,box,tag=>tag.replace('hint=""',`hint="" ${flag}="true"`)));
 }
});
