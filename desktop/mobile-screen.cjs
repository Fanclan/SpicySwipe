'use strict';
const { createHash } = require('node:crypto');
const PACKAGE = 'co.hinge.app';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const profileContentLabels = new Set(['Like','Like photo','Like prompt','Like video','Like video prompt','Like photo prompt','Unmute video','Play Voice Prompt','Like voice prompt','Show caption','Hide caption']);
const blankControls = () => ({ skip: null, like: null, sendLike: null, comment: null, composer: null, sendMessage: null, retry: null });
const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
function decode(value) {
 if (/[<]/.test(value) || /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[\da-fA-F]+;)/.test(value)) throw new Error('Invalid XML attribute.');
 return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (_, code) => {
  if (code[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[code];
  const number = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  if (!(number === 9 || number === 10 || number === 13 || (number >= 32 && number <= 0xd7ff) || (number >= 0xe000 && number <= 0xfffd) || (number >= 0x10000 && number <= 0x10ffff))) throw new Error('Invalid XML character.');
  return String.fromCodePoint(number);
 });
}
function parse(xml) {
 if (typeof xml !== 'string' || !xml.length || Buffer.byteLength(xml) > 2 * 1024 * 1024 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(xml)) throw new Error('Invalid or oversized Android hierarchy.');
 let source = xml.trim().replace(/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?(?:\s+standalone=["'](?:yes|no)["'])?\s*\?>/i, '');
 const stack = [], nodes = []; let position = 0, roots = 0;
 while (position < source.length) {
  const rest = source.slice(position); const whitespace = /^\s+/.exec(rest);
  if (whitespace) { position += whitespace[0].length; continue; }
  if (source[position] !== '<' || /^<[!?]/.test(rest)) throw new Error('Unsupported XML markup.');
  let end = position + 1, quote = null;
  for (; end < source.length; end++) { const character = source[end]; if (quote) { if (character === quote) quote = null; } else if (character === '"' || character === "'") quote = character; else if (character === '>') break; else if (character === '<') throw new Error('Malformed XML.'); }
  if (end === source.length || quote) throw new Error('Unclosed XML tag.');
  const tag = source.slice(position + 1, end); position = end + 1;
  const closing = /^\/(hierarchy|node)\s*$/.exec(tag);
  if (closing) { if (stack.pop()?.tag !== closing[1]) throw new Error('Mismatched XML tag.'); continue; }
  const opening = /^(hierarchy|node)(?=\s|\/|$)/.exec(tag);
  if (!opening) throw new Error('Unsupported XML element.');
  const selfClosing = tag.endsWith('/'); let attrs = tag.slice(opening[0].length).replace(/\/\s*$/, ''); const a = Object.create(null);
  while (attrs.length) {
   if (/^\s*$/.test(attrs)) break;
   const attribute = /^\s+([A-Za-z_][\w:.-]*)\s*=\s*("[^"]*"|'[^']*')/.exec(attrs);
   if (!attribute || Object.hasOwn(a, attribute[1])) throw new Error('Invalid or duplicate XML attribute.');
   a[attribute[1]] = decode(attribute[2].slice(1, -1)); attrs = attrs.slice(attribute[0].length);
   if (Object.keys(a).length > 40) throw new Error('Too many XML attributes.');
  }
  const parent = stack.at(-1), tagName = opening[1];
  if (!parent) { if (tagName !== 'hierarchy' || ++roots !== 1) throw new Error('Invalid XML root.'); }
  else if (tagName !== 'node') throw new Error('Invalid Android element nesting.');
  const node = { tag: tagName, a, parent, enabled: a.enabled !== 'false' && parent?.enabled !== false, visible: a['visible-to-user'] !== 'false' && parent?.visible !== false };
  if (tagName === 'node') nodes.push(node);
  if (nodes.length > 12000 || stack.length > 128) throw new Error('Android hierarchy is too complex.');
  if (!selfClosing) stack.push(node);
 }
 if (stack.length || roots !== 1) throw new Error('Incomplete XML hierarchy.');
 return nodes;
}
function bounds(node) {
 const m = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(node.a.bounds || '');
 if (!m) return null;
 const [x, y, right, bottom] = m.slice(1).map(Number);
 return right > x && bottom > y && right <= 16384 && bottom <= 16384 ? { x, y, width: right - x, height: bottom - y } : null;
}
function fullyVisible(node) {
 const b = bounds(node); if (!b || !node.visible) return false;
 for (let p = node.parent; p; p = p.parent) {
  const outer = bounds(p); if (p.tag === 'node' && !outer) return false;
  if (outer && (b.x < outer.x || b.y < outer.y || b.x + b.width > outer.x + outer.width || b.y + b.height > outer.y + outer.height)) return false;
 }
 return true;
}
function photoRevealDirection(photo) {
 const b=bounds(photo);if(!b)return null;
 for(let p=photo.parent;p;p=p.parent){
  const viewport=bounds(p);if(p.a.scrollable!=='true'||!viewport||viewport.height<=viewport.width||viewport.height<b.width)continue;
  const cropped=b.height<b.width-3;
  const top=b.y<viewport.y||(cropped&&Math.abs(b.y-viewport.y)<=3);
  const bottom=b.y+b.height>viewport.y+viewport.height||(cropped&&Math.abs(b.y+b.height-viewport.y-viewport.height)<=3);
  return top===bottom?null:top?'down':'up';
 }
 return null;
}
function ownedPhotoConfirmation(photo,comment,buttons) {
 const p=bounds(photo),form=comment.parent,card=form?.parent,f=form&&bounds(form),c=card&&bounds(card);
 const inert=n=>n?.a.class==='android.view.View'&&n.enabled&&n.visible&&
  !['clickable','scrollable','long-clickable','checkable','checked','focusable','focused','selected','password'].some(k=>n.a[k]==='true');
 const inside=(inner,outer)=>inner&&outer&&inner.x>=outer.x&&inner.y>=outer.y&&inner.x+inner.width<=outer.x+outer.width&&inner.y+inner.height<=outer.y+outer.height;
 if(!p||!photo.enabled||!fullyVisible(photo)||photo.a.clickable==='true'||!inert(form)||!inert(card)||!f||!c||
   !inside(p,c)||f.x!==c.x||f.width!==c.width||f.y!==p.y+p.height||f.y+f.height!==c.y+c.height||
   !inside(bounds(comment),f)||!fullyVisible(comment)||buttons.some(n=>n.parent!==form||!inside(bounds(n),f)))return false;
 // Compose may expose the unclipped original top in inner wrappers. The outer
 // photo subtree is still the exact visible image and is a sibling of the form.
 let wrapper=photo.parent;
 for(;wrapper&&wrapper!==card;wrapper=wrapper.parent){
  const w=bounds(wrapper);
  if(!inert(wrapper)||!w||w.x!==p.x||w.width!==p.width||w.y>p.y||w.y<c.y||w.y+w.height!==p.y+p.height)return false;
  if(wrapper.parent===card)return w.y===p.y&&w.height===p.height;
 }
 return false;
}
function visibleVerticalMedia(item, owner) {
 const box = bounds(item);
 if (!box || !item.visible) return null;
 let top = box.y, bottom = box.y + box.height;
 for (let n = item.parent; n; n = n.parent) {
  const outer = bounds(n);
  if (!outer || box.x < outer.x || box.x + box.width > outer.x + outer.width) return null;
  top = Math.max(top, outer.y); bottom = Math.min(bottom, outer.y + outer.height);
  if (n === owner) return bottom > top ? {...box, y:top, height:bottom-top} : null;
 }
 return null;
}
// Native answer rows are interactive across their entire bounds. Their labels
// can measure motion, but input belongs only to the surrounding passive gutter.
function nativePollWheels(visible,owner,display,kids,behindDiscover) {
 const viewport=bounds(owner), results=[];
 const passive=n=>n?.enabled&&n.a.clickable==='false'&&!['scrollable','long-clickable','focusable','focused','checkable','checked','selected','password'].some(k=>n.a[k]==='true');
 const view=n=>n?.a.class==='android.view.View'&&passive(n),blank=n=>view(n)&&!label(n);
 const same=(a,b)=>Boolean(bounds(a)&&bounds(b)&&a.a.bounds===b.a.bounds);
 const inside=(a,b)=>a&&b&&a.x>=b.x&&a.y>=b.y&&a.x+a.width<=b.x+b.width&&a.y+a.height<=b.y+b.height;
 const order=n=>/^\d{1,5}$/.test(n?.a['drawing-order']||'')?Number(n.a['drawing-order']):NaN;
 for(const card of kids(owner)){
  const [body]=kids(card),outer=bounds(card),panel=body&&bounds(body);
  if(!blank(card)||kids(card).length!==1||!blank(body)||!outer||!panel||
     outer.x!==panel.x||outer.width!==panel.width||outer.y+outer.height!==panel.y+panel.height||
     !(same(card,body)||(outer.y<viewport.y&&panel.y===viewport.y))||!fullyVisible(body))continue;
  const parts=kids(body),backdrops=parts.filter(n=>blank(n)&&!kids(n).length&&same(n,card));
  const headings=parts.filter(n=>view(n)&&!kids(n).length&&/^Prompt: (?!.*\. Answer: ).+/.test(label(n))&&!clean(n.a.text));
  const groups=parts.filter(n=>blank(n)&&kids(n).length);
  if(backdrops.length!==1||groups.length!==1||headings.length>1||parts.length!==2+headings.length||
     (!headings.length&&outer.y>=viewport.y))continue;
  const backdrop=backdrops[0],group=groups[0],g=bounds(group);
  if(!inside(g,panel)||!(order(backdrop)<order(group))||
     (headings.length&&(!inside(bounds(headings[0]),panel)||!(order(backdrop)<order(headings[0])))))continue;
  const rows=kids(group),labels=[],landmarks=[],wholeGlyphs=[],clippedGlyphs=[];
  if(rows.length<2||rows.length>4)continue;
  let previous=null,valid=true;
  for(const row of rows){
   const raw=bounds(row),children=kids(row);
   let b=raw;
   // Compose can retain the raw top of a row inside the original card while
   // clipping all four children to the shared viewport/body/group boundary.
   // Accept only that visible intersection; never extend a row beyond its card.
   if(raw&&raw.y<g.y&&g.y===viewport.y&&panel.y===viewport.y&&inside(raw,outer)&&raw.y+raw.height>g.y)
    b={...raw,y:g.y,height:raw.y+raw.height-g.y};
   if(row.a.class!=='android.view.View'||!row.enabled||row.a.clickable!=='true'||row.a.focusable!=='true'||
      ['scrollable','long-clickable','focused','checkable','checked','selected','password'].some(k=>row.a[k]==='true')||
      !b||!inside(b,g)||b.x!==g.x||b.width!==g.width||(previous&&b.y<previous.y+previous.height+12)||children.length!==4){valid=false;break}
   const rowBox=b===raw?row.a.bounds:`[${b.x},${b.y}][${b.x+b.width},${b.y+b.height}]`;
   const sameRow=n=>Boolean(bounds(n))&&n.a.bounds===rowBox;
   const names=children.filter(n=>view(n)&&!kids(n).length&&/^Option: .+/.test(label(n))&&!clean(n.a.text)&&sameRow(n));
   const buttons=children.filter(n=>n.a.class==='android.widget.Button'&&passive(n)&&!label(n)&&!kids(n).length&&sameRow(n));
   const decorations=children.filter(n=>blank(n)&&!kids(n).length).sort((a,b)=>(bounds(a)?.x??0)-(bounds(b)?.x??0));
   const text=decorations[0]&&bounds(decorations[0]),glyph=decorations[1]&&bounds(decorations[1]);
   if(names.length!==1||buttons.length!==1||decorations.length!==2||!inside(text,b)||!inside(glyph,b)||
      text.x+text.width+12>glyph.x||labels.includes(label(names[0]))){valid=false;break}
   if(glyph.width!==glyph.height){
    const top=b.y===viewport.y&&glyph.y===viewport.y;
    const bottom=b.y+b.height===viewport.y+viewport.height&&glyph.y+glyph.height===viewport.y+viewport.height;
    if(glyph.height>=glyph.width||top===bottom){valid=false;break}
    clippedGlyphs.push({row:b,glyph,top});
   }
   labels.push(label(names[0]));previous=b;
   // A row clipped at the viewport edge can resize during motion; never use it as a landmark.
   if(fullyVisible(names[0])&&b.y>viewport.y&&b.y+b.height<viewport.y+viewport.height){
    landmarks.push({key:hash(['discover-native-option',label(names[0])]),...b});
    wholeGlyphs.push({row:b,glyph});
   }
  }
  if(!valid||landmarks.length<2)continue;
  // A native glyph can be vertically cut by the viewport. Its two intact peers
  // must prove the same square size, horizontal position and retained row margin.
  // The clipped row supplies no motion evidence and no input target.
  if(clippedGlyphs.some(({row,glyph,top})=>wholeGlyphs.some(peer=>
   glyph.width!==peer.glyph.width||glyph.x!==peer.glyph.x||row.height>=peer.row.height||
   (top?row.y+row.height-glyph.y-glyph.height!==peer.row.y+peer.row.height-peer.glyph.y-peer.glyph.height:
        glyph.y-row.y!==peer.glyph.y-peer.row.y))))continue;
  const margin=12,x=Math.floor((panel.x+g.x)/2);
  if(x-margin<=panel.x||x+margin>=g.x||x<display.x+24||x>display.x+display.width-24)continue;
  const lineage=[];for(let n=backdrop;n?.tag==='node';n=n.parent)lineage.push(n);
  let point=null;
  for(const mark of landmarks){
   const y=Math.floor(mark.y+mark.height/2);
   if(y-margin<=panel.y||y+margin>=panel.y+panel.height||y<display.y+display.height*.1+margin||y>=display.y+display.height*.9-margin)continue;
   const covered=visible.some(n=>{
    const b=bounds(n);if(!b)return true;
    if(x+margin<b.x||x-margin>=b.x+b.width||y+margin<b.y||y-margin>=b.y+b.height)return false;
    if(lineage.includes(n))return false;
    const [child]=kids(n);
    return !behindDiscover(n,b)&&!(kids(n).length===1&&behindDiscover(child,bounds(child)));
   });
   if(!covered){point={x,y};break}
  }
  if(point)results.push({point,landmarks});
 }
 return results;
}
// A native voice card can bridge a poll exit without playing audio. Only its
// passive heading is a wheel target; full native control boxes measure motion.
function nativeVoiceWheel(visible,owner,display,kids,behindDiscover){
 const viewport=bounds(owner),forbidden=['long-clickable','scrollable','focused','checkable','checked','selected','password','editable','context-clickable'];
 const cleanNode=n=>n?.enabled&&n.visible&&!clean(n.a['resource-id'])&&!clean(n.a.hint)&&!clean(n.a.text)&&
  !forbidden.some(k=>n.a[k]==='true');
 const passive=n=>cleanNode(n)&&n.a.clickable==='false'&&n.a.focusable!=='true';
 const blank=n=>n?.a.class==='android.view.View'&&passive(n)&&!label(n);
 const button=(n,text)=>cleanNode(n)&&n.a.class==='android.widget.Button'&&n.a.clickable==='true'&&
  n.a.focusable==='true'&&label(n)===text&&!kids(n).length;
 const inside=(a,b)=>a&&b&&a.x>=b.x&&a.y>=b.y&&a.x+a.width<=b.x+b.width&&a.y+a.height<=b.y+b.height;
 const same=(a,b)=>Boolean(bounds(a)&&bounds(b)&&a.a.bounds===b.a.bounds);
 const order=n=>/^\d{1,5}$/.test(n?.a['drawing-order']||'')?Number(n.a['drawing-order']):NaN;
 const headings=visible.filter(n=>/^Voice Prompt: .+/.test(label(n)));
 const plays=visible.filter(n=>label(n)==='Play Voice Prompt'),likes=visible.filter(n=>label(n)==='Like voice prompt');
 if(headings.length!==1||plays.length!==1||likes.length!==1)return null;
 const [heading]=headings,[play]=plays,[like]=likes,body=heading.parent,card=body?.parent;
 const panel=body&&bounds(body),h=bounds(heading),p=bounds(play),l=bounds(like);
 if(!blank(card)||card.parent!==owner||kids(card).length!==1||!blank(body)||!same(card,body)||!fullyVisible(body)||
    heading.a.class!=='android.view.View'||!passive(heading)||kids(heading).length||!fullyVisible(heading)||
    !button(play,'Play Voice Prompt')||play.parent!==body||!fullyVisible(play)||
    !button(like,'Like voice prompt')||!fullyVisible(like)||!inside(h,panel)||!inside(p,panel)||
    p.width!==p.height||h.width<26||h.height<26||h.y+h.height+12>p.y)return null;
 const parts=kids(body),inner=like.parent,wrapper=inner?.parent,w=wrapper&&bounds(wrapper);
 const backdrops=parts.filter(n=>blank(n)&&!kids(n).length&&same(n,body));
 if(parts.length!==4||backdrops.length!==1||!parts.includes(play)||!parts.includes(wrapper)||
    !blank(wrapper)||!blank(inner)||!same(wrapper,inner)||kids(wrapper).length!==1||kids(inner).length!==1||
    !inside(w,panel)||!inside(l,w)||l.width!==p.width||p.y+p.height+12>w.y||
    w.x+w.width!==panel.x+panel.width||w.y+w.height!==panel.y+panel.height||
    !(order(backdrops[0])<order(heading)&&order(heading)<order(play)&&order(play)<order(wrapper)))return null;
 const inset=(w.width-l.width)/2,clipped=w.height<w.width;
 if(!Number.isInteger(inset)||inset<=0||l.x!==w.x+inset||l.y!==w.y+inset||
    (clipped?(panel.y+panel.height!==viewport.y+viewport.height||l.y+l.height!==viewport.y+viewport.height||l.height>=l.width):
     (w.height!==w.width||l.height!==l.width||w.y+w.height-l.y-l.height!==inset)))return null;
 const point={x:Math.floor(h.x+h.width/2),y:Math.floor(h.y+h.height/2)},margin=12,lineage=[];
 for(let n=heading;n?.tag==='node';n=n.parent)lineage.push(n);
 if(point.x-margin<=h.x||point.x+margin>=h.x+h.width||point.y-margin<=h.y||point.y+margin>=h.y+h.height||
    point.x<display.x+24||point.x>display.x+display.width-24||
    point.y<display.y+display.height*.1+margin||point.y>=display.y+display.height*.9-margin)return null;
 if(visible.some(n=>{
  const b=bounds(n);if(!b)return true;
  if(point.x+margin<b.x||point.x-margin>=b.x+b.width||point.y+margin<b.y||point.y-margin>=b.y+b.height)return false;
  if(lineage.includes(n)||n===backdrops[0])return false;
  const [child]=kids(n);
  return !behindDiscover(n,b)&&!(kids(n).length===1&&behindDiscover(child,bounds(child)));
 }))return null;
 const landmarks=[];
 for(const [role,n]of [['heading',heading],['play',play],...(!clipped?[['like',like]]:[])]){
  const b=bounds(n);
  if(b.y>viewport.y&&b.y+b.height<viewport.y+viewport.height)
   landmarks.push({key:hash(['discover-native-voice',label(heading),role]),...b});
 }
 return landmarks.length>=2?{point,landmarks}:null;
}
// The native date-ideas banner can shrink to an empty strip. It identifies
// the layout only. It is never a scroll target, landmark or profile identity.
function dateIdeasAboveVideo(owner,wrapper,box,viewport,kids) {
 const [banner,panel]=kids(owner);
 if(panel!==wrapper||kids(owner).length!==2)return false;
 const [frame]=kids(banner),[body]=kids(frame),[heading,action]=kids(body);
 const [title]=kids(heading),buttons=kids(action),button=buttons.at(-1);
 const scale=box.width/640;
 // The heading extends 10px below the action, which extends 7px below
 // its passive button. Android removes the whole action once it leaves
 // Discover, but reports an empty leaf while only the 7px gap is visible.
 const actionGone=box.y-90*scale<=viewport.y;
 const clipped=!actionGone&&box.y-97*scale<=viewport.y&&buttons.length===1;
 const part=(n,role,order,children,x,top,width,bottom,clickable=false,text='')=>{
  if(!n)return false;
  const b=bounds(n),flag=String(clickable);
  const placed=clipped&&n===button?n.a.bounds==='[0,0][0,0]':
   b&&b.x===box.x+x*scale&&b.width===width*scale&&b.y===Math.max(viewport.y-(clickable||n===banner?48:0)*scale,box.y-top*scale)&&
   b.y+b.height===box.y-bottom*scale;
  return Boolean(placed&&n.enabled&&n.visible&&n.a.package===PACKAGE&&n.a.class===role&&n.a['drawing-order']===String(order)&&
   !n.a['resource-id']&&!n.a.hint&&!n.a['content-desc']&&n.a.text===text&&kids(n).length===children&&
   n.a.clickable===flag&&n.a.focusable===flag&&!['long-clickable','scrollable','focused','checkable','checked','selected',
    'password','editable','context-clickable'].some(k=>n.a[k]==='true'));
 };
 const view='android.view.View',line='android.widget.TextView';
 const headingGone=box.y-80*scale<=viewport.y;
 const childCount=headingGone?0:actionGone?1:2;
 if(wrapper.a['drawing-order']!=='1'||!part(banner,view,0,1,0,219,640,40)||
    !part(frame,view,0,1,0,219,640,40)||!part(body,view,0,childCount,0,219,640,40))return null;
 if(!headingGone&&(!part(heading,view,0,1,40,179,328,80)||
    !part(title,line,0,0,40,179,328,80,false,'Add date ideas so it’s easier for someone to make the first move')))return null;
 if(!actionGone){
  const labelGone=box.y-121*scale<=viewport.y;
  if(!part(action,view,1,labelGone?1:2,400,186,200,90,true)||
     !part(button,'android.widget.Button',1,0,400,179,200,97)||
     (!labelGone&&!part(buttons[0],line,0,0,467,155,66,121,false,'Try it')))return null;
 }
 return {clippedButton:clipped?button:null};
}
// This native video has no safe touch path. Its left gutter belongs directly
// to Discover, outside both clickable video and floating controls. Keep this
// proof separate from ordinary review routes: only an issued pending Like may
// use it, and two independent reported full-size boxes must measure each move.
function pendingVideoGutter(visible,owner,display,kids,behindDiscover,chromeKey,skip,discover) {
 if(!/^[a-f0-9]{64}$/.test(chromeKey||''))return null;
 const forbidden=['long-clickable','scrollable','focused','checkable','checked','selected','password','editable','context-clickable'];
 const cleanNode=n=>n?.enabled&&n.visible&&n.a.package===PACKAGE&&!n.a['resource-id']&&!n.a.hint&&!clean(n.a.text)&&
  !forbidden.some(key=>n.a[key]==='true');
 const inert=(n,type='android.view.View')=>cleanNode(n)&&n.a.class===type&&n.a.clickable==='false'&&n.a.focusable==='false';
 const blank=n=>inert(n)&&!label(n);
 const same=(a,b)=>Boolean(a&&b&&bounds(a)&&a.a.bounds===b.a.bounds);
 const rect=(n,x,y,width,height)=>{const b=bounds(n);return b&&b.x===x&&b.y===y&&b.width===width&&b.height===height;};
 const prompts=visible.filter(n=>/^Video prompt: \S/.test(label(n)));
 if(prompts.length!==1)return null;
 const [media]=prompts,body=media.parent,card=body?.parent,wrapper=card?.parent;
 const parts=kids(card),lastChildren=kids(parts.at(-1));
 // A clipped muted player may also end with two children (Unmute and
 // the timer). Only a pair of passive cells can be the footer.
 const noClock=[3,4].includes(parts.length)&&lastChildren.length===2&&lastChildren.every(blank);
 const [content]=parts,top=noClock&&parts.length===3?null:parts[1],bottom=parts[top?2:1],
  clock=noClock?null:parts[3],footer=noClock?parts.at(-1):parts[4];
 const [source,player]=kids(body),frame=kids(player)[0],texture=kids(frame)[0],five=parts.length===5;
 // The muted player has a separate, clickable Unmute button next to the
 // elapsed-time label. Never treat that button as a landmark or gesture target.
 const muted=player?.a['drawing-order']==='2';
 const timer=kids(clock)[muted?1:0],unmute=muted&&kids(clock)[0];
 if(muted&&(!pairedSaveForLater(visible,skip,label(skip).slice(5),discover)||
    (!noClock&&(!cleanNode(unmute)||unmute.a.class!=='android.widget.Button'||label(unmute)!=='Unmute video'||
     unmute.a.clickable!=='true'||unmute.a.focusable!=='true'||unmute.a['drawing-order']!=='0'||kids(unmute).length))))return null;
 if((parts.length!==4&&!five&&!noClock)||content!==body||source!==media||wrapper?.parent!==owner||
    !blank(wrapper)||kids(wrapper).length!==1||!blank(card)||
    !cleanNode(body)||body.a.class!=='android.view.View'||body.a.clickable!=='true'||body.a.focusable!=='true'||label(body)||
    kids(body).length!==2||!inert(media)||kids(media).length||
    !inert(player,'y2m')||label(player)||kids(player).length!==1||
    !inert(frame,'android.widget.FrameLayout')||label(frame)||kids(frame).length!==1||
    !inert(texture,'android.view.TextureView')||label(texture)||kids(texture).length||
    (top&&(!blank(top)||kids(top).length))||!blank(bottom)||kids(bottom).length||
    (!noClock&&(!blank(clock)||kids(clock).length!==(muted?2:1)||!inert(timer)||kids(timer).length||
     !/^Elapsed time: \d+ seconds?$/.test(label(timer))||timer.a['drawing-order']!==(muted?'1':'0')))||
    parts.some((n,i)=>n.a['drawing-order']!==String(i))||
    media.a['drawing-order']!=='0'||(!muted&&player.a['drawing-order']!=='3')||frame.a['drawing-order']!=='1'||texture.a['drawing-order']!=='1'||
    ![wrapper,body].every(n=>same(n,card))||!same(player,frame)||!same(frame,texture))return null;
 const box=bounds(card),viewport=bounds(owner),paint=bounds(player);
 if(!box||!viewport||!paint||box.width<160)return null;
 const scale=box.width/640,end=box.y+box.height;
 const full=five&&box.height===960*scale&&end<=viewport.y+viewport.height;
 const timerTop=box.y+32*scale;
 const clippedTimer=muted&&full&&box.y>=viewport.y-48*scale&&timerTop<viewport.y;
 // The paired native capture establishes this portrait player's1137px height,
 // its88px overflow above the card, and the full136px footer after scrolling.
 // The media label is clipped to Discover even when its card keeps raw bounds.
 if(box.x!==viewport.x+40*scale||box.x+box.width!==viewport.x+viewport.width-40*scale||
    (!full&&!noClock&&(box.y<=viewport.y||end!==viewport.y+viewport.height))||box.y<display.y||
    !rect(media,box.x,Math.max(box.y,viewport.y),box.width,end-Math.max(box.y,viewport.y))||
    paint.x!==box.x||paint.width!==box.width)return null;
 if(noClock){
  // The second captured move clips the native paint at the display and the
  // wrappers48px above Discover. Only the full bottom shade/footer measure
  // further motion. The muted player may omit a shade entirely above the
  // visible viewport, even when the outer wrapper extends behind the header.
  const topEnd=end-720*scale;
  if(box.y!==viewport.y-48*scale||end>=viewport.y+viewport.height||
     paint.y!==display.y||paint.y+paint.height!==end+89*scale||
     !rect(bottom,box.x,end-240*scale,box.width,240*scale)||
     (top?topEnd<=box.y||topEnd-box.y>240*scale||!rect(top,box.x,box.y,box.width,topEnd-box.y):topEnd>(muted?viewport.y:box.y)))return null;
 }else if(paint.y!==box.y-88*scale||paint.y+paint.height!==Math.min(paint.y+1137*scale,display.y+display.height)||
    !rect(top,box.x,box.y,box.width,240*scale)||
    !rect(bottom,box.x,box.y+720*scale,box.width,end-(box.y+720*scale))||
    !rect(clock,box.x+32*scale,box.y+8*scale,box.width-64*scale,96*scale)||
    (muted&&!rect(unmute,box.x+8*scale,box.y+8*scale,96*scale,96*scale))||
    !rect(timer,box.x+545*scale,clippedTimer?viewport.y:timerTop,63*scale,
          48*scale-(clippedTimer?viewport.y-timerTop:0)))return null;
 if(five||noClock){
  const [left,right]=kids(footer),inner=kids(right)[0],button=kids(inner)[0],y=noClock?end-136*scale:box.y+824*scale,height=end-y;
  if(![footer,left,right,inner].every(blank)||kids(footer).length!==2||kids(left).length||kids(right).length!==1||kids(inner).length!==1||
     !cleanNode(button)||button.a.class!=='android.widget.Button'||label(button)!=='Like'||
     button.a.clickable!=='true'||button.a.focusable!=='true'||kids(button).length||
     footer.a['drawing-order']!==String(parts.length-1)||left.a['drawing-order']!=='0'||right.a['drawing-order']!=='1'||
     inner.a['drawing-order']!=='0'||button.a['drawing-order']!=='0'||
     height<=20*scale||height>136*scale||
     !rect(footer,box.x,y,box.width,height)||!rect(left,box.x,y,492*scale,height)||
     !rect(right,box.x+504*scale,y,136*scale,height)||!same(right,inner)||
     !rect(button,box.x+524*scale,y+20*scale,96*scale,Math.min(96*scale,height-20*scale)))return null;
 }else if(box.height<=720*scale||box.height>824*scale)return null;
 const anchor=videoClockAnchor(visible,label(skip).slice(5));
 let named=anchor;while(named&&named.parent!==owner)named=named.parent;
 const heading=anchor&&bounds(anchor);
 const banner=muted&&dateIdeasAboveVideo(owner,wrapper,box,viewport,kids);
 const anchored=muted?banner:
  anchor&&named&&named!==wrapper&&heading&&heading.x===box.x&&heading.width===box.width&&heading.y+heading.height<=box.y;
 // The actual next viewport has no named sibling. Its complete visible owner
 // starts with this proved native panel; an unexplained or mismatched upper
 // card cannot substitute for the former anchor.
 if(!anchored&&((!full&&!noClock)||visible.some(n=>label(n).endsWith("'s video"))||kids(owner).some(n=>n!==wrapper&&(!bounds(n)||bounds(n).y<end))))return null;
 const point={x:display.x+24,y:Math.floor((viewport.y+viewport.y+viewport.height)/2)},margin=12;
 const lineage=[];for(let n=owner;n?.tag==='node';n=n.parent)lineage.push(n);
 if(point.x-margin<=viewport.x||point.x+margin>=box.x||point.y-margin<=viewport.y||point.y+margin>=viewport.y+viewport.height||
    point.y<display.y+display.height*.1+margin||point.y>=display.y+display.height*.9-margin)return null;
 if(visible.some(n=>{
  const b=bounds(n);if(!b)return n!==banner?.clippedButton;
  if(point.x+margin<b.x||point.x-margin>=b.x+b.width||point.y+margin<b.y||point.y-margin>=b.y+b.height)return false;
  return !lineage.includes(n)&&!behindDiscover(n,b)&&!(kids(n).length===1&&behindDiscover(kids(n)[0],bounds(kids(n)[0])));
 }))return null;
 const landmarks=[];
 // A partially visible timer validates the layout only. Never substitute
 // its expected full rectangle for the two required measured landmarks.
 const measures=[];
 if(!noClock&&!clippedTimer)measures.push(['top-shade',top],['clock',timer]);
 if(full||noClock)measures.push(['bottom-shade',bottom],['footer',footer]);
 for(const [role,n]of measures){
  const b=bounds(n);
  // The observed top shade keeps its full240px reported rectangle under the
  // header. This is a measurement only, never an input surface or reconstructed
  // rectangle. A clamped/reflowed height already fails the exact role geometry.
  const reportedShade=full&&n===top&&b.y>=display.y&&b.y+b.height<viewport.y+viewport.height;
  // The full 63x48 timer can land exactly on the edge. Its size and offset
  // were checked above. A clipped or shifted clock still fails.
  const edgeTimer=muted&&full&&n===timer&&b.y===viewport.y;
  if(!reportedShade&&(!fullyVisible(n)||(!edgeTimer&&b.y<=viewport.y)||b.y+b.height>=viewport.y+viewport.height))return null;
  landmarks.push({key:hash(['pending-native-video',label(media),role]),...b});
 }
 if(Math.abs(landmarks[0].y-landmarks[1].y)<24)return null;
 return {clock,route:{point,frame:{ownerKey:hash(['pending-native-video-owner',lineage.map(n=>[n.a.class,n.a['resource-id']||'',n.a['drawing-order']||'',bounds(n)])]),chromeKey,landmarks}}};
}
// A wheel scroll has no touch path. Verified passive native text or a poll gutter
// supplies its hit point; two independent landmarks allow verification of motion.
function staticWheelFrame(visible,owner,display,discover,kids,backdrops,measurementOnly,behindDiscover,polls=[],voice=null) {
 const viewport=bounds(owner), skips=visible.filter(n=>/^Skip .+/.test(label(n)));
 if (skips.length!==1 || skips[0].a.class!=='android.widget.Button' || !skips[0].enabled ||
     skips[0].a.clickable!=='true' || !fullyVisible(skips[0])) return null;
 const path=n=>{
  const out=[];
  for (let p=n;p?.tag==='node';p=p.parent) out.push(p);
  return out;
 };
 const interactive=(n,allowOwner=false)=>!n.enabled || ['clickable','long-clickable','focusable','focused','checkable','checked','selected','password']
  .some(k=>n.a[k]==='true') || (!allowOwner && n.a.scrollable==='true') ||
  /(?:Button|EditText|Picker|SeekBar|Spinner|Switch|TabWidget|WebView)$/.test(n.a.class || '');
 if (path(owner).some(n=>interactive(n,n===owner))) return null;
 const texts=visible.filter(n=>n.a.class==='android.widget.TextView' && label(n) && path(n).includes(owner));
 if ((!texts.length&&!polls.length&&!voice) || texts.length>64 || polls.length>1) return null;
 const keyFor=n=>hash(['discover-text',n.a['resource-id'] || '',label(n)]);
 const keys=texts.map(keyFor), landmarks=[...polls.flatMap(poll=>poll.landmarks),...(voice?.landmarks||[])];
 let point=polls[0]?.point||voice?.point||null;
 for (const [i,n] of texts.entries()) {
  const lineage=path(n), depth=lineage.indexOf(owner), b=bounds(n), measured=measurementOnly.get(n);
  if (keys.indexOf(keys[i])!==keys.lastIndexOf(keys[i]) || /^(?:(?:elapsed|remaining) time:|\d{1,2}:\d{2}(?::\d{2})?$)/i.test(label(n)) ||
      kids(n).length || !fullyVisible(n) || (measured && !fullyVisible(n.parent)) ||
      interactive(n) || n.a.clickable!=='false' || b.width<26 || b.height<26) continue;
  if (lineage.slice(measured?2:1,depth).some(p=>!['android.view.View','android.view.ViewGroup','android.widget.FrameLayout','android.widget.LinearLayout'].includes(p.a.class) ||
      interactive(p) || p.a.clickable!=='false' || /(?:picker|tabbar|navigation|slider|input)/i.test(p.a['resource-id'] || ''))) continue;
  const x=Math.floor(b.x+b.width/2), y=Math.floor(b.y+b.height/2), margin=12;
  if (x<viewport.x+margin || x>viewport.x+viewport.width-margin || y<viewport.y+margin || y>viewport.y+viewport.height-margin ||
      x<display.x+24 || x>display.x+display.width-24 || y<display.y+24 || y>display.y+display.height-24) continue;
  const covered=visible.some(other=>{
   const box=bounds(other);
   if (!box) return true;
   if (x+margin<box.x || x-margin>=box.x+box.width || y+margin<box.y || y-margin>=box.y+box.height) return false;
   if (lineage.includes(other) || (other===backdrops.get(n) && !interactive(other)) || measured?.peers.includes(other)) return false;
   if (interactive(other)) return true;
   const [leaf]=kids(other);
   return !behindDiscover(other,box) && !(kids(other).length===1 && behindDiscover(leaf,bounds(leaf)));
  });
  if (covered) continue;
  if (!measured) point??={x,y};
  // Compose can report a shortened text rectangle flush with a viewport edge.
  // Its center can still be passive, but that rectangle cannot measure translation.
  if (b.y>viewport.y && b.y+b.height<viewport.y+viewport.height) {
   landmarks.push({key:measured?hash([measured.role,keys[i]]):keys[i],...b});
  }
 }
 if (landmarks.length<2 || !landmarks.some(n=>Math.abs(n.y-landmarks[0].y)>=24)) return {point,frame:null};
 const shape=n=>path(n).map(p=>[p.a.class,p.a['resource-id'] || '',p.a['drawing-order'] || '',bounds(p)]);
 return {point,frame:{ownerKey:hash(['discover-scroll',shape(owner)]),
  chromeKey:hash(['discover-chrome',shape(discover),shape(skips[0]),label(skips[0])]),landmarks}};
}
// The recovery move has one fixed corridor. Expose it only when the complete
// bounded swipe lies inside the original native photo, including its hit margin.
function recoveryGeometry(visible,owner,display,geometry,kids,behindDiscover) {
 const {discover,skip,originalPhoto}=geometry;
 const path=node=>{
  const nodes=[];
  for(let p=node;p?.tag==='node';p=p.parent)nodes.push(p);
  return nodes;
 };
 const passive=n=>n.enabled && n.a.clickable==='false' && !['long-clickable','focusable','focused','checkable','checked','selected','password']
  .some(k=>n.a[k]==='true') && (n===owner||n.a.scrollable!=='true') && !/(?:Button|EditText|Picker|SeekBar|Spinner|Switch|WebView)$/.test(n.a.class||'');
 const viewport=bounds(owner),nav=bounds(discover),skipBounds=bounds(skip);
 const ownerPath=path(owner),navPath=path(discover),skipPath=path(skip);
 const common=ownerPath.find(n=>navPath.includes(n)&&skipPath.includes(n));
 if(!common || !['android.view.View','android.widget.FrameLayout'].includes(common.a.class) ||
    navPath.includes(owner)||skipPath.includes(owner)||!ownerPath.every(passive)||viewport.height<=viewport.width||
    discover.a.class!=='android.view.View'||skip.a.class!=='android.widget.Button'||skip.a.clickable!=='true'||
    !skip.enabled||!fullyVisible(skip)||skipBounds.y+skipBounds.height>nav.y)return;
 const shape=nodes=>nodes.map(n=>[n.a.class,n.a['resource-id']||'',n.a.index||'',n.a['drawing-order']||'']);
 // Discover can collapse its header as content moves. Bind the scroller's fixed
 // horizontal edges and bottom, native navigation and named Skip across that change.
 geometry.recoveryChromeKey=hash(['recovery-discover',shape(ownerPath),viewport.x,viewport.width,viewport.y+viewport.height,
  shape(navPath),nav,shape(skipPath),skipBounds,label(skip)]);
 if(!originalPhoto || kids(originalPhoto).length || !fullyVisible(originalPhoto))return;
 const image=bounds(originalPhoto),lineage=path(originalPhoto);
 if(image.width!==image.height||!lineage.includes(owner)||!lineage.every(passive))return;
 const x=Math.floor(image.x+image.width/2)-48,center=image.y+image.height/2,margin=12;
 let top=Math.ceil(Math.max(image.y,display.y+display.height*.1)+margin);
 let bottom=Math.floor(Math.min(image.y+image.height,display.y+display.height*.9)-margin);
 if(x<image.x+margin||x+96>image.x+image.width-margin)return;
 for(const n of visible){
  if(lineage.includes(n))continue;
  const b=bounds(n);
  if(!b)return;
  if(x>=b.x+b.width||x+96<=b.x||top>=b.y+b.height+margin||bottom<=b.y-margin)continue;
  const children=kids(n);
  if(passive(n)&&(behindDiscover(n,b)||(children.length===1&&passive(children[0])&&behindDiscover(children[0],bounds(children[0])))))continue;
  if(b.y+b.height+margin<=center)top=Math.max(top,b.y+b.height+margin);
  else if(b.y-margin>=center)bottom=Math.min(bottom,b.y-margin);
  else return;
 }
 // Android caps a bounded drag at 72% of its surface. Keep enough room for
 // a .36-profile swipe, or at least a third of a large photo, whichever fits.
 const minMotion=Math.max(120,Math.min(display.height*.65*.36,image.height*.35));
 if((bottom-top)*.72<minMotion)return;
 geometry.recoveryDrag={surface:{x,y:top,width:96,height:bottom-top},chromeKey:geometry.recoveryChromeKey};
}
// Options and their Like are interactive, so only the heading and the blank space above
// the choices can supply a drag surface. An unobscured photo or prompt keeps precedence.
function alternateScrollSurface(visible,owner,display,mediaSurface,geometry) {
 const children = new Map();
 for (const n of visible) {
  if (!children.has(n.parent)) children.set(n.parent, []);
  children.get(n.parent).push(n);
 }
 const kids = n => children.get(n) || [];
 const inert = (n, cls) => n?.a.class === cls && n.enabled && n.a.clickable === 'false' &&
  n.a.scrollable !== 'true' && n.a['long-clickable'] !== 'true';
 const wrapper = n => inert(n,'android.view.View') && !label(n);
 const sameBox = (a,b) => Boolean(bounds(a) && bounds(b) && a.a.bounds === b.a.bounds);
 const bodyFitsCard = (card,body) => {
  if (sameBox(card,body)) return true;
  // Compose clips the body at the Discover header before updating its outer
  // wrapper and backdrop. Only the top edge may differ, at the viewport edge.
  const full=bounds(card), shown=bounds(body), viewport=bounds(owner);
  return full && shown && full.y<viewport.y && shown.y===viewport.y && fullyVisible(body) &&
   full.x===shown.x && full.width===shown.width && full.y+full.height===shown.y+shown.height;
 };
 const options = n => {
  const parts=kids(n);
  return n.a.class==='android.view.View' && n.a.clickable==='true' && n.enabled &&
   n.a.scrollable!=='true' && n.a['long-clickable']!=='true' && bounds(n) && parts.length===2 &&
   parts.some(p=>inert(p,'android.widget.TextView') && label(p) && !kids(p).length) &&
   parts.some(p=>inert(p,'android.widget.Button') && !label(p) && !kids(p).length);
 };
 const contentLike = n => {
  const [inner]=kids(n), [button]=kids(inner);
  return wrapper(n) && kids(n).length===1 && wrapper(inner) && sameBox(n,inner) &&
   kids(inner).length===1 && button.a.class==='android.widget.Button' && label(button)==='Like' &&
   button.enabled && button.a.clickable==='true' && !kids(button).length && bounds(button);
 };
 // Some Android roots keep a full-display blank View in a separate background
 // ViewGroup. Use explicit sibling drawing order; tree indices can be reversed.
 const behindDiscover = (n,b) => {
  const back=n.parent, common=back?.parent;
  if (!b || !wrapper(n) || n.a.focusable==='true' || kids(n).length || !inert(back,'android.view.ViewGroup') ||
      label(back) || back.a.focusable==='true' || kids(back).length!==1 || common?.a.class!=='android.view.ViewGroup' ||
      b.x!==display.x || b.y!==display.y || b.width!==display.width || b.height!==display.height ||
      !sameBox(n,back) || !sameBox(back,common)) return false;
  let front=owner;
  while (front && front.parent!==common) front=front.parent;
  if (front?.a.class!=='android.widget.FrameLayout' || !sameBox(back,front)) return false;
  const order=layer=>/^[1-9]\d{0,4}$/.test(layer.a['drawing-order'] || '') ? Number(layer.a['drawing-order']) : 0;
  const lower=order(back), upper=order(front);
  return lower>0 && lower<upper && kids(common).filter(layer=>order(layer)===lower).length===1 &&
   kids(common).filter(layer=>order(layer)===upper).length===1;
 };
 recoveryGeometry(visible,owner,display,geometry,kids,behindDiscover);
 const candidates=[], headingBackdrops=new Map(), measurementOnly=new Map();
 // Read-only landmarks are never input targets. The passive text and decorative
 // native Button must be the sole children of this known, selectable option.
 const rememberOption=(option,role,backdrop)=>{
  const text=kids(option).find(n=>n.a.class==='android.widget.TextView');
  const decoration=kids(option).find(n=>n.a.class==='android.widget.Button');
  if (['checked','checkable','selected','focused','password'].some(k=>option.a[k]==='true') ||
      /(?:picker|tabbar|navigation|slider|input)/i.test(option.a['resource-id'] || '') ||
      ['focused','focusable','long-clickable'].some(k=>decoration.a[k]==='true')) return;
  measurementOnly.set(text,{role,peers:[decoration,backdrop]});
 };
 for (const card of kids(owner)) {
  const [body]=kids(card);
  if (!wrapper(card) || kids(card).length!==1 || !wrapper(body) || !bodyFitsCard(card,body)) continue;
  const nodes=kids(body), headings=nodes.filter(n=>inert(n,'android.widget.TextView') && label(n) && !kids(n).length);
  // The adjacent native panel has one passive label on the left and one
  // selectable option on the right, within three coincident native wrappers.
  if (nodes.length===1 && wrapper(nodes[0]) && sameBox(body,nodes[0])) {
   const [left,right]=kids(nodes[0]), [text]=kids(left);
   if (kids(nodes[0]).length===2 && wrapper(left) && kids(left).length===1 && inert(text,'android.widget.TextView') &&
       label(text) && sameBox(left,text) && !kids(text).length && options(right) &&
       bounds(left).x+bounds(left).width+12<=bounds(right).x) rememberOption(right,'adjacent-option');
  }
  const choices=nodes.filter(options), backdrops=nodes.filter(n=>wrapper(n) && sameBox(n,card) && !kids(n).length);
  if (headings.length>1 || (!headings.length && sameBox(card,body)) || choices.length<2 || choices.length>4 || backdrops.length!==1 ||
      nodes.filter(contentLike).length!==1 || nodes.length!==choices.length+headings.length+2) continue;
  for (const choice of choices) rememberOption(choice,'poll-option',backdrops[0]);
  if (!headings.length) continue;
  const heading=headings[0], h=bounds(heading), panel=visibleVerticalMedia(body,owner);
  if (!h || !panel || !fullyVisible(heading)) continue;
  // A point on this native heading overlaps the blank sibling's raw bounds.
  // Its explicit drawing order must put the heading in front of that sibling.
  const below=backdrops[0].a['drawing-order'], above=heading.a['drawing-order'];
  if (/^\d{1,5}$/.test(below) && /^\d{1,5}$/.test(above) && Number(below)<Number(above)) {
   headingBackdrops.set(heading,backdrops[0]);
  }
  const padding=12, width=96, x=Math.floor(h.x+(h.width-width)/2);
  const top=Math.max(panel.y,display.y+Math.ceil(display.height*.1))+padding;
  const bottom=Math.min(...choices.map(n=>bounds(n).y),panel.y+panel.height,display.y+Math.floor(display.height*.9))-padding;
  if (x<panel.x+padding || x+width>panel.x+panel.width-padding || h.y<top ||
      h.y+h.height>bottom || bottom-top<120) continue;
  const blocked=visible.some(n=>{
   if (n===owner || n===heading || n===backdrops[0]) return false;
   const interactive=n.a.clickable==='true' || n.a['long-clickable']==='true' || n.a.scrollable==='true' ||
    n.a.class==='android.widget.Button' || n.a.class==='android.widget.EditText';
   // Ignore only passive enclosing layout. A separate visible leaf could cover the lane.
   const b=bounds(n);
   if (!b) return true;
   if (!interactive && kids(n).length && !label(n)) return false;
   const overlaps=x-padding<b.x+b.width && b.x<x+width+padding && top-padding<b.y+b.height && b.y<bottom+padding;
   return overlaps && (interactive || !behindDiscover(n,b));
  });
  if (!blocked) candidates.push({bounds:{x,y:top,width,height:bottom-top},clipped:!sameBox(card,body)});
 }
 const polls=nativePollWheels(visible,owner,display,kids,behindDiscover);
 const voice=nativeVoiceWheel(visible,owner,display,kids,behindDiscover);
 const wheel=staticWheelFrame(visible,owner,display,geometry.discover,kids,headingBackdrops,measurementOnly,behindDiscover,polls,voice);
 if (wheel) {geometry.wheelPoint=wheel.point;geometry.scrollFrame=wheel.frame;}
 const pendingVideo=pendingVideoGutter(visible,owner,display,kids,behindDiscover,geometry.recoveryChromeKey,geometry.skip,geometry.discover);
 if(pendingVideo){geometry.pendingVideoWheel=pendingVideo.route;geometry.pendingVideoClock=pendingVideo.clock;}
 if (mediaSurface) return mediaSurface;
 if (candidates.length!==1) return null;
 geometry.newChoiceLane=candidates[0].clipped;
 return candidates[0].bounds;
}
// A compressed caption card can clip its Like before the native button begins.
// Its empty wrappers prove only the known layout; they never become a control.
function clippedCaptionVideo(visible,video,owner,kids) {
 const media=video.parent,card=media?.parent,outer=card?.parent,parts=kids(card);
 const [backdrop,heading,body,audio,like]=parts,button=kids(audio)[0],inner=kids(like)[0];
 const player=kids(media).find(n=>n!==video),frame=kids(player)[0],texture=kids(frame)[0];
 const forbidden=['long-clickable','scrollable','focused','checkable','checked','selected','password','editable','context-clickable'];
 const cleanNode=n=>n?.enabled&&n.visible&&n.a.package===PACKAGE&&!n.a['resource-id']&&!n.a.hint&&!n.a.text&&
  !forbidden.some(key=>n.a[key]==='true');
 const passive=n=>cleanNode(n)&&n.a.clickable==='false'&&n.a.focusable!=='true';
 const view=n=>passive(n)&&n.a.class==='android.view.View';
 const same=(a,b)=>Boolean(a&&b&&bounds(a)&&a.a.bounds===b.a.bounds);
 const inside=(a,b)=>a&&b&&a.x>=b.x&&a.y>=b.y&&a.x+a.width<=b.x+b.width&&a.y+a.height<=b.y+b.height;
 if(!card||outer?.parent!==owner||kids(outer).length!==1||parts.length!==5||body!==media||
    ![outer,card,backdrop,heading,media,video,audio,like,inner].every(view)||
    ![player,frame,texture].every(passive)||!same(outer,card)||!same(like,inner)||
    parts.some((n,i)=>n.a['drawing-order']!==String(i))||
    [[outer,0],[card,0],[video,0],[player,2],[frame,1],[texture,1]].some(([n,order])=>n.a['drawing-order']!==String(order))||
    kids(backdrop).length||kids(heading).length||kids(audio).length!==1||kids(like).length!==1||kids(inner).length||
    inner.a['drawing-order']!=='0'||button?.a['drawing-order']!=='0'||!cleanNode(button)||
    button.a.class!=='android.widget.Button'||button.a.clickable!=='true'||label(button)!=='Unmute video'||kids(button).length||
    !/^Video prompt: \S/.test(label(heading))||
    [outer,card,backdrop,media,audio,like,inner].some(label)||
    visible.some(n=>['Like video','Like video prompt'].includes(label(n))))return false;
 const c=bounds(card),m=bounds(media),v=bounds(owner),back=bounds(backdrop),title=bounds(heading),a=bounds(audio),b=bounds(button),clip=bounds(like);
 if(!c||!m||!v||!back||!a||!b||!clip||!fullyVisible(card)||!fullyVisible(heading)||!fullyVisible(like)||
    c.y!==v.y||c.y+c.height!==v.y+v.height||c.x!==m.x||c.width!==m.width||m.y+m.height!==c.y+c.height||
    back.x!==c.x||back.width!==c.width||back.y!==c.y||back.y+back.height!==m.y||back.height>c.width*.3||!inside(title,back))return false;
 // Native controls use a 136-wide wrapper around a 96-wide button, inset20.
 // The remaining visible band must end before that button could be visible.
 const scale=c.width/640;
 return a.x===c.x+32*scale&&a.y===m.y+8*scale&&a.width===576*scale&&a.height===96*scale&&
  b.x===c.x+8*scale&&b.y===a.y&&b.width===96*scale&&b.height===96*scale&&inside(b,m)&&
  clip.x+clip.width===c.x+c.width&&clip.width===136*scale&&clip.y>=m.y&&
  clip.y+clip.height===c.y+c.height&&clip.height<=20*scale;
}
// A video can supply navigation evidence without supplying identity or a Like target.
function videoScrollMedia(visible,name,skip) {
 const kids=n=>visible.filter(child=>child.parent===n);
 const inert=n=>n?.enabled&&n.visible&&n.a.clickable==='false'&&
  !['long-clickable','scrollable','focusable','focused','checkable','checked','selected','password'].some(k=>n.a[k]==='true');
 const videos=visible.filter(n=>n.a.class==='android.view.View'&&profileLabel(n,name,'video'));
 if(videos.length!==1||skip.a.class!=='android.widget.Button'||skip.a.clickable!=='true'||!skip.enabled||!fullyVisible(skip))return [];
 const [video]=videos,b=bounds(video),body=video.parent,parts=kids(body),player=parts.find(n=>n!==video);
 if(!inert(video)||!b||!fullyVisible(video)||kids(video).length||parts.length!==2||!inert(player)||label(player)||
    !(observedNativeWrapper(player,true)||/^[\w.]+\.ycl$/.test(player.a.class||'')))return [];
 const frames=kids(player),frame=frames[0],textures=frame?kids(frame):[],texture=textures[0],pb=bounds(player);
 if(frames.length!==1||frame.a.class!=='android.widget.FrameLayout'||!inert(frame)||label(frame)||
    textures.length!==1||texture.a.class!=='android.view.TextureView'||!inert(texture)||label(texture)||kids(texture).length||
    !pb||frame.a.bounds!==player.a.bounds||texture.a.bounds!==player.a.bounds||
    pb.y>b.y||pb.y+pb.height<b.y+b.height)return [];
 let owner=body;const wrappers=[];
 for(;owner&&owner.a.scrollable!=='true';owner=owner.parent){
  const box=bounds(owner);
  if(owner.a.class!=='android.view.View'||!inert(owner)||label(owner)||!box||box.x!==b.x||box.width!==b.width)return [];
  wrappers.push(owner);
 }
 if(!owner)return [];
 if(pb.x!==b.x||pb.width!==b.width){
  // This native square video reports full-viewport paint behind its inset card.
  // Only the observed horizontal expansion is accepted; navigation still uses
  // the named media bounds and the ordinary ownership/obstruction checks below.
  const viewport=bounds(owner),scale=b.width/640;
  if(player.a.class!=='y2m'||b.width!==b.height||!viewport||
     pb.x!==viewport.x||pb.width!==viewport.width||pb.y!==b.y||pb.height!==b.height||
     b.x!==viewport.x+40*scale||b.x+b.width!==viewport.x+viewport.width-40*scale||
     wrappers.some(n=>n.a.bounds!==video.a.bounds))return [];
 }
 const likes=visible.filter(n=>n.a.class==='android.widget.Button'&&['Like video','Like video prompt'].includes(label(n))&&sharesPhotoCard(video,n,owner));
 if(likes.length===0&&clippedCaptionVideo(visible,video,owner,kids))return [video];
 if(likes.length!==1||!likes[0].enabled||likes[0].a.clickable!=='true'||!fullyVisible(likes[0]))return [];
 const action=bounds(likes[0]);
 if(action.x<b.x||action.y<b.y||action.x+action.width>b.x+b.width||action.y+action.height>b.y+b.height)return [];
 return [video];
}
function discoverScrollSurfaces(visible, discover, media, skip, originalPhoto) {
 const tab = bounds(discover);
 if (!tab) return {review:null};
 // The full-width profile scroller shares its lower edge with the Discover navigation.
 const owners = visible.filter(n => {
  if (n.a.scrollable !== 'true') return false;
  const b = bounds(n);
  return b && b.x === 0 && b.width > tab.width && b.y + b.height === tab.y;
 });
 const compressed = owners.filter(n => {
  const b = bounds(n);
  return b.width > b.height;
 });
 let root = discover;
 while (root.parent?.tag === 'node') root = root.parent;
 const geometry={discover,skip,originalPhoto,wheelPoint:null,scrollFrame:null,newChoiceLane:false};
 return {
  // Existing reviews use an explicit surface only when a banner compresses the viewport.
  compressed:compressed.length ? mediaScrollSurface(visible, media, compressed, root, false) : undefined,
  review:discover.enabled && fullyVisible(discover) ? mediaScrollSurface(visible, media, owners, root, geometry) : null,
  recoveryChromeKey:geometry.recoveryChromeKey,recoveryDrag:geometry.recoveryDrag,
  wheelPoint:geometry.wheelPoint,scrollFrame:geometry.scrollFrame,newChoiceLane:geometry.newChoiceLane,
  pendingVideoWheel:geometry.pendingVideoWheel,pendingVideoClock:geometry.pendingVideoClock
 };
}
function mediaScrollSurface(visible, media, owners, root, alternate) {
 if (owners.length !== 1) return null;
 const [owner] = owners;
 const display = bounds(root), viewport = bounds(owner);
 if (owner.a.class !== 'android.view.View' || owner.a.clickable !== 'false' ||
     owner.a['long-clickable'] === 'true' || !owner.enabled || !fullyVisible(owner) ||
     !display || display.x !== viewport.x || display.width !== viewport.width) return null;
 if (alternate) {
  let ownerRoot=owner;
  while (ownerRoot.parent?.tag === 'node') ownerRoot=ownerRoot.parent;
  if (ownerRoot !== root) return null;
 }
 const surfaces = [];
 for (const item of media) {
  let parent = item.parent;
  while (parent && parent.a.scrollable !== 'true') parent = parent.parent;
  if (parent !== owner) return null;
  if (!item.enabled || item.a.clickable !== 'false' || item.a['long-clickable'] === 'true') continue;
  const b = alternate ? visibleVerticalMedia(item, owner) : fullyVisible(item) && bounds(item);
  if (!b || b.width < 96 || b.height < 120) continue;
  const x = Math.floor(b.x + b.width / 2), margin = alternate ? 8 : 0;
  // Only move through inert content. A floating button or a nested carousel can
  // share its coordinates even when it is a sibling outside the media subtree.
  const obstructed = visible.some(n => {
   if (n === owner || !(n.a.clickable === 'true' || n.a['long-clickable'] === 'true' || n.a.scrollable === 'true' ||
       n.a.class === 'android.widget.EditText' || n.a.class === 'android.widget.Button')) return false;
   const obstacle = bounds(n);
   return !obstacle || (x + margin >= obstacle.x && x - margin < obstacle.x + obstacle.width && b.y < obstacle.y + obstacle.height && obstacle.y < b.y + b.height);
  });
  if (!obstructed) surfaces.push(b);
 }
 const mediaSurface=surfaces.sort((a,b) => b.height - a.height)[0] || null;
 return alternate ? alternateScrollSurface(visible,owner,display,mediaSurface,alternate) : mediaSurface;
}
function sharesPhotoCard(photo, button, owner=null) {
 const box = bounds(photo);
 for (let p = photo.parent; p && p !== owner; p = p.parent) {
  const b = bounds(p);
  if (!b || b.x !== box.x || b.width !== box.width) continue;
  const sameImage=b.y===box.y&&b.height===box.height;
  // Captioned photos and videos keep their Like beside the media body in one card.
  const captionCard=['Like photo prompt','Like video prompt'].includes(label(button))&&b.y<box.y&&box.y-b.y<=box.width*.3&&b.y+b.height===box.y+box.height;
  if(!sameImage&&!captionCard)continue;
  for (let q = button.parent; q; q = q.parent) if (q === p) return true;
 }
 return false;
}
const label = node => clean(node.a['content-desc'] || node.a.text);
// Skip trims trailing name whitespace. In a possessive label it becomes
// one interior space after clean(). Keep the owner, punctuation and role exact.
function profileLabel(node,name,role,prefix='') {
 const text=label(node),owner=prefix+name,suffix="'s "+role;
 return text===owner+suffix||text===owner+' '+suffix;
}
// Discover can show a second fixed button above Skip. Recognize the pair
// only as background UI. Save must never become a vote or a scroll target.
function pairedSaveForLater(visible,skip,name,discover) {
 const matches=visible.filter(n=>profileLabel(n,name,'profile for later','Save '));
 if(matches.length!==1)return null;
 const save=matches[0],holder=save.parent,group=skip.parent;
 if(holder?.parent!==group||!control(save)||!control(skip)||!save.a['content-desc']||clean(save.a.text))return null;
 const children=parent=>visible.filter(n=>n.parent===parent);
 if(children(group).length!==2||children(holder).length!==1||children(save).length||children(skip).length)return null;
 if([holder,group].some(n=>n.a.class!=='android.view.View'||label(n)||n.a.clickable!=='false'||n.a.focusable==='true')||
    [save,skip,holder,group].some(n=>['long-clickable','scrollable','checkable','selected','password'].some(key=>n.a[key]==='true')))return null;
 const a=bounds(save),b=bounds(skip),pair=bounds(group),tab=bounds(discover),display=bounds(visible[0]);
 if(!tab||!display||tab.x!==0||tab.width>display.width/4||a.x+a.width>tab.width||b.y+b.height>tab.y)return null;
 const gap=b.y-a.y-a.height;
 if(holder.a.bounds!==save.a.bounds||pair.x!==a.x||pair.y!==a.y||pair.width!==a.width||pair.y+pair.height!==b.y+b.height||
    a.x!==b.x||a.width!==a.height||a.width!==b.width||a.height!==b.height||gap<=0||gap>=a.height)return null;
 for(const n of visible){
  if(!label(n).startsWith('Like ')||n.a.class!=='android.widget.Button')continue;
  const c=bounds(n);
  if(c&&c.x<a.x+a.width&&c.x+c.width>a.x&&c.y<a.y+a.height&&c.y+c.height>a.y)return null;
 }
 return save;
}
function control(node, allowCompose = false) {
 if (!node || !node.enabled || !fullyVisible(node) || (!allowCompose && (node.a.clickable !== 'true' || node.a.class !== 'android.widget.Button'))) return null;
 return { key: hash([label(node), node.a['resource-id'], bounds(node)]), bounds: bounds(node), label: label(node) };
}
const discoverTabNames = ['Discover', 'Standouts', 'Likes You', 'Matches', 'Profile Hub'];
const matchesMessageCount = /^Matches, (?:1 new message|(?:[2-9]|[1-9]\d+) new messages)$/;
const likesLikeCount = /^Likes You, (?:1 new like|(?:[2-9]|[1-9]\d+) new likes)$/;
// These observed wrapper names identify candidate roles only. Each caller must
// still prove its complete inert subtree, ownership and geometry. The older
// `ycl` player remains scoped to video recognition, not newer loading wrappers.
const observedNativeWrapper=(node,legacyVideo=false)=>['rol','y2m'].includes(node?.a.class)||(legacyVideo&&node?.a.class==='ycl');
// Both native Discover placeholders keep the same contiguous row of five tabs.
function discoverNavigation(find, minY) {
 const tabs = [];
 let previous;
 for (const [index, text] of discoverTabNames.entries()) {
  const matches = find(text).filter(node => index !== 0 || node.a.class === 'android.view.View');
  if (matches.length !== 1) return null;
  const item = matches[0], tab = item.parent, box = bounds(item), tabBox = tab && bounds(tab);
  if (item.a.class !== 'android.view.View' || item.a.clickable !== 'false' || !item.enabled || !fullyVisible(item) ||
      tab?.a.class !== 'android.view.View' || !tab.enabled || !fullyVisible(tab) ||
      tab.a.clickable !== (index === 0 ? 'false' : 'true') || (tab.a.selected === 'true') !== (index === 0) ||
      !box || !tabBox || box.x !== tabBox.x || box.y !== tabBox.y || box.width !== tabBox.width || box.height !== tabBox.height || box.y < minY) return null;
  if (previous && (tab.parent !== tabs[0].parent || box.x !== previous.x + previous.width || box.y !== previous.y || box.height !== previous.height)) return null;
  tabs.push(tab);
  previous = box;
 }
 return tabs;
}
function blankDiscoverShell(visible, find) {
 const discover = find('Discover');
 if (discover.length !== 2) return false;
 const header = discover.find(n => n.a.class === 'android.widget.TextView');
 if (!header || header.a.clickable !== 'false' || !header.enabled || !fullyVisible(header)) return false;
 // Unread counts replace only their corresponding native tab labels.
 // The Retry form still requires its separately verified navigation labels.
 const badges=[['Likes You',likesLikeCount],['Matches',matchesMessageCount]]
  .map(([name,pattern])=>({name,nodes:visible.filter(n=>pattern.test(label(n)))}));
 if(badges.some(({nodes})=>nodes.length>1||nodes.some(badge=>
  badge.a['content-desc']!==label(badge)||clean(badge.a.text)||badge.a.focusable==='true'||
  badge.a['long-clickable']==='true'||badge.a.checkable==='true'||visible.some(n=>n.parent===badge))))return false;
 const box = bounds(header);
 const tabs=discoverNavigation(text=>{
  const badge=badges.find(item=>item.name===text)?.nodes[0];
  return find(badge?label(badge):text);
 },box.y+box.height);
 if (!tabs || visible.filter(n => label(n)).length !== 6) return false;
 // Observed native builds use matching `rol` or `y2m` wrappers around content
 // and navigation. Each pair must retain the same inert, owned structure.
 const wrappers=visible.filter(n=>observedNativeWrapper(n)),knownWrappers=new Set();
 const children=n=>visible.filter(child=>child.parent===n),sameBox=(a,b)=>a?.a.bounds===b?.a.bounds;
 const inert=n=>n?.enabled&&n.visible&&fullyVisible(n)&&!label(n)&&!n.a.hint&&!n.a['resource-id']&&n.a.editable!=='true'&&n.a['context-clickable']!=='true'&&
  ['clickable','focusable','focused','scrollable','long-clickable','checkable','checked','selected','password'].every(k=>n.a[k]==='false');
 const within=(node,owner)=>{for(let p=node;p;p=p.parent)if(p===owner)return true;return false};
 if(wrappers.length){
  if(wrappers.length!==2||wrappers[0].a.class!==wrappers[1].a.class)return false;
  for(const [index,wrapper]of wrappers.entries()){
   const parts=children(wrapper),child=parts[0],parent=wrapper.parent;
   if(!inert(wrapper)||parent?.a.class!=='android.view.View'||!inert(parent)||parts.length!==1||!inert(child)||!sameBox(wrapper,child))return false;
   if(index===0){
    const nested=children(child);
    if(child.a.class!=='android.widget.FrameLayout'||nested.length!==1||nested[0].a.class!=='androidx.compose.ui.platform.ComposeView'||
       !inert(nested[0])||!sameBox(child,nested[0])||!sameBox(wrapper,parent)||!within(header,wrapper))return false;
   }else if(child.a.class!=='androidx.compose.ui.platform.ComposeView'||!tabs.every(tab=>within(tab,wrapper)))return false;
   knownWrappers.add(wrapper);
  }
 }
 const otherTabs = new Set(tabs.slice(1));
 const containers = /^(?:android\.(?:view\.(?:View|ViewGroup)|widget\.(?:FrameLayout|LinearLayout))|(?:[\w.]+\.)?(?:ComposeView|ycl))$/;
 return visible.every(n => (n === header || knownWrappers.has(n) || containers.test(n.a.class || '')) && n.a.scrollable !== 'true' &&
  (n.a.selected === 'true') === (n === tabs[0]) && (n.a.clickable === 'true') === otherTabs.has(n) &&
  !(clean(n.a.text) && clean(n.a['content-desc']) && clean(n.a.text) !== clean(n.a['content-desc'])));
}
function emptyNativeSheet(nodes){
 // Compose can leave only its full-window dismissal backdrop accessible.
 // Recognize the complete observed shell for navigation recovery, never tapping.
 const classes=['FrameLayout','FrameLayout','FrameLayout','ViewGroup','View','View','View','View'];
 const allowed=new Set(['index','text','resource-id','class','package','content-desc','checkable','checked','clickable',
  'enabled','focusable','focused','scrollable','long-clickable','password','selected','bounds','drawing-order','hint','visible-to-user']);
 const frame=nodes.length===8&&bounds(nodes[0]);
 if(!frame||nodes[0].parent?.a.rotation!=='0'||frame.x!==0||frame.y!==0||frame.width<320||frame.height<=frame.width)return false;
 return nodes.every((n,i)=>n.parent===(i?nodes[i-1]:nodes[0].parent)&&(i>0||n.parent?.tag==='hierarchy')&&
  n.a.class==='android.'+(i<3?'widget.':'view.')+classes[i]&&n.a.package===PACKAGE&&n.a.index==='0'&&
  n.a['resource-id']===(i===2?'android:id/content':'')&&n.a['drawing-order']===String(i>=1&&i<=3?1:0)&&
  n.a.bounds===nodes[0].a.bounds&&n.enabled&&n.visible&&fullyVisible(n)&&n.a.enabled==='true'&&
  (n.a['visible-to-user']===undefined||n.a['visible-to-user']==='true')&&
  n.a.clickable===(i===7?'true':'false')&&n.a['content-desc']===(i===7?'Close sheet':'')&&
  n.a.text===''&&n.a.hint===''&&['checkable','checked','focusable','focused','scrollable','long-clickable','password','selected'].every(k=>n.a[k]==='false')&&
  Object.keys(n.a).every(k=>allowed.has(k)));
}
// A clipped named video may anchor its sibling's clock without being tall enough
// to scroll. This observation-only proof never supplies a media/action target.
function videoClockAnchor(nodes,name) {
 const kids=n=>nodes.filter(child=>child.parent===n),box=bounds;
 const inert=(n,type='android.view.View')=>n?.a.class===type&&n.enabled&&n.visible&&!clean(n.a.text)&&!n.a.hint&&
  !['clickable','scrollable','long-clickable','focusable','focused','checkable','checked','selected','password','editable','context-clickable'].some(k=>n.a[k]==='true');
 const blank=n=>inert(n)&&!label(n),same=(a,b)=>Boolean(a&&b&&a.a.bounds===b.a.bounds);
 const matches=nodes.filter(n=>profileLabel(n,name,'video'));if(matches.length!==1)return null;
 const [video]=matches,body=video.parent,card=body?.parent,wrapper=card?.parent,owner=wrapper?.parent;
 const [title,content,actions]=kids(card),[media,player]=kids(body),frame=kids(player)[0],texture=kids(frame)[0];
 const inner=kids(actions)[0],button=kids(inner)[0];
 if(!inert(video)||kids(video).length||!blank(body)||!blank(card)||!blank(wrapper)||
    owner?.a.class!=='android.view.View'||owner.a.scrollable!=='true'||kids(wrapper).length!==1||
    kids(card).length!==3||content!==body||!blank(title)||kids(title).length||
    kids(body).length!==2||media!==video||!observedNativeWrapper(player,true)||!inert(player,player.a.class)||label(player)||
    kids(player).length!==1||!inert(frame,'android.widget.FrameLayout')||label(frame)||kids(frame).length!==1||
    !inert(texture,'android.view.TextureView')||label(texture)||kids(texture).length||!same(player,frame)||!same(frame,texture)||
    !blank(actions)||!blank(inner)||kids(actions).length!==1||kids(inner).length!==1||
    button?.a.class!=='android.widget.Button'||!['Like video','Like video prompt'].includes(label(button))||
    !button.enabled||!button.visible||button.a.clickable!=='true'||!['true','false'].includes(button.a.focusable)||kids(button).length||
    clean(button.a.text)||button.a.hint||['scrollable','long-clickable','focused','checkable','checked','selected','password','editable','context-clickable'].some(k=>button.a[k]==='true')||
    !same(video,body)||!same(body,card)||!fullyVisible(video))return null;
 const v=box(video),outer=box(wrapper),port=box(owner),paint=box(player),heading=box(title),a=box(actions),i=box(inner),b=box(button);
 if(!v||!outer||!port||!paint||!heading||!a||!i||!b||v.width<160)return null;
 const scale=v.width/640,end=v.y+v.height,right=v.x+v.width;
 if(v.y!==port.y||outer.x!==v.x||outer.width!==v.width||outer.y!==v.y-48*scale||outer.y+outer.height!==end||
    heading.x!==v.x||heading.y!==outer.y||heading.width>v.width||heading.y+heading.height!==v.y||
    paint.x!==v.x||paint.width!==v.width||paint.y>v.y||paint.y+paint.height<end||
    a.x!==right-136*scale||a.width!==136*scale||a.y!==Math.max(outer.y,end-136*scale)||a.y+a.height!==end||
    i.x!==a.x||i.width!==a.width||i.y!==Math.max(v.y,a.y)||i.y+i.height!==end||
    b.x!==right-116*scale||b.width!==96*scale||b.y!==Math.max(outer.y,end-116*scale)||b.y+b.height!==end-20*scale)return null;
 return video;
}
function clippedVideoClockParents(nodes,photoCard=null,reviewVideo=null,expanded=false) {
 const children=new Map();
 for(const n of nodes){if(!children.has(n.parent))children.set(n.parent,[]);children.get(n.parent).push(n)}
 const kids=n=>children.get(n)||[],inert=(n,type='android.view.View')=>n?.a.class===type&&n.enabled&&n.visible&&!clean(n.a.text)&&
  !['clickable','scrollable','long-clickable','focusable','focused','checkable','checked','selected','password'].some(k=>n.a[k]==='true');
 const sameBox=(a,b)=>a&&b&&['x','y','width','height'].every(k=>a[k]===b[k]);
 const parents=[];
 for(const timer of nodes){
  if(!inert(timer)||!/^Elapsed time: \d+ seconds?$/.test(timer.a['content-desc']||'')||kids(timer).length||!fullyVisible(timer))continue;
  const clock=timer.parent,card=clock?.parent,wrapper=card?.parent,viewport=wrapper?.parent;
  if(!inert(clock)||label(clock)||kids(clock).length!==1||!inert(card)||label(card)||!inert(wrapper)||label(wrapper)||
    kids(wrapper).length!==1||viewport?.a.class!=='android.view.View'||viewport.a.scrollable!=='true')continue;
  const content=kids(card),five=expanded&&content.length===5,four=expanded&&content.length===4,
   [body,overlay]=content,controls=content[five||four?3:2];
  const parts=kids(body),[media,player]=parts,frame=kids(player)[0],texture=kids(frame)[0];
  if((content.length!==3&&!five&&!four)||controls!==clock||body?.a.class!=='android.view.View'||!body.enabled||!body.visible||label(body)||
    body.a.clickable!=='true'||body.a.focusable!=='true'||['scrollable','long-clickable','focused','checkable','checked','selected','password'].some(k=>body.a[k]==='true')||
    !inert(overlay)||label(overlay)||kids(overlay).length||parts.length!==2||!inert(media)||kids(media).length||!/^Video prompt: \S/.test(label(media))||
    !(observedNativeWrapper(player,true)&&inert(player,player.a.class))||label(player)||kids(player).length!==1||!inert(frame,'android.widget.FrameLayout')||label(frame)||kids(frame).length!==1||
    !inert(texture,'android.view.TextureView')||label(texture)||kids(texture).length)continue;
  if(expanded&&[timer,clock,card,wrapper,body,overlay,media,player,frame,texture]
    .some(n=>n.a.hint||n.a.editable==='true'||n.a['context-clickable']==='true'))continue;
  const box=bounds(card),port=bounds(viewport),paint=bounds(player),cover=bounds(overlay),selected=photoCard&&bounds(photoCard);
  if(!box||!port||!paint||box.width<160||box.y+box.height!==port.y+port.height||port.height<=box.height||
    ![body,wrapper,media].every(n=>sameBox(bounds(n),box))||!sameBox(bounds(frame),paint)||!sameBox(bounds(texture),paint)||
    paint.y>box.y||paint.y+paint.height<=box.y+box.height)continue;
  if(paint.x!==box.x||paint.width!==box.width){
   // The captured three-child player paints across the display while its media,
   // shade and clock remain clipped to the native card. Admit only that exact
   // geometry; only elapsed seconds are normalized, never paint or action bounds.
   const display=bounds(nodes[0]),scale=box.width/640,end=box.y+box.height;
   const rect=(n,x,y,width,height)=>sameBox(bounds(n),{x,y,width,height});
   const subtree=[wrapper,card,body,media,player,frame,texture,overlay,clock,timer];
   if(content.length!==3||box.height>=box.width/2||!sameBox(cover,box)||!display||
      !viewport.enabled||!fullyVisible(viewport)||viewport.a.clickable!=='false'||
      ['long-clickable','focusable','focused','checkable','checked','selected','password','editable','context-clickable'].some(k=>viewport.a[k]==='true')||
      viewport.a.hint||clean(viewport.a.text)||label(viewport)||viewport.a['resource-id']||
      port.x!==display.x||port.width!==display.width||end!==display.y+display.height-168*scale||
      box.x!==display.x+40*scale||box.x+box.width!==display.x+display.width-40*scale||
      paint.x!==display.x||paint.width!==display.width||paint.y!==box.y||paint.y+paint.height!==display.y+display.height||
      !rect(clock,box.x+32*scale,box.y+8*scale,box.width-64*scale,Math.min(96*scale,box.height-8*scale))||
      !rect(timer,box.x+box.width-95*scale,box.y+32*scale,63*scale,48*scale)||
      subtree.some(n=>n.a.hint||n.a.editable==='true'||n.a['context-clickable']==='true'||n.a['resource-id'])||
      subtree.some((n,i)=>n.a['drawing-order']!==['1','0','0','0','2','1','1','1','2','0'][i]))continue;
  }
  if(four){
   // This clipped native card exposes both shades and its clock, while its
   // footer remains below Discover. Its separately owned named sibling is
   // still required below; this only removes elapsed seconds from freshness.
   const [,top,bottom]=content,scale=box.width/640,end=box.y+box.height,display=bounds(nodes[0]);
   const rect=(n,x,y,width,height)=>sameBox(bounds(n),{x,y,width,height});
   if(!inert(bottom)||label(bottom)||bottom.a.hint||bottom.a.editable==='true'||bottom.a['context-clickable']==='true'||
      kids(bottom).length||content.some((n,i)=>n.a['drawing-order']!==String(i))||timer.a['drawing-order']!=='0'||
      [timer,clock,card,wrapper,body,top,bottom,media,player,frame,texture].some(n=>n.a['resource-id'])||
      !display||paint.y!==box.y-88*scale||paint.y+paint.height!==display.y+display.height||
      end<=box.y+720*scale||end>box.y+824*scale||
      !rect(top,box.x,box.y,box.width,240*scale)||
      !rect(bottom,box.x,box.y+720*scale,box.width,end-(box.y+720*scale))||
      !rect(clock,box.x+32*scale,box.y+8*scale,box.width-64*scale,96*scale)||
      !rect(timer,box.x+box.width-95*scale,box.y+32*scale,63*scale,48*scale))continue;
  }
  if(five){
   const [,top,bottom,,footer]=content,[left,right]=kids(footer),inner=kids(right)[0],button=kids(inner)[0];
   const scale=box.width/640,end=box.y+box.height,paintEnd=paint.y+paint.height;
   const rect=(n,x,y,width,height)=>sameBox(bounds(n),{x,y,width,height});
   const blank=n=>inert(n)&&!label(n)&&!n.a.hint&&n.a.editable!=='true'&&n.a['context-clickable']!=='true';
   const footerY=paintEnd-136*scale;
   if(![top,bottom,footer,left,right,inner].every(blank)||kids(top).length||kids(bottom).length||kids(left).length||
      kids(footer).length!==2||kids(right).length!==1||kids(inner).length!==1||
      content.some((n,i)=>n.a['drawing-order']!==String(i))||
      paint.y!==box.y||paint.height!==960*scale||
      !rect(top,box.x,box.y,box.width,240*scale)||!rect(bottom,box.x,paintEnd-240*scale,box.width,end-(paintEnd-240*scale))||
      !rect(clock,box.x+32*scale,box.y+8*scale,box.width-64*scale,96*scale)||
      !rect(footer,box.x,footerY,box.width,end-footerY)||!rect(left,box.x,footerY,box.width-148*scale,end-footerY)||
      !rect(right,box.x+box.width-136*scale,footerY,136*scale,end-footerY)||!sameBox(bounds(right),bounds(inner))||
      button?.a.class!=='android.widget.Button'||label(button)!=='Like'||!button.enabled||!button.visible||
      button.a.clickable!=='true'||button.a.focusable!=='true'||kids(button).length||button.a.hint||clean(button.a.text)||
      ['scrollable','long-clickable','focused','checkable','checked','selected','password','editable','context-clickable'].some(k=>button.a[k]==='true')||
      !rect(button,box.x+box.width-116*scale,footerY+20*scale,96*scale,end-footerY-20*scale)||
      end-footerY<=20*scale||end-footerY>=116*scale)continue;
  }
  const clipped=box.height<box.width/2&&sameBox(cover,box);
  // Opening the native photo form exposes more of the lower video, whose inert
  // overlay can be shorter than its card. Bind that timer to a separate sibling
  // below the already-verified form; it never supplies profile or action proof.
  const belowPhotoForm=photoCard?.parent===viewport&&photoCard!==wrapper&&selected&&
    selected.x===box.x&&selected.width===box.width&&selected.y+selected.height<=box.y&&box.height<box.width&&
    cover&&cover.x===box.x&&cover.y===box.y&&cover.width===box.width&&cover.height<=box.height;
  // A verified, named video can provide a safe observation lane while a taller
  // video prompt below it keeps playing. Its clock is not profile evidence.
  let videoCard=reviewVideo;
  while(videoCard&&videoCard.parent!==viewport)videoCard=videoCard.parent;
  const video=reviewVideo&&bounds(reviewVideo);
  const belowReviewVideo=videoCard&&videoCard!==wrapper&&inert(videoCard)&&!label(videoCard)&&video&&
    video.x===box.x&&video.width===box.width&&video.y+video.height<=box.y&&(expanded||box.height<box.width)&&
    cover&&cover.x===box.x&&cover.y===box.y&&cover.width===box.width&&cover.height<=box.height;
  if(five||four?!belowReviewVideo:!clipped&&!belowPhotoForm&&!belowReviewVideo)continue;
  parents.push(clock);
 }
 return parents;
}
function readScreen(xml, { platform = 'hinge', foreground, photoIdentity, commentText } = {}) {
 const result = { platform, kind: 'blocked', name: '', identity: null, screenKey: null, context: { name: '', bio: '', history: '' }, photos: [], prompts: [], controls: blankControls(), composerText: '', composerTextVerified: false, emptyConversation: false, reason: '' };
 const block = reason => ({ ...result, kind: 'blocked', controls: blankControls(), reason });
 if(platform==='bumble')return require('./bumble-screen.cjs')(xml,{foreground,photoIdentity},{parse,bounds,fullyVisible,label,control,hash,result,block});
 if (platform !== 'hinge') return { ...result, kind: 'unsupported', reason: 'Screen reading is not verified for this platform.' };
 if (foreground !== PACKAGE) return block('Hinge must be the selected device foreground app.');
 let nodes; try { nodes = parse(xml); } catch (error) { return block(error.message); }
 // A nearby playing video updates its inert accessibility timer even while the selected photo is unchanged.
 // Normalize only that observed metadata; keep all geometry, other text and actionable attributes in the hash.
 const videoContainers=new Set(nodes.filter(n=>n.a.class==='android.widget.Button'&&n.enabled&&n.visible&&n.a.clickable==='true'&&label(n)==='Unmute video'&&n.parent?.a.class==='android.view.View').map(n=>n.parent));
 // A clipped video prompt omits Unmute. Its native texture and timer must still share the exact visible card.
 for(const parent of clippedVideoClockParents(nodes))videoContainers.add(parent);
 const screenRevision=()=>hash(nodes.map(n=>n.a.class==='android.view.View'&&n.a.clickable==='false'&&n.a.scrollable==='false'&&!clean(n.a.text)&&videoContainers.has(n.parent)&&/^Elapsed time: \d+ seconds?$/.test(n.a['content-desc']||'')?{...n.a,'content-desc':'Elapsed time: <playing>'}:n.a));
 result.screenKey=screenRevision();
 if (!nodes.length || nodes.some(n => n.a.package && n.a.package !== PACKAGE)) return block('Another app or system overlay is visible. Return to Hinge.');
 if (nodes.some(n => /(?:^|\.)(?:Dialog|AlertDialog|PopupWindow)$/.test(n.a.class || '') || /:id\/(?:alertTitle|button1|permission_allow_button)$/.test(n.a['resource-id'] || ''))) return block('A dialog requires user attention.');
 const visible = nodes.filter(n => n.visible), find = text => visible.filter(n => label(n) === text);
 if(emptyNativeSheet(nodes))return {...block('Hinge exposed an empty sheet. Waiting to restore native screen details.'),emptySheetKey:result.screenKey};
 if (find('No network connection').length) return block('No network connection. Restore connectivity and read the screen again.');
 const turnTitle='Too many people are waiting for your reply';
 const turnBody='8 or more people are waiting for your response. Reply or end the conversation with these matches, then you can send likes. Research shows this leads to more dates.';
 if(find(turnTitle).length){
  const expected=new Set([turnTitle,turnBody,'View matches','Learn more','Close sheet']);
  if([...expected].some(text=>find(text).length!==1)||visible.some(n=>(label(n)&&!expected.has(label(n)))||/EditText$/.test(n.a.class||'')||n.a.password==='true'))return block('The Hinge account-limit sheet is not verified.');
  const title=find(turnTitle)[0],body=find(turnBody)[0],close=find('Close sheet')[0],sheet=title.parent;
  const inside=(inner,outer)=>inner&&outer&&inner.x>=outer.x&&inner.y>=outer.y&&inner.x+inner.width<=outer.x+outer.width&&inner.y+inner.height<=outer.y+outer.height;
  const text=n=>n.a.class==='android.widget.TextView'&&n.enabled&&n.a.clickable==='false';
  if(sheet?.a.class!=='android.widget.ScrollView'||body.parent!==sheet||!text(title)||!text(body)||!fullyVisible(title)||!fullyVisible(body)||
    close.a.class!=='android.view.View'||close.a.clickable!=='true'||!close.enabled||!fullyVisible(close)||sheet.parent?.parent?.parent!==close.parent)
   return block('The Hinge account-limit sheet is not verified.');
  const rows=['View matches','Learn more'].map(value=>find(value)[0].parent),clicks=new Set([close,...rows]);
  const sheetBox=bounds(sheet),closeBox=bounds(close),titleBox=bounds(title),bodyBox=bounds(body);
  if(!sheetBox||!closeBox||closeBox.x!==sheetBox.x||closeBox.width!==sheetBox.width||closeBox.y!==sheetBox.y+sheetBox.height||
    titleBox.y+titleBox.height>bodyBox.y||visible.some(n=>n.a.clickable==='true'&&!clicks.has(n)))return block('The Hinge account-limit controls are not verified.');
  for(const [i,row]of rows.entries()){
   const children=visible.filter(n=>n.parent===row),caption=find(i?'Learn more':'View matches')[0],button=children.find(n=>n.a.class==='android.widget.Button');
   if(row?.parent!==sheet||row.a.class!=='android.view.View'||row.a.clickable!=='true'||!row.enabled||!inside(bounds(row),sheetBox)||
     children.length!==2||!button||!button.enabled||button.a.clickable!=='false'||label(button)||!text(caption)||
     !inside(bounds(caption),bounds(row))||!inside(bounds(button),bounds(row))||bounds(row).y<bodyBox.y+bodyBox.height)
    return block('The Hinge account-limit controls are not verified.');
  }
  // This is an account restriction, not a dismissible promotion or a failed Like.
  // Expose no navigation, messaging, dismissal or voting controls.
  result.kind='accountLimit';result.accountLimit='hingeYourTurn';
  result.reason='Hinge Your Turn Limits: reply to waiting matches or end conversations in Hinge, then return to Discover and resume. SpicySwipe will not reply or end conversations for you.';
  return result;
 }
 const offerTitle='Send a Rose instead?',offerBody='Upgrade your Like to a Rose to be seen first and increase your chance of a match.';
 if(find(offerTitle).length||find('Send Like anyway').length){
  const title=find(offerTitle),body=find(offerBody),ordinary=find('Send Like anyway'),rose=find('Send a Rose'),close=find('Close sheet');
  if([title,body,ordinary,rose,close].some(a=>a.length!==1))return block('The Rose offer is ambiguous.');
  const normal=ordinary[0],normalButton=normal.parent,roseButton=rose[0].parent,sheet=normalButton?.parent;
  if(sheet?.a.class!=='android.widget.ScrollView'||title[0].parent?.parent!==sheet||body[0].parent!==sheet||roseButton?.parent!==sheet)return block('The ordinary Like must belong to the recognized Rose offer.');
  const expected=new Set([offerTitle,offerBody,'Send Like anyway','Send a Rose','Close sheet']);
  if(visible.some(n=>label(n)&&!expected.has(label(n))))return block('An unfamiliar offer requires attention.');
  const clicks=new Set([normalButton,roseButton,close[0]]);
  if(visible.some(n=>n.a.clickable==='true'&&!clicks.has(n)))return block('An unfamiliar offer control requires attention.');
  for(const [text,button]of [[normal,normalButton],[rose[0],roseButton]]){
   const children=visible.filter(n=>n.parent===button);
   if(text.a.class!=='android.widget.TextView'||button.a.class!=='android.view.View'||button.a.clickable!=='true'||!button.enabled||!fullyVisible(text)||children.length!==2||children.filter(n=>n.a.class==='android.widget.Button'&&n.enabled&&fullyVisible(n)).length!==1)return block('The ordinary Like offer control is unavailable.');
  }
  if(!close[0].enabled||close[0].a.clickable!=='true'||!fullyVisible(close[0]))return block('The offer overlay is not verified.');
  const action=control(normalButton,true);if(!action)return block('The normal Like button is outside the visible sheet.');
  result.kind='likeOffer';result.identity=hash(['hinge-rose-offer',result.screenKey]);result.controls.sendLike={...action,label:'Send Like anyway'};
  result.reason='Rose offer: continue with a normal Like.';return result;
 }
 const errorTitle='Something went wrong',errorBody="Oops, something's gone wrong. Let's give it another try.";
 if(find(errorTitle).length||find(errorBody).length||find('Try again').length){
  const required=[errorTitle,errorBody,'Try again'];
  const expected=new Set([...required,...discoverTabNames]);
  // Unread counts replace only an inert label in its own native navigation tab.
  // The complete Retry form and row still have to pass their independent checks.
  const badges=[['Likes You',likesLikeCount,2],['Matches',matchesMessageCount,3]]
   .map(([name,pattern,index])=>({name,index,nodes:visible.filter(n=>pattern.test(label(n)))}));
  const passiveBadge=n=>n.a.class==='android.view.View'&&n.enabled&&fullyVisible(n)&&n.a.clickable==='false'&&
   n.a['content-desc']===label(n)&&!clean(n.a.text)&&!visible.some(child=>child.parent===n)&&
   !['focusable','focused','long-clickable','scrollable','checkable','checked','selected','password','editable','context-clickable'].some(key=>n.a[key]==='true');
  if(badges.some(b=>b.nodes.length>1||(b.nodes.length&&find(b.name).length)||b.nodes.some(n=>!passiveBadge(n)))||
   required.some(text=>find(text).length!==1)||visible.some(n=>(label(n)&&!expected.has(label(n))&&!badges.some(b=>b.nodes.includes(n)))||/EditText/.test(n.a.class||'')))return block('The Discover retry screen is not verified.');
  const title=find(errorTitle)[0],body=find(errorBody)[0],retry=find('Try again')[0],button=retry.parent,sheet=button?.parent;
  const inertText=n=>n.a.class==='android.widget.TextView'&&n.a.clickable==='false'&&n.enabled&&fullyVisible(n);
  if(![title,body,retry].every(inertText)||sheet?.a.class!=='android.widget.ScrollView'||title.parent?.parent!==sheet||body.parent!==sheet||button.a.class!=='android.view.View'||button.a.clickable!=='true'||!button.enabled||!fullyVisible(button))return block('The native Discover retry control is unavailable.');
  const children=visible.filter(n=>n.parent===button),native=children.filter(n=>n.a.class==='android.widget.Button');
  const b=bounds(button),s=bounds(sheet),t=bounds(title),bodyBox=bounds(body),nativeBox=native.length===1&&bounds(native[0]);
  if(children.length!==2||native.length!==1||native[0].a.clickable!=='false'||label(native[0])||!native[0].enabled||!fullyVisible(native[0])||!nativeBox||nativeBox.x!==b.x||nativeBox.y!==b.y||nativeBox.width!==b.width||Math.abs(nativeBox.height-b.height)>1||t.y+t.height>bodyBox.y||bodyBox.y+bodyBox.height>b.y)return block('The native Discover retry bounds are not verified.');
  const discover=find('Discover'),headers=discover.filter(n=>n.a.class==='android.widget.TextView'),tabs=discover.filter(n=>n.a.class==='android.view.View');
  if(discover.length!==2||headers.length!==1||tabs.length!==1||!inertText(headers[0])||bounds(headers[0]).y+bounds(headers[0]).height>s.y)return block('The Discover retry header is not verified.');
  const tabRow=discoverNavigation(text=>{
   const badge=badges.find(b=>b.name===text)?.nodes[0];return find(badge?label(badge):text);
  },s.y+s.height);
  if(!tabRow||badges.some(b=>b.nodes.some(n=>n.parent!==tabRow[b.index])))return block('The Discover retry navigation is not verified.');
  const clicks=new Set([button,...tabRow.slice(1)]);
  if(visible.some(n=>(n.a.clickable==='true'&&!clicks.has(n))||(/Button$/.test(n.a.class||'')&&n!==native[0])))return block('An unfamiliar control covers the Discover retry screen.');
  const action=control(button,true);if(!action)return block('The Discover retry target is unavailable.');
  result.kind='feedError';result.controls.retry={...action,label:'Try again'};result.reason='Discover could not load. Retry is available.';return result;
 }
 if(blankDiscoverShell(visible,find)){
  result.kind='feedLoading';result.reason='Waiting for Discover to load.';return result;
 }
 const emptyTitle="You've seen everyone for now",emptyBody='Try changing your filters so more people match your criteria—or check back later!';
 if(find(emptyTitle).length){
  const nav=find('Discover'),required=[emptyTitle,emptyBody,'Change filters','Review skipped profiles'];
  const labels=new Set([...required,'Discover','Standouts','Likes You','Matches','Profile Hub','Dating Preferences','Signals filter, Off','Age filter options','Height filter options','Dating intentions filter options']);
  // Likes and messages change independently of the exhausted Discover queue.
  // Each inert badge must belong to its own tab in the complete native row.
  const badges=[['Likes You',likesLikeCount,2],['Matches',matchesMessageCount,3]]
   .map(([name,pattern,index])=>({name,index,nodes:visible.filter(n=>pattern.test(label(n)))}));
  const tabRow=discoverNavigation(text=>{
   const badge=badges.find(item=>item.name===text);
   return find(badge?.nodes.length===1?label(badge.nodes[0]):text);
  },0);
  const navigationBadge=n=>{
   const badge=badges.find(item=>item.nodes.includes(n));
   return badge?.nodes.length===1&&tabRow?.[badge.index]===n.parent&&n.enabled&&n.a.class==='android.view.View'&&n.a.clickable==='false'&&
    !['focusable','focused','checkable','checked','selected','long-clickable','scrollable','password'].some(key=>n.a[key]==='true')&&
    !visible.some(child=>child.parent===n)&&!(clean(n.a.text)&&clean(n.a['content-desc'])&&clean(n.a.text)!==clean(n.a['content-desc']));
  };
  if(nav.length!==1||![nav[0],nav[0].parent].some(n=>n?.a.selected==='true')||required.some(text=>find(text).length!==1||!fullyVisible(find(text)[0]))||visible.some(n=>(label(n)&&!labels.has(label(n))&&!navigationBadge(n))||/EditText/.test(n.a.class||'')))return block('Empty Discover screen is not verified.');
  result.kind='empty';result.reason='Waiting for profiles. Your filters are unchanged.';return result;
 }
 const safeViewLabels = new Set(['Discover','Standouts','Likes You','Matches','Profile Hub','Signals','Benefits','Like photo','Like prompt','Undo last skip','More','Selfie Verified','Dating Preferences']);
 if (visible.some(n => n.enabled && n.a.clickable === 'true' && n.a.class === 'android.view.View' && label(n) && !safeViewLabels.has(label(n)) && !/^Skip .+/.test(label(n)))) return block('An unfamiliar overlay requires user attention.');
 const chat=require('./mobile-chat.cjs').readChat({nodes,visible,find,label,bounds,fullyVisible,control,hash,result,block});if(chat)return chat;
 const nav = find('Discover');
 if (nav.length !== 1 || ![nav[0], nav[0].parent].some(n => n?.a.selected === 'true')) return block('Open the ordinary Discover feed. This screen is not verified.');
 const skips = visible.filter(n => /^Skip .+/.test(label(n)));
 if (skips.length !== 1) return block('A single current profile could not be identified.');
 result.name = label(skips[0]).slice(5); result.context.name = result.name;
 const saveForLater=pairedSaveForLater(visible,skips[0],result.name,nav[0]);
 // This native prompt action is recognized only for the current profile; it is never a photo target.
 const friendTake=n=>n.a.class==='android.widget.Button'&&profileLabel(n,result.name,"Friend's Take",'Like ');
 const pictures = visible.filter(n => n.a.class === 'android.widget.ImageView' && profileLabel(n,result.name,'photo') && bounds(n));
 const prompts = [...new Set(visible.map(label).filter(text => /^Prompt: .+\. Answer: .+/.test(text)))];
 const staticPrompts=visible.filter(n=>n.a.class==='android.view.View'&&n.enabled&&n.a.clickable==='false'&&/^Prompt: .+\. Answer: .+$/.test(label(n))&&bounds(n));
 const detailLabels = new Set(['Age', 'Gender', 'Sexuality', 'Height', 'Religion', 'Politics', 'Languages Spoken', 'Dating Intentions']);
 const details = [];
 for (const n of visible.filter(n => detailLabels.has(label(n)) && fullyVisible(n))) {
  const siblings = visible.filter(other => other.parent === n.parent && other !== n && other.a.text && fullyVisible(other));
  if (siblings.length === 1) details.push(label(n) + ': ' + clean(siblings[0].a.text));
 }
 result.context.bio = [...prompts.map(text => text.replace(/^Prompt: /, '').replace(/\. Answer: /, ': ')), ...details].join('\n');
 // A name and generic photo label cannot distinguish two people with the same name.
 result.identity = prompts.length ? hash(['hinge-profile', result.name, [...prompts].sort()]) : /^[a-f0-9]{16}$/.test(photoIdentity || '') && pictures.some(fullyVisible) ? hash(['hinge-photo', result.name, photoIdentity]) : null;
 const comment = find('Edit comment'), priority = [...find('Send priority like'),...find('Send priority like with message')], ordinary = [...find('Send like'),...find('Send like with message')];
 if (comment.length || priority.length || ordinary.length || find('Send a Rose').length) {
  if (comment.length !== 1) return block('Unrecognized Like confirmation. Return to Discover.');
  const editor=bounds(comment[0]);
  const confirmation=pictures.filter(n=>{const b=bounds(n);return editor&&b.x===editor.x&&b.width===editor.width&&b.y+b.height<=editor.y;});
  // The observed prompt preview and comment form are siblings in one card.
  const promptConfirmation=staticPrompts.filter(n=>{
   const b=bounds(n),wrapper=n.parent,card=wrapper?.parent,form=comment[0].parent,w=wrapper&&bounds(wrapper),f=form&&bounds(form);
   return fullyVisible(n)&&editor&&b.x===editor.x&&b.width===editor.width&&b.y+b.height<=editor.y&&wrapper?.a.class==='android.view.View'&&w&&w.x===b.x&&w.y===b.y&&w.width===b.width&&w.height===b.height&&card?.a.class==='android.view.View'&&card===form?.parent&&form.a.class==='android.view.View'&&f?.y===b.y+b.height;
  });
  if(confirmation.length+promptConfirmation.length!==1)return block('The selected confirmation content is ambiguous.');
  const formButtons=[...priority,...ordinary,...find('Send a Rose'),...find('Send a Rose with message')];
  if(confirmation.length&&!ownedPhotoConfirmation(confirmation[0],comment[0],formButtons))return block('The selected photo and Like controls must belong to one native comment card.');
  if(confirmation.length&&visible.some(n=>/EditText$/.test(n.a.class||'')||n.a.password==='true'))return block('An unfamiliar editor requires user attention.');
  if(promptConfirmation.length&&formButtons.some(n=>n.parent!==comment[0].parent))return block('The prompt Like controls must belong to its comment form.');
  const photoBounds=confirmation.length?bounds(confirmation[0]):null;
  const photoCaptionControl=n=>{
   const b=bounds(n),p=photoBounds;
   if(!p||n.a.class!=='android.widget.Button'||!['Show caption','Hide caption'].includes(label(n))||!b||b.x<p.x||b.x+b.width>p.x+p.width||b.y+b.height>p.y+p.height)return false;
   if(b.y>=p.y)return true;
   // Compose can leave the caption's bounds above the photo's clipped top edge.
   // Ignore it only inside that image's own wrapper and original square, never as a target.
   if(p.height>=p.width||b.y<p.y+p.height-p.width||b.y+b.height<=p.y)return false;
   for(let wrapper=confirmation[0].parent;wrapper;wrapper=wrapper.parent){
    const w=bounds(wrapper);
    if(wrapper.a.class!=='android.view.View'||!w||w.x!==p.x||w.width!==p.width||w.y<p.y+p.height-p.width||w.y+w.height!==p.y+p.height)break;
    if(w.y!==p.y||w.height!==p.height)continue;
    for(let parent=n.parent;parent;parent=parent.parent)if(parent===wrapper)return true;
   }
   return false;
  };
  const knownButtons=new Set(['Info','More','Send a Rose','Send a Rose with message','Send priority like','Send priority like with message','Send like','Send like with message']);
  const formBounds=[comment[0],...priority,...ordinary,...find('Send a Rose'),...find('Send a Rose with message')].map(bounds);
  const formBottom=formBounds.length&&formBounds.every(Boolean)?Math.max(...formBounds.map(b=>b.y+b.height)):Infinity;
  const promptBackgroundControl=n=>{
   if(n.a.class!=='android.widget.Button')return false;
   const action=label(n),photoControl=['Like photo','Like photo prompt','Show caption','Hide caption'].includes(action),videoControl=['Like video','Like video prompt','Unmute video'].includes(action);
   if(!photoControl&&!videoControl&&action!=='Like prompt')return false;
   const selectedCard=promptConfirmation[0].parent.parent,selected=bounds(selectedCard),button=bounds(n);
   if(!selected||!button)return false;
   for(let card=n.parent;card;card=card.parent){
    const b=bounds(card);
    // Ignore only another native content card in the same feed, wholly outside the form.
    if(card.parent!==selectedCard.parent||card.a.class!=='android.view.View'||card.parent?.a.scrollable!=='true'||!b||b.x!==selected.x||b.width!==selected.width||!(b.y+b.height<=selected.y||b.y>=selected.y+selected.height)||button.x<b.x||button.y<b.y||button.x+button.width>b.x+b.width||button.y+button.height>b.y+b.height)continue;
    return visible.filter(content=>{
     const owned=photoControl?pictures.includes(content):videoControl?content.a.class==='android.view.View'&&content.a.clickable==='false'&&profileLabel(content,result.name,'video'):staticPrompts.includes(content),box=bounds(content);
     if(!owned||!content.enabled||!box||box.x!==b.x||box.width!==b.width||box.y<b.y||box.y+box.height>b.y+b.height)return false;
     for(let parent=content.parent;parent;parent=parent.parent)if(parent===card)return true;
     return false;
    }).length===1;
   }
   return false;
  };
  const backgroundControl=n=>n===saveForLater?bounds(n).y>=formBottom:
   promptConfirmation.length?promptBackgroundControl(n):n.a.class==='android.widget.Button'&&(profileContentLabels.has(label(n))||friendTake(n))&&bounds(n)?.y>=formBottom;
  if(visible.some(n=>n.enabled && /Button$/.test(n.a.class||'') && (label(n)||n.a.clickable==='true') && !knownButtons.has(label(n)) && n!==skips[0]&&!backgroundControl(n)&&!photoCaptionControl(n)))return block('An unfamiliar Like control requires user attention.');
  result.kind = 'like'; result.controls.comment = control(comment[0], true);
  // HingeX automatically gives ordinary Likes priority. Roses are never selected.
  // Compose omits typed text from accessibility, so submission requires local visual verification.
  result.composerTextVerified=typeof commentText==='string';
  result.composerText=result.composerTextVerified?commentText:'';
  result.controls.composer=result.composerTextVerified?result.controls.comment:null;
  const final=[...priority,...ordinary];
  if(result.identity && result.composerTextVerified && final.length===1 && Boolean(commentText.trim())===label(final[0]).endsWith(' with message') && final[0].a.class==='android.widget.Button')result.controls.sendLike=control(final[0],true);
  result.reason=result.controls.sendLike?'':'Like submission requires verified comment contents and an unambiguous ordinary Like button.';
  result.photos = confirmation.map(n => ({ key: hash(['photo', label(n),bounds(n)]), bounds: bounds(n), like: null }));
  result.prompts = promptConfirmation.map(n=>({key:hash(['prompt',label(n),bounds(n)]),text:label(n),bounds:bounds(n),like:null}));
  if(confirmation.length){
   result.nativePhotoForm=true;
   for(const parent of clippedVideoClockParents(nodes,comment[0].parent.parent))videoContainers.add(parent);
   result.screenKey=screenRevision();
  }
  return result;
 }
 const allowedLabels = new Set([...profileContentLabels, 'Undo last skip', 'More', 'Selfie Verified', 'Dating Preferences']);
 const unknownControl=visible.find(n => n.enabled && n.a.clickable === 'true' && /Button$/.test(n.a.class || '') && !allowedLabels.has(label(n)) && !friendTake(n) && n !== skips[0] && n !== saveForLater);
 if (unknownControl) return block('Unrecognized profile control: '+(label(unknownControl).slice(0,80)||'(unlabeled)')+'.');
 result.kind = 'profile';
 if(saveForLater)result.saveSkipBounds=bounds(skips[0].parent);
 const likes = [...find('Like photo'),...find('Like photo prompt')];
 result.photos = pictures.map(n => {
  const b = bounds(n); const matching = likes.filter(l => { const p = bounds(l); return sharesPhotoCard(n, l) && p && p.x >= b.x && p.y >= b.y && p.x + p.width <= b.x + b.width && p.y + p.height <= b.y + b.height; });
  return { key: hash(['photo', label(n), b]), bounds: b, revealDirection: photoRevealDirection(n), like: result.identity && Math.abs(b.width-b.height)<=3 && fullyVisible(n) && matching.length === 1 && fullyVisible(matching[0]) ? control(matching[0]) : null };
 });
 const originalPhoto=!prompts.length&&pictures.length===1&&result.photos[0].like?pictures[0]:null;
 const videos=videoScrollMedia(visible,result.name,skips[0]);
 const surfaces = discoverScrollSurfaces(visible,nav[0],[...pictures,...staticPrompts,...videos],skips[0],originalPhoto);
 if(!result.identity&&!pictures.length&&!staticPrompts.length&&surfaces.pendingVideoWheel){
  result.pendingVideoWheel=surfaces.pendingVideoWheel;
  if(surfaces.pendingVideoClock){videoContainers.add(surfaces.pendingVideoClock);result.screenKey=screenRevision();}
 }
 if(!result.identity&&!pictures.length&&!staticPrompts.length&&videos.length===1&&surfaces.review){
  for(const parent of clippedVideoClockParents(nodes,null,videos[0]))videoContainers.add(parent);
  result.screenKey=screenRevision();
 }
 if(!result.identity&&!pictures.length&&!staticPrompts.length&&surfaces.recoveryChromeKey){
  const anchor=videoClockAnchor(visible,result.name);
  if(anchor){for(const parent of clippedVideoClockParents(nodes,null,anchor,true))videoContainers.add(parent);result.screenKey=screenRevision();}
 }
 if(surfaces.recoveryChromeKey)result.recoveryChromeKey=surfaces.recoveryChromeKey;
 if(surfaces.recoveryDrag)result.recoveryDrag=surfaces.recoveryDrag;
 if (surfaces.compressed !== undefined) result.scrollSurface = surfaces.compressed;
 else if(videos.length)result.scrollSurface=surfaces.review;
 result.reviewScrollSurface = surfaces.review;
 result.reviewNewChoiceLane = surfaces.newChoiceLane===true;
 result.reviewWheelPoint = surfaces.wheelPoint || null;
 result.reviewScrollFrame = surfaces.scrollFrame || null;
 result.prompts=staticPrompts.map(n=>{
  const b=bounds(n),matching=find('Like prompt').filter(button=>{
   const p=bounds(button);
   return p&&sharesPhotoCard(n,button)&&p.x>=b.x&&p.y>=b.y&&p.x+p.width<=b.x+b.width&&p.y+p.height<=b.y+b.height&&staticPrompts.filter(other=>sharesPhotoCard(other,button)).length===1;
  });
  return {key:hash(['prompt',label(n),b]),text:label(n),bounds:b,like:result.identity&&fullyVisible(n)&&matching.length===1?control(matching[0]):null};
 });
 result.controls.skip = result.identity ? control(skips[0]) : null;
 result.controls.like = result.photos.find(photo => photo.like)?.like || null;
 if (!result.identity) result.reason = 'Visible profile evidence is insufficient to distinguish same-name profiles.';
 return result;
}
module.exports = { readScreen };
