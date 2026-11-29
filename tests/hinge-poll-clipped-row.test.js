const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {readScreen} = require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-poll-clipped-row.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app'});
const marks=s=>(s.reviewScrollFrame?.landmarks||[]).filter(m=>m.x===88&&m.width===544);
const noActions=s=>{
 assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(v=>v===null));
};
const mutateAt=(source,box,change)=>source.replace(/<node\b[^>]*>/g,tag=>tag.includes(`bounds="${box}"`)?change(tag):tag);
const replaceBox=(source,from,to)=>mutateAt(source,from,tag=>tag.replace(`bounds="${from}"`,`bounds="${to}"`));
const rejectsRoute=source=>{
 // Isolate poll authority: the independently valid voice card is deliberately
 // unsupported here, so it cannot hide a rejected poll route in these negatives.
 const s=read(source.replace('Voice Prompt: Example recording','Unsupported voice heading'));
 assert.equal(s.reviewWheelPoint??null,null);assert.equal(s.reviewScrollFrame??null,null);noActions(s);
};
const removeRow=(source,box)=>{
 const start=source.search(new RegExp('<node\\b[^>]*bounds="'+box.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'"[^>]*>'));
 assert.ok(start>=0);let depth=0;
 for(const match of source.slice(start).matchAll(/<\/?node\b[^>]*>/g)){
  if(match[0].startsWith('</'))depth--;
  else if(!match[0].endsWith('/>'))depth++;
  if(!depth)return source.slice(0,start)+source.slice(start+match.index+match[0].length);
 }
 throw Error('Fixture row is incomplete.');
};

test('raw top-clipped poll row uses only coincident visible children and two intact peer landmarks',()=>{
 const s=read(xml);assert.equal(s.kind,'profile');noActions(s);
 assert.deepEqual(s.reviewWheelPoint,{x:64,y:322});assert.equal(s.reviewScrollSurface,null);
 assert.deepEqual(marks(s).map(({x,y,width,height})=>({x,y,width,height})),[
  {x:88,y:241,width:544,height:162},{x:88,y:427,width:544,height:162}]);
});

test('already-clipped row geometry keeps the same route and no extra authority',()=>{
 const clipped=replaceBox(xml,'[88,89][632,217]','[88,137][632,217]');
 const before=read(xml),after=read(clipped);
 assert.deepEqual(after.reviewWheelPoint,before.reviewWheelPoint);
 assert.deepEqual(marks(after),marks(before));noActions(after);
 noActions(readScreen(xml,{foreground:'co.hinge.app',photoIdentity:'0123456789abcdef',commentText:''}));
});

test('raw row must clip only at the shared viewport edge and stay inside its owned card',()=>{
 const box='[88,89][632,217]';
 const variants=[
  ...['[88,88][632,217]','[87,89][632,217]','[88,89][633,217]',
      '[88,138][632,217]','[88,89][632,218]','[88,89][632,1113]',
      '[0,0][0,0]','[-1,89][632,217]'].map(value=>replaceBox(xml,box,value)),
  mutateAt(xml,box,tag=>tag.replace(`bounds="${box}"`,'')),
  replaceBox(xml,'[88,137][632,589]','[88,138][632,589]'),
  replaceBox(xml,'[40,137][680,637]','[40,138][680,637]'),
  replaceBox(xml,'[0,137][720,1112]','[0,136][720,1112]'),
 ];
 for(const source of variants){assert.notEqual(source,xml);rejectsRoute(source);}
});

test('semantic label and button must exactly coincide with the visible raw-row intersection',()=>{
 const box='[88,137][632,217]';
 const variants=[
  ...['android.view.View','android.widget.Button'].flatMap(kind=>[
   mutateAt(xml,box,tag=>tag.includes(`class="${kind}"`)?tag.replace(box,'[88,138][632,217]'):tag),
   mutateAt(xml,box,tag=>tag.includes(`class="${kind}"`)?tag.replace(box,'[88,89][632,217]'):tag),
  ]),
  replaceBox(xml,box,'[88,137][632,218]'),
  replaceBox(xml,'[120,137][496,185]','[120,136][496,185]'),
  replaceBox(xml,'[544,137][600,164]','[544,136][600,164]'),
  replaceBox(xml,'[544,137][600,164]','[544,137][600,165]'),
  replaceBox(xml,'[544,137][600,164]','[544,137][599,164]'),
 ];
 for(const source of variants){assert.notEqual(source,xml);rejectsRoute(source);}
});

test('raw clipping preserves passivity, native ownership, and gutter obstruction checks',()=>{
 const row='[88,89][632,217]',child='[88,137][632,217]';
 const variants=[
  ...['scrollable','long-clickable','focused','checkable','checked','selected','password']
   .map(key=>mutateAt(xml,row,tag=>tag.replace(`${key}="false"`,`${key}="true"`))),
  mutateAt(xml,row,tag=>tag.replace('enabled="true"','enabled="false"')),
  mutateAt(xml,row,tag=>tag.replace('class="android.view.View"','class="android.widget.EditText"')),
  mutateAt(xml,child,tag=>tag.replace('clickable="false"','clickable="true"')),
  mutateAt(xml,child,tag=>tag.replace('focusable="false"','focusable="true"')),
  mutateAt(xml,child,tag=>tag.replace('package="co.hinge.app"','package="other.app"')),
  xml.replace('</hierarchy>','<node package="co.hinge.app" class="android.widget.Button" content-desc="Like" enabled="true" clickable="true" bounds="[40,217][88,637]"/></hierarchy>'),
 ];
 for(const source of variants){assert.notEqual(source,xml);rejectsRoute(source);}
});

test('clipped raw row cannot replace a missing or ambiguous intact landmark',()=>{
 const oneFull=removeRow(xml,'[88,241][632,403]');assert.notEqual(oneFull,xml);rejectsRoute(oneFull);
 rejectsRoute(xml.replace('Option: Example 3','Option: Example 2'));
});

test('an independently valid voice route does not authorize an invalid poll row',()=>{
 const invalid=replaceBox(xml,'[88,89][632,217]','[87,89][632,217]'),s=read(invalid);
 assert.deepEqual(s.reviewWheelPoint,{x:227,y:837});assert.equal(marks(s).length,0);noActions(s);
 rejectsRoute(invalid);
});
