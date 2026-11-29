const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {readScreen} = require('../desktop/mobile-screen.cjs');
const {nativeOptionPoll} = require('./fixtures/hinge-native-option-poll.cjs');
const xml = fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-poll-clipped-glyph.xml'),'utf8');
const read = value => readScreen(value,{foreground:'co.hinge.app'});
const pollMarks = s => (s.reviewScrollFrame?.landmarks || []).filter(mark => mark.x===88 && mark.width===544);
const noActions = s => {
 assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
};
const mutateAt = (source,box,change) => source.replace(/<node\b[^>]*>/g,tag=>tag.includes(`bounds="${box}"`)?change(tag):tag);
const changeBounds = (source,from,to) => mutateAt(source,from,tag=>tag.replace(`bounds="${from}"`,`bounds="${to}"`));
const rejectsPoll = source => {
 const s=read(source);assert.equal(pollMarks(s).length,0);assert.notEqual(s.reviewWheelPoint?.x,64);
 noActions(s);
};

test('edge-clipped poll decoration retains two full-row landmarks and the passive gutter',()=>{
 const s=read(xml);assert.equal(s.kind,'profile');noActions(s);
 assert.deepEqual(s.reviewWheelPoint,{x:64,y:755});
 assert.deepEqual(pollMarks(s).map(({x,y,width,height})=>({x,y,width,height})),[
  {x:88,y:674,width:544,height:162},{x:88,y:860,width:544,height:162}]);
 assert.equal(s.reviewScrollSurface,null);
 // The CTA and its complete row are away from the only poll input corridor.
 assert.ok(s.reviewWheelPoint.x<440 && s.reviewWheelPoint.y>406);
});

test('top-clipped decoration can only borrow geometry from two intact poll rows',()=>{
 const source=nativeOptionPoll({offset:392}),s=read(source);noActions(s);
 assert.deepEqual(s.reviewWheelPoint,{x:64,y:347});
 assert.deepEqual(pollMarks(s).map(({y,height})=>({y,height})),[{y:266,height:162},{y:452,height:162}]);
});

test('clipped option never measures motion while intact rows verify the next wheel step',()=>{
 const before=read(nativeOptionPoll({offset:-202})),after=read(nativeOptionPoll({offset:-74}));
 assert.deepEqual(before.reviewWheelPoint,{x:64,y:755});
 assert.equal(before.reviewScrollFrame.ownerKey,after.reviewScrollFrame.ownerKey);
 assert.equal(before.reviewScrollFrame.chromeKey,after.reviewScrollFrame.chromeKey);
 const a=pollMarks(before),b=pollMarks(after);assert.equal(a.length,2);assert.equal(b.length,3);
 for(const mark of a){
  const moved=b.find(n=>n.key===mark.key);assert.ok(moved);
  assert.deepEqual([moved.x,moved.width,moved.height],[mark.x,mark.width,mark.height]);
  assert.equal(mark.y-moved.y,128);
 }
 assert.ok(!a.some(mark=>mark.y===1046));noActions(before);noActions(after);
});

test('clipping rejects malformed bounds, off-edge rectangles, and unmatched peer geometry',()=>{
 const bottom='[544,1099][600,1112]',top=nativeOptionPoll({offset:392});
 const variants=[
  mutateAt(xml,bottom,tag=>tag.replace(`bounds="${bottom}"`,'')),
  ...['[0,0][0,0]','[-1,1099][600,1112]','[544,1099][600,1113]',
      '[544,1098][600,1111]','[544,1098][600,1112]',
      '[544,1099][599,1112]','[543,1099][599,1112]',
      '[544,1055][600,1112]'].map(value=>changeBounds(xml,bottom,value)),
  changeBounds(xml,'[544,913][600,969]','[544,913][599,968]'),
  changeBounds(top,'[544,137][600,189]','[544,138][600,190]'),
  changeBounds(top,'[544,137][600,189]','[544,137][600,190]'),
 ];
 for(const [index,source] of variants.entries()){
  assert.notEqual(source,index>=10?top:xml,'variant '+index);rejectsPoll(source);
 }
});

test('clipped glyph grants no route through interactive content, foreign packages, or overlays',()=>{
 const glyph='[544,1099][600,1112]';
 const variants=[
  ...['clickable','focusable','focused','scrollable','long-clickable','checkable','checked','selected','password']
   .map(key=>mutateAt(xml,glyph,tag=>tag.replace(`${key}="false"`,`${key}="true"`))),
  mutateAt(xml,glyph,tag=>tag.replace('enabled="true"','enabled="false"')),
  mutateAt(xml,glyph,tag=>tag.replace('class="android.view.View"','class="android.widget.EditText"')),
  mutateAt(xml,glyph,tag=>tag.replace('package="co.hinge.app"','package="other.app"')),
  xml.replace('</hierarchy>','<node package="co.hinge.app" class="android.widget.Button" content-desc="Like" enabled="true" clickable="true" bounds="[40,640][88,1112]"/></hierarchy>'),
  // The native CTA is never ignored if it moves over the candidate gutter.
  changeBounds(xml,'[440,260][640,356]','[40,640][88,1112]'),
 ];
 for(const source of variants){assert.notEqual(source,xml);rejectsPoll(source);}
});

test('a clipped option cannot replace either of the two independent full landmarks',()=>{
 const oneFull=nativeOptionPoll({offset:-388});rejectsPoll(oneFull);
 rejectsPoll(xml.replace('Option: Example 2','Option: Example 1'));
 const fingerprint=readScreen(xml,{foreground:'co.hinge.app',photoIdentity:'0123456789abcdef',commentText:''});
 noActions(fingerprint);
});
