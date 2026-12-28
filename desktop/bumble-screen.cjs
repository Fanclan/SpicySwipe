'use strict';
// This native fullscreen viewer has no ordinary voting or dismissal control.
// Its exact chrome grants only a marker; the Android layer must independently
// verify PhotoBrowserActivity before a controller may issue one bounded Back.
function photoViewer(nodes,visible,{bounds,fullyVisible,hash}){
 const id=name=>'com.bumble.app:id/'+name;
 const full=[0,0,720,1280],image=[0,48,720,1184];
 const schema=[
  [-1,'android.widget.FrameLayout','',full],
  [0,'android.widget.LinearLayout','',full],
  [1,'android.widget.FrameLayout','',full],
  [2,'android.widget.FrameLayout',id('action_bar_root'),full],
  [3,'android.widget.FrameLayout','android:id/content',full],
  [4,'android.widget.FrameLayout',id('photoBrowser_background'),full],
  [5,'android.widget.FrameLayout',id('photoBrowser_elasticDismiss'),image],
  [6,'android.widget.ScrollView','',image],
  [7,'androidx.recyclerview.widget.RecyclerView',id('photoBrowser_recycler'),image],
  [8,'android.widget.FrameLayout','',image],
  [9,'android.widget.ViewFlipper',id('photo_browser_item_image'),image],
  [10,'android.widget.ImageView','',image],
  [6,'android.widget.ImageView',id('photoBrowser_superswipe'),[520,976,120,120]],
  [0,'android.view.View','android:id/navigationBarBackground',[0,1232,720,48]]
 ];
 if(nodes.length!==schema.length||visible.length!==schema.length||nodes[0].parent?.tag!=='hierarchy'||
    nodes[0].parent.a.rotation!=='0')return null;
 const scale=bounds(nodes[0])?.width/720;
 if(!Number.isFinite(scale)||scale<=0)return null;
 for(const [i,[parent,type,resource,frame]]of schema.entries()){
  const n=nodes[i],box=bounds(n);
  if((parent>=0&&n.parent!==nodes[parent])||n.a.class!==type||(n.a['resource-id']||'')!==resource||
     n.a.package!=='com.bumble.app'||n.a.enabled!=='true'||!n.enabled||!fullyVisible(n)||
     n.a.text||(n.a['content-desc']||'')!==(i===12?'Send SuperSwipe':'')||n.a.hint||
     n.a.clickable!==(i===12?'true':'false')||n.a.focusable!==([7,8,12].includes(i)?'true':'false')||n.a.scrollable!=='false'||
     ['focused','selected','checked','checkable','password','long-clickable','context-clickable','editable'].some(k=>n.a[k]==='true')||
     !box||['x','y','width','height'].some((key,j)=>box[key]!==frame[j]*scale))return null;
 }
 return hash(['bumble-photo-viewer',nodes.map(n=>[n.a.class,n.a['resource-id']||'',bounds(n)])]);
}
// This passive count varies independently of the reminder's Close control.
const premiumChatReminder=/^You have (?:1 chat|(?:[2-9]|[1-9]\d{1,5}) chats) expiring soon\. Go take a look!(?![\s\S])/;
const premiumBenefitOrder=new Map([
 ['Don’t forget to use your 2 Spotlights',1],['You have 2 new Spotlights to use',1],
 ['Don’t forget to use your 2 Compliments',2],['You have 2 new Compliments to use',2]
]);
// A wheel is navigation only. Own the native People viewport independently of
// identity, photo pixels and review landmarks; never reuse these fields to vote.
function peopleWheel(nodes,context,h){
 const {main,stack,root,list,entries,top,people,surface}=context;
 const {bounds:b,fullyVisible,label,hash}=h,id=name=>'com.bumble.app:id/'+name;
 const within=(n,parent)=>{for(let p=n;p;p=p.parent)if(p===parent)return true;return false;};
 const children=n=>nodes.filter(child=>child.parent===n),branch=n=>nodes.filter(child=>within(child,n));
 const one=(name,type)=>{const found=nodes.filter(n=>n.a['resource-id']===id(name));return found.length===1&&found[0].a.class===type?found[0]:null;};
 const frame='android.widget.FrameLayout',view='android.view.View',group='android.view.ViewGroup';
 const drawer=one('mainDrawer_drawerLayout','androidx.drawerlayout.widget.DrawerLayout');
 const pager=one('mainApp_viewPager','androidx.viewpager.widget.ViewPager'),discovery=one('discovery_root',group);
 const screen=one('discovery_screen_container',frame),encounters=one('encounters_root',frame);
 const toolbar=one('navigationToolbar',group),filter=one('toolbar_filter_container',frame),backtrack=one('toolbar_backtrackContainer',frame);
 const bar=one('mainApp_navigationTabBar',frame),left=one('mainApp_toolbar_leftEntryPoints','android.widget.LinearLayout');
 if(![drawer,pager,discovery,screen,encounters,toolbar,filter,backtrack,bar,left].every(Boolean)||
    one('mainApp_root',frame)!==main||one('encountersStackContainer',frame)!==stack||
    main.parent!==drawer||pager.parent!==bar.parent||pager.parent?.parent!==main||pager.parent.a.class!==group||
    discovery.parent?.parent!==pager||discovery.parent.a.class!==frame||screen.parent!==discovery||
    encounters.parent!==screen||stack.parent!==encounters||[toolbar,filter,backtrack].some(n=>n.parent!==discovery)||
    left.parent!==main||!within(people,bar)||list.parent!==root||list.a.class!=='androidx.recyclerview.widget.RecyclerView'||
    list.a.scrollable!=='true'||!list.enabled||!fullyVisible(list))return null;
 const viewport=b(list),mainBox=b(main),toolbarBox=b(toolbar),barBox=b(bar),display=b(nodes[0]);
 const right=a=>a.x+a.width,bottom=a=>a.y+a.height;
 const contains=(outer,inner)=>outer&&inner&&inner.x>=outer.x&&inner.y>=outer.y&&right(inner)<=right(outer)&&bottom(inner)<=bottom(outer);
 const same=(a,c)=>a&&c&&['x','y','width','height'].every(k=>a[k]===c[k]);
 if(!display||!mainBox||!toolbarBox||!barBox||viewport.width<96||viewport.height<120||
    !contains(mainBox,viewport)||!same(b(root),viewport)||!contains(b(stack),viewport)||
    toolbarBox.x!==mainBox.x||toolbarBox.width!==mainBox.width||bottom(toolbarBox)>viewport.y||
    barBox.x!==mainBox.x||barBox.width!==mainBox.width||barBox.y<bottom(viewport)||!contains(mainBox,barBox))return null;
 const owned=new Set(),addAncestors=n=>{for(let p=n;p?.tag==='node';p=p.parent)owned.add(p);};
 for(const n of [list,toolbar,filter,backtrack,bar,left])addAncestors(n);
 // The queued card is a lower native stack child, not another foreground hit
 // target. Any other stack layer must be the already-verified empty underlay.
 const layers=children(stack);
 if(nodes.filter(n=>n.a['resource-id']===id('profile_root_container')).length!==entries.length||
    nodes.filter(n=>n.a['resource-id']===id('encountersGridProfile_list')).length!==entries.length)return null;
 for(const layer of layers){
  const entry=entries.find(e=>e.layer===layer),order=Number(layer.a['drawing-order']);
  if(!entry&&!(surface&&Number.isInteger(order)&&order>0&&order<top.order))return null;
  if(entry){
   const lists=branch(entry.root).filter(n=>n.a['resource-id']===id('encountersGridProfile_list'));
   if(layer.a.class!==frame||entry.root.a.class!==frame||lists.length!==1||lists[0].parent!==entry.root||
      lists[0].a.class!=='androidx.recyclerview.widget.RecyclerView')return null;
   for(let n=entry.root;n!==stack;n=n.parent){
    if(!n||n.a.class!==frame||n.a.clickable!=='false'||!n.enabled||!fullyVisible(n)||children(n).length!==1)return null;
   }
  }
  branch(layer).forEach(n=>owned.add(n));
 }
 for(const host of [toolbar,filter,backtrack,bar,left]){
  const box=b(host);
  if(!box||!host.enabled||!fullyVisible(host)||host!==bar&&bottom(box)>viewport.y)return null;
  for(const n of branch(host)){if(!contains(box,b(n))||!n.enabled||!n.visible)return null;owned.add(n);}
 }
 const placeholders=nodes.filter(n=>n.a['resource-id']===id('mainApp_navigationTabBar_spotlight_placeholder'));
 if(placeholders.length>1)return null;
 for(const n of placeholders){if(n.parent!==bar.parent||n.a.class!==view||n.a.clickable!=='false'||!contains(barBox,b(n)))return null;owned.add(n);}
 for(const n of nodes){
  if(!owned.has(n)||n.a.package!=='com.bumble.app'||n.a['visible-to-user']==='false'||
     /(?:Dialog|PopupWindow|EditText|WebView|SeekBar|Spinner|Switch|CheckBox)$/.test(n.a.class||'')||
     ['editable','password','checkable','checked','long-clickable','context-clickable'].some(k=>n.a[k]==='true'))return null;
 }
 const reportId=id('encountersGridItem_blockReportContainerV2'),musicId=id('encountersGridItem_detailsSpotifyContainer');
 const rows=children(list),known=new Set(['encountersGridItem_summaryContainer','encountersGridItem_photoContainer',
  'encountersGridProfile_questionRoot','encountersGridItem_aboutContainer','encountersGridItem_votingContainer'].map(id));
 // Native detail sections can carry a section ID or omit it. Recognize their
 // wrapper/heading/detail structure without granting identity or voting controls.
 const passiveDetail=n=>{
  const parts=children(n);
  if(!parts.length)return !n.a.text&&Boolean(n.a['content-desc']);
  const [icon,...lines]=parts;
  if(parts.length<2||parts.length>3||label(n)||icon.a.class!==view||label(icon)||
     lines.some(n=>n.a.class!=='android.widget.TextView'||!n.a.text||n.a['content-desc'])||
     parts.some(n=>children(n).length))return false;
  const box=b(n),[mark,...lineBoxes]=parts.map(b);
  if(!box)return n.a.bounds==='[0,0][0,0]'&&parts.every(n=>n.a.bounds==='[0,0][0,0]');
  if(parts.some(n=>{const child=b(n);return child?!contains(box,child):n.a.bounds!=='[0,0][0,0]';}))return false;
  return lineBoxes.every((line,i)=>!line||(!mark||right(mark)<=line.x)&&
   (!i||!lineBoxes[i-1]||lineBoxes[i-1].x===line.x&&bottom(lineBoxes[i-1])<=line.y));
 };
 const detailBody=row=>{
  if(row.a['resource-id']&&!/^com\.bumble\.app:id\/encountersGridItem_[A-Za-z0-9_]+$/.test(row.a['resource-id']))return false;
  const [outer]=children(row),[inset]=children(outer),panels=children(inset),[decoration,content]=panels;
  const fields=children(content),[heading,...chips]=fields;
  if(children(row).length!==1||children(outer).length!==1||panels.length!==2||chips.length<1||
     [outer,inset,decoration,content,...chips].some(n=>n?.a.class!==view)||heading?.a.class!=='android.widget.TextView'||
     [decoration,heading].some(n=>children(n).length)||[row,outer,inset,content].some(label)||
     !heading.a.text||heading.a['content-desc']||decoration.a.text||!decoration.a['content-desc']||chips.some(n=>!passiveDetail(n)))return false;
  const host=b(row),wrapper=b(outer),inner=b(inset);
  const clipped=host&&wrapper&&host.y===Math.max(wrapper.y,viewport.y)&&bottom(host)===Math.min(bottom(wrapper),bottom(viewport))&&host.height<wrapper.height;
  const links=new Set(chips.filter(n=>!children(n).length&&(b(n)||clipped&&n.a.bounds==='[0,0][0,0]')&&
   n.a.clickable==='true'&&n.a.focusable==='true'));
  if(branch(row).some(n=>!n.enabled||n.a.enabled!=='true'||(n!==row&&n.a['resource-id'])||n.a.hint||
     ['clickable','focusable'].some(k=>n.a[k]!== (links.has(n)?'true':'false'))||n.a.scrollable!=='false'||
     n.a.focused==='true'||n.a.selected==='true'))return false;
  if(!wrapper||!inner||wrapper.x!==host.x||wrapper.width!==host.width||
     inner.y!==wrapper.y||inner.height!==wrapper.height||inner.x<=wrapper.x||right(inner)>=right(wrapper)||
     !same(inner,b(decoration))||!same(inner,b(content)))return false;
  return fields.every(n=>{const box=b(n);return box?contains(inner,box):n.a.bounds==='[0,0][0,0]';})?{linked:links.size>0}:null;
 };
 // Unfamiliar passive native sections are opaque: their content supplies no
 // identity, controls or wheel surface. Only an external blank gap may be used.
 const opaqueSection=row=>{
  if(!/^com\.bumble\.app:id\/encountersGridItem_[A-Za-z0-9_]+$/.test(row.a['resource-id']||''))return false;
  const parts=branch(row),outer=children(row)[0],host=b(row),frame=outer&&b(outer);
  if(children(row).length!==1||outer.a.class!==view||!frame||frame.x!==host.x||frame.width!==host.width||
     host.y!==Math.max(frame.y,viewport.y)||bottom(host)!==Math.min(bottom(frame),bottom(viewport)))return false;
  const clipped=host.height<frame.height;
  return parts.every(n=>{
   if(!n.enabled||n.a.enabled!=='true'||n.a.hint||(n!==row&&n.a['resource-id'])||
      (n!==row&&![view,'android.widget.TextView'].includes(n.a.class))||
      ['clickable','focusable','scrollable'].some(k=>n.a[k]!=='false')||n.a.focused==='true'||n.a.selected==='true')return false;
   const box=b(n);
   if(!box)return clipped&&n.a.bounds==='[0,0][0,0]'&&branch(n).every(child=>child.a.bounds==='[0,0][0,0]');
   return n===row||n===outer||box.x>=host.x&&right(box)<=right(host)&&contains(b(n.parent),box);
  });
 };
 // The ten-artist panel can span the entire viewport, hiding every spacer.
 // Require an otherwise passive section and prove the margin is outside both
 // its decoration and its content. Only a mouse wheel can use that margin.
 const musicMargin=row=>{
  if(rows[0]!==row||surface||row.a['resource-id']!==musicId||label(row))return null;
  const [outer]=children(row),[inset]=children(outer),wrap=b(outer),inner=inset&&b(inset);
  if(children(outer).length!==1||inset.a.class!==view||label(outer)||label(inset)||!inner||
     wrap.y>=viewport.y||inner.y!==wrap.y||inner.height!==wrap.height)return null;
  const margin=inner.x-wrap.x;
  if(margin<20||right(wrap)-right(inner)!==margin)return null;
  // A narrow trailing spacer can be clipped at the bottom of the list.
  // Verify both passive layers and their alignment. Never scroll on the strip.
  const trailing=rows.length===2;
  if(trailing){
   const gap=rows[1],parts=branch(gap),[host,layer,leaf]=parts;
   const strip=b(gap),full=layer&&b(layer),inside=leaf&&b(leaf);
   if(parts.length!==3||leaf.parent!==layer||!strip||!full||!inside||
      strip.height>=16||strip.y!==bottom(wrap)||bottom(strip)!==bottom(viewport)||
      full.x!==wrap.x||full.width!==wrap.width||full.y!==strip.y||full.height<=strip.height||
      inside.x!==inner.x||inside.width!==inner.width||inside.y!==full.y||inside.height!==full.height||
      parts.some(n=>n!==host&&n.a.class!==view||n.a['resource-id']||label(n)||n.a.hint||!n.enabled||
       ['clickable','focusable','focused','selected','scrollable'].some(k=>n.a[k]!=='false')))return null;
  }else if(rows.length!==1||!same(b(row),viewport)||bottom(wrap)<=bottom(viewport))return null;
  const [decoration,content]=children(inset);
  if(children(inset).length!==2||[decoration,content].some(n=>n.a.class!==view||!same(b(n),inner))||
     children(decoration).length||!decoration.a['content-desc']||decoration.a.text||label(content))return null;
  const [icon,heading,...tiles]=children(content);
  const visible=n=>fullyVisible(n)||(trailing&&n===heading&&b(n)&&contains(inner,b(n))&&
   b(n).y<viewport.y&&b(n).y+b(n).height/2>=viewport.y);
  const pair=(image,title)=>image?.a.class===view&&!label(image)&&title?.a.class==='android.widget.TextView'&&
   title.a.text&&!title.a['content-desc']&&[image,title].every(n=>!children(n).length&&visible(n))&&
   right(b(image))<=b(title).x;
  if(tiles.length!==10||!pair(icon,heading))return null;
  let previous;
  for(const tile of tiles){
   const box=b(tile),parts=children(tile);
   if(tile.a.class!==view||label(tile)||parts.length!==2||!pair(...parts)||!fullyVisible(tile)||
      box.y<Math.max(bottom(b(icon)),bottom(b(heading))))return null;
   if(previous&&(box.height!==previous.height||
      (box.y===previous.y?box.x<right(previous):box.y<bottom(previous))))return null;
   previous=box;
  }
  return {x:viewport.x+Math.floor(margin/2),y:Math.round(viewport.y+viewport.height/2)};
 };
 // These native roles are never navigation targets or exposed action controls.
 // Recognize the observed Block/Report row only to exclude its entire surface.
 const reportRow=row=>{
  const [outer]=children(row),[inset]=children(outer),choices=children(inset);
  if(rows.filter(n=>n.a['resource-id']===reportId).length!==1||children(row).length!==1||children(outer).length!==1||
     [outer,inset,...choices].some(n=>n?.a.class!==view)||choices.length!==2)return false;
  const wrapper=b(outer),inner=b(inset),host=b(row),captions=new Set();
  if(!wrapper||!inner||wrapper.x!==host.x||wrapper.width!==host.width||inner.y!==wrapper.y||inner.height!==wrapper.height||
     inner.x<=wrapper.x||right(inner)>=right(wrapper))return false;
  for(const [i,choice]of choices.entries()){
   const parts=children(choice),[caption,decoration,icon,role]=parts,box=b(choice);
   if(parts.length!==4||[caption,decoration,icon].some(n=>n.a.class!==view)||role.a.class!=='android.widget.Button'||
      parts.some(n=>children(n).length)||caption.a['content-desc']!==['Block','Report'][i]||
      !box||!contains(inner,box)||![caption,decoration,role].every(n=>same(box,b(n)))||!contains(box,b(icon)))return false;
   captions.add(caption);
  }
  const first=b(choices[0]),second=b(choices[1]);
  if(first.x!==second.x||first.width!==second.width||bottom(first)>=second.y)return false;
  return branch(row).every(n=>n.enabled&&n.a.enabled==='true'&&!n.a.text&&!n.a.hint&&
   (n===row||!n.a['resource-id'])&&(captions.has(n)||!label(n))&&
   ['clickable','focusable','scrollable'].every(k=>n.a[k]==='false')&&n.a.focused!=='true'&&n.a.selected!=='true');
 };
 if(!rows.length)return null;
 const gaps=[],protectedBoxes=[];let edge=viewport.y,externalGapOnly=false;
 for(const row of rows){
  const box=b(row),resource=row.a['resource-id']||'',parts=branch(row);
  if(row.a.class!=='androidx.compose.ui.platform.ComposeView'||row.a.clickable!=='false'||!row.enabled||
     !box||box.x!==viewport.x||box.width!==viewport.width||Math.max(box.y,viewport.y)<edge||
     Math.min(bottom(box),bottom(viewport))<=Math.max(box.y,viewport.y))return null;
  edge=Math.min(bottom(box),bottom(viewport));
  if(children(row).length!==1||parts.some(n=>{
   if(n.a.scrollable==='true'||/(?:ScrollView|RecyclerView)$/.test(n.a.class||''))return true;
   const child=b(n);if(!child)return false;
   const top=Math.max(child.y,viewport.y),end=Math.min(bottom(child),bottom(viewport));
   return end>top&&(child.x<box.x||right(child)>right(box)||top<Math.max(box.y,viewport.y)||end>edge);
  }))return null;
  const detail=(!resource||!known.has(resource)&&resource!==reportId&&resource!==musicId)&&detailBody(row);
  if(!resource&&!detail){
   // Compose can report a clipped spacer host with children extending below
   // the viewport. Require each passive child's visible part inside the row.
   if(parts.some(n=>{
    const child=b(n),top=child&&Math.max(child.y,viewport.y),end=child&&Math.min(bottom(child),bottom(viewport));
    return label(n)||n.a.clickable==='true'||n.a.scrollable==='true'||!['androidx.compose.ui.platform.ComposeView',view].includes(n.a.class)||
     !child||end<=top||!contains(box,{...child,y:top,height:end-top});
   }))return null;
   if(box.height>=16&&fullyVisible(row))gaps.push({x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)});
  }else if(resource===reportId){if(!reportRow(row))return null;}
  else if(resource&&!known.has(resource)&&!detail){
   if(!opaqueSection(row))return null;
   externalGapOnly=true;
   const point=musicMargin(row);
   if(point)gaps.push(point);else protectedBoxes.push(box);
  }
  // A detail link is never a navigation target. Its entire row is protected,
  // and this layout requires an independently verified blank gap elsewhere.
  if(detail?.linked){externalGapOnly=true;protectedBoxes.push(box);}
  if(resource===id('encountersGridItem_votingContainer')||resource===reportId)protectedBoxes.push(box);
  for(const n of parts){
   if(n.a.class==='android.widget.Button'||/super.?swipe|compliment|^(?:Like|Not for me|Pass|Send message)$/i.test(label(n))){
    let action=n;for(let p=n;p&&p!==row;p=p.parent)if(p.a.clickable==='true'){action=p;break;}
    if(b(action))protectedBoxes.push(b(action));
   }
  }
 }
 const margin=Math.max(8,Math.round(viewport.width/86));
 const safe=p=>p&&Number.isInteger(p.x)&&Number.isInteger(p.y)&&p.x>=viewport.x+margin&&p.x<=right(viewport)-margin&&
  p.y>=Math.max(viewport.y+margin,display.height*.1)&&p.y<=Math.min(bottom(viewport)-margin,display.height*.9)&&
  !protectedBoxes.some(a=>p.x>=a.x-margin&&p.x<=right(a)+margin&&p.y>=a.y-margin&&p.y<=bottom(a)+margin);
 let candidates;
 gaps.sort((a,c)=>Math.abs(a.y-viewport.y-viewport.height/2)-Math.abs(c.y-viewport.y-viewport.height/2));
 if(surface){
  if(!contains(viewport,surface))return null;
  candidates=externalGapOnly?gaps.filter(p=>p.x>surface.x&&p.x<right(surface)&&p.y>surface.y&&p.y<bottom(surface)):
   [{x:Math.round(surface.x+surface.width/2),y:Math.round(surface.y+surface.height/2)}];
 }else{
  candidates=externalGapOnly?gaps:[...gaps,...[.5,.35,.65,.2,.8].flatMap(y=>[.5,.2,.8].map(x=>({x:Math.round(viewport.x+viewport.width*x),y:Math.round(viewport.y+viewport.height*y)})))];
 }
 const point=candidates.find(safe);if(!point)return null;
 return {bumbleWheelPoint:point,bumbleWheelKey:hash(['bumble-people-wheel',b(main),b(stack),viewport,top.order,
  entries.map(e=>e.order).sort((a,c)=>a-c),[toolbar,filter,backtrack,bar,left].map(n=>[n.a['resource-id'],b(n)])])};
}
const optionalPromoCopies=[{
 heading:'Want more matches and more eyes on you?',subtitle:'It’s time to ID Verify!',
 benefit1:'ID Verified members get up to 30% more matches and are seen by more people',
 benefit2:'It helps to show you’re real and build trust before the conversation even starts',primary:'Verify now'
},{
 heading:'Adding a bio leads to better conversations',subtitle:'Add a few lines about who you are right now.',
 benefit1:'For example: what you’re into, where you are in life, and what you’re looking for',
 benefit2:'Men with bios see 73% better chats and exchange 2x more messages',primary:'Add a bio'
},{
 heading:'Give people more to connect with',
 benefit1:'Refresh your photos, prompts, and bio on your profile and give people something to react to.',
 benefit2:'Went on a cool trip recently? Just finished a great book or found a new hidden gem restaurant?',
 benefit3:'Show it off — profiles refreshed monthly get 1.8x more chats.',primary:'Refresh now'
}];
// These optional native promotions have two separate choices. Only the explicitly
// labelled lower Dismiss choice is exposed; primary CTAs and sheet chrome are not.
function optionalPromoDismiss(nodes,visible,copy,{bounds,fullyVisible,label,control}){
 if(nodes.length!==visible.length)return null;
 const children=p=>visible.filter(n=>n.parent===p),known=new Set(),labels=new Set();
 const accept=(n,type,count)=>{
  if(n?.a.class!==type||children(n).length!==count)return false;
  known.add(n);return true;
 };
 const description=(n,value)=>{
  if(!accept(n,'android.view.View',0)||n.a['content-desc']!==value||n.a.text)return false;
  labels.add(n);return true;
 };
 const text=(n,value)=>{
  if(!accept(n,'android.widget.TextView',0)||n.a.text!==value||n.a['content-desc'])return false;
  labels.add(n);return true;
 };
 let root=visible[0],overlay=root,contentRoot;
 const ancestors=[];
 for(const [index,[type,id]]of [['android.widget.FrameLayout',''],['android.widget.FrameLayout',''],
  ['android.widget.FrameLayout','android:id/content'],['android.view.ViewGroup',''],
  ['android.view.View',''],['android.view.View',''],['android.view.View','']].entries()){
  if(!accept(overlay,type,index===6?2:1)||(overlay.a['resource-id']||'')!==id)return null;
  ancestors.push(overlay);if(id)contentRoot=overlay;if(index!==6)overlay=children(overlay)[0];
 }
 if(root.parent?.tag!=='hierarchy')return null;
 const [backdrop,outer]=children(overlay),sheet=children(outer)[0];
 if(!description(backdrop,'Close sheet')||!accept(outer,'android.view.View',1)||!accept(sheet,'android.view.View',3))return null;
 const [nav,scroll,actions]=children(sheet),[navLabel,close]=children(nav),[closeLabel,closeDecoration,closeButton]=children(close);
 const benefitCopies=[copy.benefit1,copy.benefit2,...(copy.benefit3?[copy.benefit3]:[])];
 if(!accept(nav,'android.view.View',2)||!description(navLabel,'Navigation Bar')||!accept(close,'android.view.View',3)||
    !description(closeLabel,'Close')||!accept(closeDecoration,'android.view.View',1)||
    !accept(children(closeDecoration)[0],'android.view.View',0)||!accept(closeButton,'android.widget.Button',0)||
    !accept(scroll,'android.widget.ScrollView',2+(copy.subtitle?1:0)+2*benefitCopies.length)||!accept(actions,'android.view.View',2))return null;
 const [badge,heading,...body]=children(scroll),subtitle=copy.subtitle?body.shift():null;
 const benefits=benefitCopies.map((caption,i)=>[body[2*i],body[2*i+1],caption]);
 if(!accept(badge,'android.view.View',0)||!text(heading,copy.heading)||
    (subtitle&&!text(subtitle,copy.subtitle))||
    benefits.some(([icon,detail,caption])=>!accept(icon,'android.view.View',0)||!text(detail,caption)))return null;
 const [verify,dismiss]=children(actions),choiceLabels=[];
 for(const [choice,caption]of [[verify,copy.primary],[dismiss,'Dismiss']]){
  const [name,background,glyph,button]=children(choice);
  if(!accept(choice,'android.view.View',4)||!description(name,caption)||
     !accept(background,'android.view.View',0)||!accept(glyph,'android.view.View',0)||!accept(button,'android.widget.Button',0)||
     [name,background,button].some(n=>n.a.bounds!==choice.a.bounds))return null;
  choiceLabels.push(name);
 }
 const clicks=new Set([backdrop,close,verify,dismiss]),focus=new Set([close,verify,dismiss]);
 for(const n of visible){
  if(!known.has(n)||n.a.package!=='com.bumble.app'||n.a.enabled!=='true'||!n.enabled||!fullyVisible(n)||
     (label(n)&&!labels.has(n))||n.a.clickable!==(clicks.has(n)?'true':'false')||
     n.a.focusable!==(focus.has(n)?'true':'false')||n.a.scrollable!=='false'||n.a.hint||
     (n.a['resource-id']||'')!==(n===contentRoot?'android:id/content':'')||
     ['focused','selected','checked','checkable','password','long-clickable','context-clickable','editable'].some(k=>n.a[k]==='true'))return null;
 }
 const b=bounds,same=(a,c)=>a.a.bounds===c.a.bounds,square=a=>a.width===a.height;
 const middle=(a,c)=>Math.abs(a.x+a.width/2-c.x-c.width/2)<=1;
 const display=b(root),frame=b(sheet),shade=b(backdrop),bar=b(nav),x=b(close),closeIcon=b(closeLabel),closeGlyph=b(children(closeDecoration)[0]);
 const viewport=b(scroll),area=b(actions),first=b(verify),last=b(dismiss),art=b(badge),title=b(heading),sub=subtitle?b(subtitle):null;
 if(ancestors.some(n=>!same(n,root))||!same(outer,sheet)||frame.x!==display.x||frame.width!==display.width||
    frame.y<=display.y||frame.y+frame.height!==display.y+display.height||shade.x!==display.x||shade.y!==display.y||
    shade.width!==display.width||shade.y+shade.height!==frame.y||!same(nav,navLabel)||!same(close,closeDecoration)||
    !same(closeLabel,closeButton)||!square(x)||!square(closeIcon)||!square(closeGlyph)||!middle(closeIcon,x)||!middle(closeGlyph,x)||
    closeIcon.y+closeIcon.height/2!==x.y+x.height/2||closeGlyph.y+closeGlyph.height/2!==x.y+x.height/2||
    closeIcon.width>=x.width||closeGlyph.width>=closeIcon.width||x.x+x.width!==bar.x+bar.width||
    viewport.x!==frame.x||viewport.width!==frame.width||viewport.y<bar.y+bar.height||viewport.y+viewport.height>=area.y||
    !square(art)||art.y!==viewport.y||art.y+art.height>=title.y||title.y+title.height>=(sub||b(benefits[0][1])).y||
    area.x<=frame.x||area.x+area.width>=frame.x+frame.width||!middle(area,frame)||
    first.x!==area.x||last.x!==area.x||first.width!==area.width||last.width!==area.width||first.height!==last.height||
    first.y!==area.y||first.y+first.height>=last.y||last.y+last.height!==area.y+area.height||area.y+area.height>=frame.y+frame.height||
    art.x!==area.x||title.x!==area.x||(sub&&sub.x!==area.x)||title.x+title.width!==area.x+area.width)return null;
 for(const choice of [verify,dismiss]){
  const glyph=b(children(choice)[2]),box=b(choice);
  if(!middle(glyph,box)||glyph.y!==box.y||glyph.height!==box.height||glyph.width>=box.width)return null;
 }
 let bottom=(sub||title).y+(sub||title).height;
 for(const [icon,copy]of benefits){
  const mark=b(icon),detail=b(copy);
  if(!square(mark)||detail.y<bottom||mark.y<detail.y||mark.y+mark.height>detail.y+detail.height||
     mark.x<area.x||mark.x+mark.width>=detail.x||detail.x+detail.width!==area.x+area.width)return null;
  bottom=detail.y+detail.height;
 }
 return control(choiceLabels[1],true);
}
// Two self-contained Compose reminders. Their CTA is never an action target;
// accept only the complete native sheet and the isolated top-right Close.
function composeReminderDismiss(nodes,visible,kind,{bounds,fullyVisible,label,control}){
 if(nodes.length!==visible.length)return null;
 const children=p=>visible.filter(n=>n.parent===p),known=new Set(),labels=new Set(),expanded=new Set();
 const is=(n,type)=>Boolean(n&&n.a.class===type);
 const leaf=n=>children(n).length===0;
 const sameBox=(a,b)=>a?.a.bounds===b?.a.bounds;
 const text=(n,value)=>{
  if(!is(n,'android.widget.TextView')||n.a.text!==value||n.a['content-desc']||!leaf(n))return false;
  known.add(n);labels.add(n);return true;
 };
 const decoration=(n,description='',enlarged=false)=>{
  const parts=children(n),inner=parts[0];
  if(!is(n,'android.view.View')||n.a.text||(n.a['content-desc']||'')!==description||parts.length!==1||
     !is(inner,'android.view.View')||label(inner)||!leaf(inner)||!enlarged&&!sameBox(n,inner))return null;
  known.add(n);known.add(inner);if(description)labels.add(n);if(enlarged)expanded.add(inner);return inner;
 };
 const closes=visible.filter(n=>label(n)==='Close');
 if(closes.length!==1)return null;
 const dismiss=closes[0],sheet=dismiss.parent;
 if(!is(dismiss,'android.widget.ImageView')||dismiss.a['content-desc']!=='Close'||dismiss.a.text||!leaf(dismiss)||
    !is(sheet,'android.view.View'))return null;
 known.add(dismiss);known.add(sheet);labels.add(dismiss);
 let root=sheet,contentRoot;
 for(const [type,id]of [['android.view.View',''],['android.view.View',''],['android.view.ViewGroup',''],
  ['android.widget.FrameLayout','android:id/content'],['android.widget.LinearLayout',''],['android.widget.FrameLayout','']]){
  const parent=root.parent;
  if(!is(parent,type)||(parent.a['resource-id']||'')!==id||children(parent).length!==1)return null;
  if(id)contentRoot=parent;
  known.add(parent);root=parent;
 }
 if(root.parent?.tag!=='hierarchy')return null;
 for(let n=sheet.parent;n?.tag==='node';n=n.parent)if(!sameBox(n,root))return null;
 const parts=children(sheet);let heading,body,cta,scroll,content,illustrations,photo,badge,benefits,singleBenefit=false;
 if(kind==='matches'){
  if(![6,7].includes(parts.length)||parts[0]!==dismiss)return null;
  illustrations=parts.slice(1,-3);[heading,body,cta]=parts.slice(-3);
  // The two-picture variant uses passive leaf Views; the older three-picture
  // stack wraps each decoration. Neither shape may expose photo actions.
  if(illustrations.length===2){
   if(!illustrations.every(n=>is(n,'android.view.View')&&!label(n)&&leaf(n)))return null;
   illustrations.forEach(n=>known.add(n));
  }else if(!illustrations.every(n=>decoration(n)))return null;
  if(!text(heading,'You’ve got matches waiting')||
     !text(body,'Someone’s popular! Why not see where your matches lead?'))return null;
 }else{
  if(parts.length!==2||parts[0]!==dismiss||!is(parts[1],'android.view.View'))return null;
  content=parts[1];known.add(content);const contents=children(content);[scroll,cta]=contents;
  if(contents.length!==2||!is(scroll,'android.widget.ScrollView'))return null;
  known.add(scroll);const rows=children(scroll);[photo,badge,heading]=rows;
  if(![5,7,9].includes(rows.length)||!is(photo,'android.widget.ImageView')||photo.a['content-desc']!=='Your profile photo'||photo.a.text||!leaf(photo)||
     !decoration(badge,'White sparkles on titanium background',true)||!text(heading,'You’re shining with Premium+'))return null;
  known.add(photo);labels.add(photo);benefits=[];singleBenefit=rows.length===5;
  for(let i=3;i<rows.length;i+=2)benefits.push([rows[i],rows[i+1]]);
  // The credits-only notice has a passive SuperSwipes balance in its last
  // row. It is not a general offer, action label or standalone reminder.
  const creditsOnly=benefits.length===3&&benefits[0][1].a.text==='You have 2 new Spotlights to use'&&
   benefits[1][1].a.text==='You have 2 new Compliments to use'&&benefits[2][1].a.text==='You have 10 new SuperSwipes to use';
  let previous=-1;
  if(!benefits.every(([icon,copy],index)=>{
   // The short native notice fits without scrolling. Its sole passive count
   // can use the same bounded chat wording as the larger reminder, or likes.
   const order=creditsOnly?index:premiumChatReminder.test(copy.a.text)?0:
    singleBenefit?(/^(?:1 person has|(?:[2-9]|[1-9]\d{1,5}) people have) liked you$/.test(copy.a.text)?0:undefined):premiumBenefitOrder.get(copy.a.text);
   if(order===undefined||order<=previous||!decoration(icon,'',true)||!text(copy,copy.a.text))return false;
   previous=order;return true;
  }))return null;
 }
 if(!is(cta,'android.view.View'))return null;
 known.add(cta);const choices=children(cta),[caption,button]=choices;
 if(choices.length!==2||!text(caption,kind==='matches'?'See matches':'Get connecting')||
    !is(button,'android.widget.Button')||label(button)||!leaf(button)||!sameBox(button,cta))return null;
 known.add(button);const clicks=new Set([dismiss,cta]);
 for(const n of visible){
  if(!known.has(n)||n.a.package!=='com.bumble.app'||n.a.enabled!=='true'||!n.enabled||!bounds(n)||(!expanded.has(n)&&!fullyVisible(n))||
     (label(n)&&!labels.has(n))||n.a.clickable!==(clicks.has(n)?'true':'false')||n.a.focusable!==(clicks.has(n)?'true':'false')||
     n.a.scrollable!==(n===scroll&&!singleBenefit?'true':'false')||n.a.hint||
     ['focused','selected','checked','checkable','password','long-clickable','context-clickable','editable'].some(k=>n.a[k]==='true')||
     (n.a['resource-id']||'')!==(n===contentRoot?'android:id/content':''))return null;
 }
 const box=bounds,inside=(a,b)=>a.x>=b.x&&a.y>=b.y&&a.x+a.width<=b.x+b.width&&a.y+a.height<=b.y+b.height;
 const middle=(a,b)=>Math.abs(a.x+a.width/2-b.x-b.width/2)<=1;
 const frame=box(sheet),display=box(root),close=box(dismiss),action=box(cta),title=box(heading),inset=close.y-frame.y;
 if(frame.x!==display.x||frame.width!==display.width||frame.y<=display.y||frame.y+frame.height!==display.y+display.height||
    frame.height<=frame.width||close.width!==close.height||close.width>frame.width/6||inset<=0||inset>close.width/2||
    close.x+close.width+inset!==frame.x+frame.width||action.x!==frame.x+2*inset||
    action.x+action.width!==frame.x+frame.width-2*inset||action.height!==close.height||
    action.y+action.height!==frame.y+frame.height-3*inset||!middle(box(caption),action)||!middle(title,frame))return null;
 if(kind==='matches'){
  const description=box(body);
  if(illustrations.length===2){
   const [left,right]=illustrations.map(box);
   if(left.y!==right.y||left.width!==right.width||left.height!==right.height||left.width*3!==frame.width||
      left.height*3!==left.width*4||right.x-left.x-left.width!==inset||
      left.x+right.x+right.width!==2*frame.x+frame.width)return null;
  }else{
   const [right,left,center]=illustrations.map(box);
   if(right.x<=center.x||center.x<=left.x||right.width!==left.width||right.height!==left.height||right.y!==left.y||
      center.width<=left.width||center.height<=left.height||center.y>=left.y||center.y+center.height<=left.y+left.height)return null;
  }
  if(illustrations.some(n=>box(n).y<=close.y+close.height||box(n).y+box(n).height>=title.y)||
     title.y+title.height>=description.y||description.y+description.height>=action.y||!middle(description,frame))return null;
 }else{
  const area=box(content),viewport=box(scroll),image=box(photo),emblem=box(badge),badgeLeaf=box(children(badge)[0]);
  if(area.x!==action.x||area.width!==action.width||area.y<=close.y+close.height||area.y+area.height!==action.y+action.height||
     viewport.x!==area.x||viewport.y!==area.y||viewport.width!==area.width||viewport.y+viewport.height>=action.y||
     image.y!==viewport.y||!middle(image,viewport)||image.width>=viewport.width/2||image.height*3!==image.width*4||
     !middle(emblem,image)||emblem.y+emblem.height/2!==image.y+image.height||title.y<=badgeLeaf.y+badgeLeaf.height)return null;
  const icons=[badge,...benefits.map(([icon])=>icon)];let clippedLast=false;
  for(const [index,icon]of icons.entries()){
   const outer=box(icon),inner=box(children(icon)[0]);
   if(inner.width!==close.width||!middle(inner,outer)||outer.width!==close.width*(index===0?5/8:1/2))return null;
   if(benefits.length===3&&index===3&&outer.height<outer.width){
    // Native accessibility clips the final passive row at the scroll viewport.
    // Its expanded decorative leaf may reach the CTA's top, never enter it.
    if(outer.y+outer.height!==viewport.y+viewport.height||inner.height>=close.height||
       inner.y+inner.height!==action.y||inner.y+close.height/2!==outer.y+outer.width/2||!inside(inner,area)||
       box(benefits[2][1]).y+box(benefits[2][1]).height!==viewport.y+viewport.height)return null;
    clippedLast=true;
   }else if(outer.width!==outer.height||inner.height!==close.height||
      inner.y+inner.height/2!==outer.y+outer.height/2||!inside(inner,viewport))return null;
  }
  let bottom=title.y+title.height;
  for(const [index,[icon,copy]]of benefits.entries()){
   const marker=box(icon),detail=box(copy),inner=box(children(icon)[0]);
   if(marker.y!==detail.y||detail.x!==inner.x+inner.width||inner.y<bottom||index===0&&inner.y===bottom||
      (!(clippedLast&&index===2)&&detail.y+detail.height>=viewport.y+viewport.height))return null;
   bottom=Math.max(detail.y+detail.height,inner.y+inner.height);
  }
 }
 return control(dismiss,true);
}
function matchNoticeDismiss(visible,sheet,{bounds,fullyVisible,label,control}){
 const app='com.bumble.app:id/',children=parent=>visible.filter(n=>n.parent===parent);
 const required=[
  ['match_tint','android.widget.FrameLayout','mutualAttraction_topContainer'],
  ['match_close','android.widget.ImageView','mutualAttraction_topContainer'],
  ['match_overflow_menu','android.widget.FrameLayout','mutualAttraction_topContainer'],
  ['match_scroll_view','android.widget.ScrollView','mutualAttraction_topContainer'],
  ['match_single_best_shot','android.widget.FrameLayout','mutualAttraction_topContainer'],
  ['match_composer','android.widget.FrameLayout','mutualAttraction_topContainer'],
  ['match_scrollable_content','android.view.ViewGroup','match_scroll_view'],
  ['match_matchPhoto','android.view.ViewGroup','match_scrollable_content'],
  ['match_explanationTitle','android.widget.TextView','match_scrollable_content'],
  ['match_explanationDescription','android.widget.TextView','match_scrollable_content'],
  ['brickPair_leftBrick','android.widget.ImageView','match_matchPhoto'],['brickPair_leftBorder','android.view.View','match_matchPhoto'],
  ['brickPair_badge','android.widget.ImageView','match_matchPhoto'],['brickPair_rightBrick','android.widget.ImageView','match_matchPhoto'],
  ['brickPair_rightBorder','android.view.View','match_matchPhoto'],
  ['composerMini_text','android.widget.EditText','match_composer'],['composerMini_icon','android.widget.ImageView','match_composer']
 ];
 if(!sheet||sheet.a.class!=='android.view.ViewGroup')return null;
 const roles={mutualAttraction_topContainer:sheet},known=new Set([sheet]);
 for(const [id,type,parent] of required){
  const matches=visible.filter(n=>n.a['resource-id']===app+id);
  if(matches.length!==1||matches[0].a.class!==type||matches[0].parent!==roles[parent])return null;
  roles[id]=matches[0];known.add(matches[0]);
 }
 // The match activity occupies its own window. Other roots or sibling overlays must stay untouched.
 let ancestor=sheet;
 for(const [type,id] of [['FrameLayout','android:id/content'],['FrameLayout',app+'action_bar_root'],['FrameLayout',''],['LinearLayout',''],['FrameLayout','']]){
  ancestor=ancestor.parent;
  if(!ancestor||ancestor.a.class!=='android.widget.'+type||(ancestor.a['resource-id']||'')!==id||children(ancestor).length!==1)return null;
  known.add(ancestor);
 }
 if(ancestor.parent?.tag!=='hierarchy')return null;
 const dismiss=roles.match_close,editor=roles.composerMini_text,send=roles.composerMini_icon;
 if(dismiss.a['content-desc']!=='Close'||dismiss.a.text||visible.filter(n=>label(n)==='Close').length!==1||
    editor.a.hint!=='Send a message...'||editor.a.text!==editor.a.hint||editor.a['content-desc']||editor.a.focusable!=='true'||
    editor.a.focused!=='false'||send.enabled||send.a['content-desc']!=='Send'||send.a.text)return null;
 const within=(n,container)=>{for(let p=n.parent;p;p=p.parent)if(p===container)return true;return false};
 const menu=visible.filter(n=>within(n,roles.match_overflow_menu));
 const option=menu.filter(n=>n.a['content-desc']==='Options'&&!n.a.text&&n.a.class==='android.view.View');
 if(option.length!==1||!menu.includes(option[0].parent)||option[0].parent.a.class!=='android.view.View')return null;
 const allowedClicks=new Set([dismiss,option[0].parent,roles.brickPair_rightBrick,editor,send]);
 const labels=new Set([dismiss,option[0],roles.match_explanationTitle,roles.match_explanationDescription,editor,send]);
 if(!roles.match_explanationTitle.a.text||!roles.match_explanationDescription.a.text)return null;
 const passiveSuggestion=visible.filter(n=>within(n,roles.match_single_best_shot));
 if(!passiveSuggestion.some(n=>n.a.class==='android.widget.TextView'&&n.a.text))return null;
 for(const n of menu){
  if(n.a['resource-id']||!['b.gjf','b.fwf','android.view.View','android.widget.Button'].includes(n.a.class))return null;
  known.add(n);
 }
 for(const n of passiveSuggestion){
  if(n.a['resource-id']||!['b.gjf','b.fwf','android.view.View','android.widget.TextView'].includes(n.a.class))return null;
  if(n.a.class==='android.widget.TextView'&&n.a.text&&!n.a['content-desc'])labels.add(n);
  known.add(n);
 }
 if(visible.some(n=>!known.has(n)||n.a.package!=='com.bumble.app'||!fullyVisible(n)||!n.enabled&&n!==send||
    (label(n)&&!labels.has(n))||(n.a.clickable==='true')!==allowedClicks.has(n)||(n.a.scrollable==='true')!==(n===roles.match_scroll_view)||
    n.a.focused==='true'||n.a.password==='true'||n.a.checkable==='true'||n.a.selected==='true'||n.a['long-clickable']==='true'&&n!==editor))return null;
 const close=bounds(dismiss),tint=bounds(roles.match_tint),menuBox=bounds(roles.match_overflow_menu),scroll=bounds(roles.match_scroll_view);
 const suggestion=bounds(roles.match_single_best_shot),composer=bounds(roles.match_composer);
 if(close.x!==tint.x||close.y!==tint.y||close.width!==close.height||close.width>tint.width/4||close.x+close.width>menuBox.x||
    close.y+close.height>scroll.y||scroll.y+scroll.height>suggestion.y||suggestion.y+suggestion.height>composer.y)return null;
 return control(dismiss,true);
}
// Only the ordinary People card stack is eligible for a swipe. Native IDs and
// drawing order distinguish the foreground card from the preloaded next card.
module.exports=function readBumble(xml,options,h){
 const {parse,bounds,fullyVisible,label,control,hash,result,block}=h;
 result.profileDiscriminator=null;
 if(options.foreground!=='com.bumble.app')return block('Bumble must be the selected device foreground app.');
 let nodes;try{nodes=parse(xml)}catch(error){return block(error.message)}
 result.screenKey=hash(nodes.map(n=>n.a));
 if(!nodes.length||nodes.some(n=>n.a.package&&n.a.package!=='com.bumble.app'))return block('Another app or system overlay is visible. Return to Bumble.');
 const visible=nodes.filter(n=>n.visible),id=name=>visible.filter(n=>n.a['resource-id']==='com.bumble.app:id/'+name),find=text=>visible.filter(n=>label(n)===text);
 if(nodes.some(n=>/\/photoBrowser_|\/photo_browser_item_image$/.test(n.a['resource-id']||''))){
  const key=photoViewer(nodes,visible,h);
  if(key)result.bumblePhotoViewerKey=key;
  return block(key?'Close the Bumble photo viewer to return to People.':'The Bumble photo viewer could not be verified.');
 }
 const optionalPromos=optionalPromoCopies.filter(copy=>[copy.heading,copy.subtitle].some(s=>s&&find(s).length));
 if(optionalPromos.length){
  const dismiss=optionalPromos.length===1&&optionalPromoDismiss(nodes,visible,optionalPromos[0],h);
  if(!dismiss)return block('The optional Bumble promotion or its Dismiss control could not be verified.');
  result.kind='promoOffer';result.controls.dismiss=dismiss;return result;
 }
 const matchesReminder=['You’ve got matches waiting','Someone’s popular! Why not see where your matches lead?','See matches'].some(s=>find(s).length);
 const premiumReminder=['You’re shining with Premium+','Don’t forget to use your 2 Spotlights','Don’t forget to use your 2 Compliments','Get connecting'].some(s=>find(s).length);
 if(matchesReminder||premiumReminder){
  const dismiss=matchesReminder!==premiumReminder&&composeReminderDismiss(nodes,visible,matchesReminder?'matches':'premium',h);
  if(!dismiss)return block('The Bumble reminder or its Close control could not be verified.');
  result.kind=matchesReminder?'chatReminder':'promoOffer';result.controls.dismiss=dismiss;return result;
 }
 const matchRoots=id('mutualAttraction_topContainer');
 if(matchRoots.length||id('match_close').length||id('match_composer').length){
  const dismiss=matchRoots.length===1&&matchNoticeDismiss(visible,matchRoots[0],h);
  if(!dismiss)return block('The Bumble match screen or its empty message field could not be verified.');
  result.kind='matchNotice';result.controls.dismiss=dismiss;return result;
 }
 // Exact native matched-person reminder: Close is the only authorized action.
 const reminderTitle=visible.filter(n=>n.a.class==='android.widget.TextView'&&/^Why not message .+\?$/.test(label(n)));
 const reminderBody=find('You’ve already matched with them, and you two could be cute together.'),chat=find('Start chat'),close=find('Close');
 if(reminderTitle.length===1&&reminderBody.length===1&&chat.length===1&&close.length===1){
  const sheet=close[0].parent,chatButton=chat[0].parent,allowed=new Set([reminderTitle[0],reminderBody[0],chat[0],close[0]]);
  if(sheet?.a.class==='android.view.View'&&reminderTitle[0].parent===sheet&&reminderBody[0].parent===sheet&&chatButton?.parent===sheet&&chatButton.a.class==='android.view.View'&&chatButton.a.clickable==='true'&&close[0].a.class==='android.widget.ImageView'&&close[0].a.clickable==='true'&&close[0].enabled&&[...allowed].every(fullyVisible)&&!visible.some(n=>(label(n)&&!allowed.has(n))||(n.a.clickable==='true'&&n!==close[0]&&n!==chatButton)||/EditText$/.test(n.a.class||''))){
   result.kind='chatReminder';result.controls.dismiss=control(close[0],true);return result;
  }
 }
 const feedbackTitle = find('Enjoying Bumble?');
 const feedbackBody = find('We’d love your feedback.');
 if (feedbackTitle.length || feedbackBody.length) {
  const yes = find('Yes'), no = find('No');
  const invalid = () => block('The Bumble feedback prompt requires attention.');
  if (![feedbackTitle, feedbackBody, yes, no, close].every(matches => matches.length === 1)) return invalid();
  const heading = feedbackTitle[0], body = feedbackBody[0], dismiss = close[0], sheet = dismiss.parent;
  const allowedLabels = new Set([heading, body, yes[0], no[0], dismiss]);
  const choices = [yes[0].parent, no[0].parent];
  const allowedClicks = new Set([dismiss, ...choices]);
  const allowedButtons = new Set();
  if (sheet?.a.class !== 'android.view.View' || !fullyVisible(sheet) || heading.parent !== sheet || body.parent !== sheet) return invalid();
  if (![heading, body, yes[0], no[0]].every(n => n.a.class === 'android.widget.TextView' && n.a.text === label(n) && !n.a['content-desc'] && n.a.clickable === 'false' && n.enabled && fullyVisible(n))) return invalid();
  for (const choice of choices) {
   if (choice?.parent !== sheet || choice.a.class !== 'android.view.View' || choice.a.clickable !== 'true' || !choice.enabled || !fullyVisible(choice)) return invalid();
   const children = visible.filter(n => n.parent === choice);
   const native = children.find(n => n.a.class === 'android.widget.Button');
   if (children.length !== 2 || !native || label(native) || native.a.clickable !== 'false' || !native.enabled || !fullyVisible(native) || native.a.bounds !== choice.a.bounds) return invalid();
   allowedButtons.add(native);
  }
  if (visible.some(n => (label(n) && !allowedLabels.has(n)) || (n.a.clickable === 'true' && !allowedClicks.has(n)) ||
      (n.a.class === 'android.widget.Button' && !allowedButtons.has(n)) || /(?:EditText|Dialog|PopupWindow)$/.test(n.a.class || ''))) return invalid();

  // The hit area straddles the sheet's top-left corner. Only the lower half
  // belongs to the visible sheet and is safe to use as the dismissal target.
  const corner = bounds(dismiss), frame = bounds(sheet);
  if (dismiss.a.class !== 'android.view.View' || dismiss.a['content-desc'] !== 'Close' || dismiss.a.text || dismiss.a.clickable !== 'true' || !dismiss.enabled || !corner ||
      corner.x !== frame.x || corner.height !== 2 * corner.width || corner.y + corner.width !== frame.y || corner.width > frame.width / 8) return invalid();
  const [titleBox, bodyBox, yesBox, noBox] = [heading, body, ...choices].map(bounds);
  if (corner.y + corner.height > titleBox.y || titleBox.y + titleBox.height > bodyBox.y || bodyBox.y + bodyBox.height > yesBox.y ||
      yesBox.y + yesBox.height > noBox.y || yesBox.x !== noBox.x || yesBox.width !== noBox.width || yesBox.height !== noBox.height) return invalid();
  const target = { x: corner.x, y: frame.y, width: corner.width, height: corner.width };
  result.kind = 'feedbackPrompt';
  result.controls.dismiss = { label: 'Close', bounds: target, key: hash(['bumble-feedback-close', target]) };
  return result;
 }
 // This full-screen Compose promotion contains previously liked profiles. Its
 // tiles and Compliment controls are content, never ordinary Like targets.
 const secondChanceTitle=find('Second time’s a charm');
 const secondChanceBody=find('You’ve already liked these bees, why not use Compliments to help you stand out?');
 if(secondChanceTitle.length||secondChanceBody.length){
  const invalid=()=>block('The Bumble second-chance promotion requires attention.'),back=find('Back');
  if(secondChanceTitle.length!==1||secondChanceBody.length!==1||back.length!==1)return invalid();
  const heading=secondChanceTitle[0],body=secondChanceBody[0],dismiss=back[0],header=heading.parent,scroll=header?.parent,sheet=scroll?.parent;
  const children=p=>visible.filter(n=>n.parent===p),within=(n,p)=>{for(let a=n.parent;a;a=a.parent)if(a===p)return true;return false};
  if(sheet?.a.class!=='android.view.View'||sheet.parent?.a.class!=='androidx.compose.ui.platform.ComposeView'||
     scroll?.a.class!=='android.view.View'||scroll.a.scrollable!=='true'||header?.a.class!=='android.view.View'||body.parent!==header||dismiss.parent!==sheet)return invalid();
  const counter=children(sheet).filter(n=>n!==dismiss&&n!==scroll),decoration=children(header).filter(n=>n!==heading&&n!==body);
  if(counter.length!==1||counter[0].a.class!=='android.view.View'||counter[0].a.clickable!=='true'||
     decoration.length!==1||decoration[0].a.class!=='android.view.View'||label(decoration[0]))return invalid();
  const counterText=children(counter[0]);
  if(counterText.length!==1||counterText[0].a.class!=='android.widget.TextView'||!/^\d+$/.test(counterText[0].a.text||''))return invalid();
  if(![sheet,scroll,header,heading,body,dismiss].every(n=>n.enabled&&fullyVisible(n))||
     ![heading,body].every(n=>n.a.class==='android.widget.TextView'&&n.a.text===label(n)&&!n.a['content-desc'])||
     dismiss.a.class!=='android.widget.ImageView'||dismiss.a['content-desc']!=='Back'||dismiss.a.text||dismiss.a.clickable!=='true')return invalid();
  const frame=bounds(sheet),target=bounds(dismiss),viewport=bounds(scroll),titleBox=bounds(heading),bodyBox=bounds(body),headerBox=bounds(header),countBox=bounds(counter[0]);
  if(!countBox||!fullyVisible(counter[0])||target.x!==frame.x||target.y!==frame.y||target.width!==target.height||target.width>frame.width/4||
     target.x+target.width>countBox.x||Math.max(target.y+target.height,countBox.y+countBox.height)>viewport.y||
     viewport.x!==frame.x||viewport.width!==frame.width||viewport.y+viewport.height!==frame.y+frame.height||
     titleBox.y+titleBox.height>bodyBox.y)return invalid();
  const tiles=children(scroll).filter(n=>n!==header);
  if(!tiles.length||tiles.some(n=>n.a.class!=='android.view.View'||!bounds(n)||bounds(n).y<headerBox.y+headerBox.height))return invalid();
  const chrome=new Set([sheet,scroll,header,heading,body,decoration[0],dismiss,counter[0],counterText[0]]);
  for(let p=sheet.parent;p?.tag==='node';p=p.parent)chrome.add(p);
  for(const n of visible){
   const tile=tiles.find(p=>n===p||within(n,p));
   if(!chrome.has(n)&&!tile)return invalid();
   if(['focused','selected','checkable','checked','password','long-clickable'].some(k=>n.a[k]==='true')||
      n.a.scrollable==='true'&&n!==scroll)return invalid();
   if(tile){
    const b=bounds(n);
    if(!['android.view.View','android.widget.ImageView','android.widget.TextView'].includes(n.a.class)||!b||
       b.x<viewport.x||b.x+b.width>viewport.x+viewport.width||b.y<headerBox.y+headerBox.height||
       n.a.clickable==='true'&&n.a.class==='android.widget.TextView')return invalid();
   }else if(n!==dismiss&&n!==counter[0]&&(n.a.clickable==='true'||label(n)&&![heading,body,counterText[0]].includes(n)))return invalid();
  }
  result.kind='promoOffer';result.controls.dismiss=control(dismiss,true);return result;
 }
 // Observed native SuperSwipe offer. Only Close is exposed; purchase stays inaccessible.
 const offerTitle=find('50% off 15 SuperSwipes'),offerBody=find('Really like someone? Send a SuperSwipe and you’re sure to be seen'),price=find('Normal price $34.99'),buy=find('Only $17.49'),terms=find('Terms and Conditions'),timer=visible.filter(n=>/^Offer ends in \d{1,2}:[0-5]\d$/.test(label(n)));
 if(close.length===1&&[offerTitle,offerBody,price,buy,terms,timer].every(a=>a.length===1)){
  const sheet=close[0].parent,scroll=offerTitle[0].parent,purchase=buy[0].parent,allowed=new Set([close[0],offerTitle[0],offerBody[0],price[0],buy[0],terms[0],timer[0]]);
  if(sheet?.a.class==='android.view.View'&&scroll?.a.class==='android.widget.ScrollView'&&scroll.parent===sheet&&offerBody[0].parent===scroll&&purchase?.a.class==='android.view.View'&&purchase.parent===sheet&&purchase.a.clickable==='true'&&[price[0],terms[0],timer[0]].every(n=>n.parent===sheet)&&close[0].a.class==='android.widget.ImageView'&&close[0].a.clickable==='true'&&close[0].enabled&&terms[0].a.class==='android.widget.Button'&&terms[0].a.clickable==='true'&&[offerTitle[0],offerBody[0],price[0],buy[0],timer[0]].every(n=>n.a.class==='android.widget.TextView'&&n.a.clickable!=='true')&&[...allowed].every(fullyVisible)&&!visible.some(n=>(label(n)&&!allowed.has(n))||(n.a.clickable==='true'&&![close[0],purchase,terms[0]].includes(n))||/EditText$/.test(n.a.class||''))){
   // The centered countdown changes glyph width; retain its center, row and height.
   const tb=bounds(timer[0]),sb=bounds(sheet),center=sb.x+sb.width/2;if(Math.abs(tb.x+tb.width/2-center)>1)return block('Bumble offer countdown layout requires attention.');
   result.screenKey=hash(nodes.map(n=>n===timer[0]?{...n.a,text:'Offer ends in <countdown>',bounds:JSON.stringify([center,tb.y,tb.height])}:n.a));
   result.kind='promoOffer';result.controls.dismiss=control(close[0],true);return result;
  }
 }
 const title=id('alertTitle');
 if(title.length){
  const pass=title.length===1&&label(title[0])==='Not interested?';
  const heading=pass?'Not interested?':'Interested?',body=pass?"Swiping a profile to the left means that you aren't interested.":'Swiping a profile to the right means that you want to connect!',button=pass?'NOT INTERESTED':'YES';
  const yes=visible.filter(n=>n.a['resource-id']==='android:id/button1'&&label(n)===button),cancel=visible.filter(n=>n.a['resource-id']==='android:id/button2'&&label(n)==='CANCEL');
  const expected=new Set([heading,body,button,'CANCEL']);
  if(title.length===1&&label(title[0])===heading&&find(body).length===1&&yes.length===1&&cancel.length===1&&!visible.some(n=>label(n)&&!expected.has(label(n)))&&!visible.some(n=>n.a.clickable==='true'&&!yes.includes(n)&&!cancel.includes(n))&&control(yes[0],true)&&control(cancel[0],true)){
   result.kind='swipeConfirm';result.swipeDirection=pass?'left':'right';result.identity=hash(['bumble-first-like',result.screenKey]);result.controls.confirm=control(yes[0],true);return result;
  }
  return block('A Bumble dialog requires attention.');
 }
 if(visible.some(n=>/(?:Dialog|AlertDialog|PopupWindow)$/.test(n.a.class||'')||/:id\/(?:button1|permission_allow_button)$/.test(n.a['resource-id']||'')))return block('A dialog requires attention.');
 const within=(n,parent)=>{for(let p=n;p;p=p.parent)if(p===parent)return true;return false};
 const main=id('mainApp_root'),stack=id('encountersStackContainer'),people=visible.filter(n=>n.a['content-desc']==='People');
 if(main.length!==1||stack.length!==1||people.length!==1||![people[0],people[0].parent].some(n=>n?.a.selected==='true')||!within(stack[0],main[0]))return block('Open Bumble’s ordinary People feed.');
 if(visible.some(n=>!within(n,main[0])&&(label(n)||n.a.clickable==='true')))return block('An unfamiliar Bumble overlay requires attention.');
 // Known first-use animation gives the same ordinary swipe, followed by exact confirmation.
 const roots=id('profile_root_container').filter(n=>within(n,stack[0]));
 const emptyLabels=['Why not adjust those filters?','You’ve seen everyone nearby. But, never fear, someone great could be just outside your filters.','Adjust your filters'];
 if(!roots.length&&emptyLabels.every(text=>find(text).length===1&&within(find(text)[0],stack[0]))){result.kind='empty';result.reason='No more profiles within your Bumble filters.';return result;}
 const entries=roots.map(root=>{let layer=root;while(layer.parent&&layer.parent!==stack[0])layer=layer.parent;return {root,layer,order:Number(layer.a['drawing-order'])}});
 if(!entries.length||entries.some(e=>!Number.isInteger(e.order)||e.order<1)||new Set(entries.map(e=>e.layer)).size!==entries.length)return block('The visible Bumble card is ambiguous.');
 const top=entries.filter(e=>e.order===Math.max(...entries.map(e=>e.order)));
 if(top.length!==1)return block('The visible Bumble card is ambiguous.');
 const root=top[0].root,lists=id('encountersGridProfile_list').filter(n=>within(n,root));
 if(lists.length!==1||!fullyVisible(lists[0])||!lists[0].enabled)return block('The Bumble profile card is unavailable.');
 const nativeFooterLayout=[main[0],stack[0],root].every(n=>n.a.class==='android.widget.FrameLayout')&&lists[0].a.class==='androidx.recyclerview.widget.RecyclerView';
 if(nativeFooterLayout)result.actionStrategy='footer';
 const finishProfile=()=>{
  if(nativeFooterLayout){
   const route=peopleWheel(nodes,{main:main[0],stack:stack[0],root,list:lists[0],entries,top:top[0],people:people[0],surface:result.footerScrollSurface},h);
   if(route)Object.assign(result,route);
  }
  return result;
 };
 const cardNodes=visible.filter(n=>within(n,root));
 const media=cardNodes.filter(n=>/.[’']s main (?:photo|video)$/.test(label(n))&&bounds(n));
 if(media.length>1)return block('The main profile media is ambiguous.');
 const mainMedia=media[0],isVideo=mainMedia&&/[’']s main video$/.test(label(mainMedia));
 result.kind='profile';result.name=mainMedia?label(mainMedia).replace(/[’']s main (?:photo|video)$/,''):'';result.context.name=result.name;
 result.context.bio=cardNodes.filter(n=>fullyVisible(n)&&n.a.text).map(n=>n.a.text).join('\n').slice(0,12000);
 // Static evidence is separate from photo fingerprints: pixels may change on
 // the same person. Only the complete main-media card's unique name/age header
 // can distinguish same-name profiles; missing/unsupported layouts stay null.
 if(mainMedia&&mainMedia.enabled&&fullyVisible(mainMedia)){
  const parent=mainMedia.parent,b=bounds(mainMedia),p=parent&&bounds(parent);
  const players=cardNodes.filter(n=>n.a['resource-id']==='com.bumble.app:id/videoView_videoContainer'&&within(n,parent));
  if(parent?.a.class==='android.view.View'&&p&&p.x===b.x&&p.y===b.y&&p.width===b.width&&p.height===b.height&&fullyVisible(parent)&&(!isVideo||(players.length===1&&players[0].a.class==='android.widget.FrameLayout'))){
   const headers=cardNodes.filter(n=>within(n,parent)&&!within(n,mainMedia)&&!players.some(player=>within(n,player))&&n.a.class==='android.widget.TextView'&&/^.+, \d+$/.test(n.a.text||''));
   const header=headers[0],match=header&&/^(.+), ([1-9]\d{1,2})$/.exec(header.a.text);
   if(headers.length===1&&header.enabled&&fullyVisible(header)&&(!header.a['content-desc']||header.a['content-desc']===header.a.text)&&match&&match[1]===result.name&&Number(match[2])>=18&&Number(match[2])<=120)result.profileDiscriminator=hash(['bumble-static-profile',match[1],Number(match[2])]);
  }
 }
 if(isVideo){
  // Video pixels change during playback. Bind to the fully visible native video
  // card's name/age and additional static text, never to a sampled video frame.
  const parent=mainMedia.parent,b=bounds(mainMedia),p=parent&&bounds(parent);
  const players=cardNodes.filter(n=>n.a['resource-id']==='com.bumble.app:id/videoView_videoContainer'&&within(n,parent));
  if(p&&p.x===b.x&&p.y===b.y&&p.width===b.width&&p.height===b.height&&fullyVisible(mainMedia)&&fullyVisible(parent)&&players.length===1&&players[0].a.class==='android.widget.FrameLayout'){
   const texts=cardNodes.filter(n=>within(n,parent)&&!players.some(player=>within(n,player))&&fullyVisible(n)&&n.a.class==='android.widget.TextView'&&n.a.text).map(n=>label(n));
   const headers=texts.filter(text=>{const m=/^(.+), (\d{2,3})$/.exec(text);return m&&m[1]===result.name&&Number(m[2])>=18&&Number(m[2])<=120});
   const details=[...new Set(texts.filter(text=>text!==headers[0]&&text.length>=3))].sort();
   if(headers.length===1&&details.length)result.identity=hash(['bumble-main-video',result.name,headers[0],details]);
  }
  if(!result.identity)result.reason='Bumble’s main video needs fully visible name, age and profile details before swiping.';
 }else{
  result.photos=media.filter(fullyVisible).map(n=>({key:hash(['bumble-main-photo',label(n)]),bounds:bounds(n),like:null}));
  result.identity=result.name&&result.photos.length&&/^[a-f0-9]{16}$/.test(options.photoIdentity||'')?hash(['bumble-profile',result.name,options.photoIdentity]):null;
  if(!result.identity)result.reason='Return to the top of the profile to verify its main photo before swiping.';
 }
 // The native summary video can omit its main-video accessibility label. Its
 // complete player and sibling static facts still identify the foreground card.
 if(!mainMedia&&nativeFooterLayout){
  const summaries=cardNodes.filter(n=>n.a['resource-id']==='com.bumble.app:id/encountersGridItem_summaryContainer');
  const players=cardNodes.filter(n=>n.a['resource-id']==='com.bumble.app:id/videoView_videoContainer');
  if(summaries.length===1&&players.length===1){
   const summary=summaries[0],player=players[0],content=player.parent?.parent?.parent,click=content?.parent,outer=click?.parent,box=bounds(lists[0]);
   const sameBox=n=>{const b=n&&bounds(n);return b&&b.x===box.x&&b.y===box.y&&b.width===box.width&&b.height===box.height&&n.enabled&&fullyVisible(n)};
   if(summary.a.class==='androidx.compose.ui.platform.ComposeView'&&summary.parent===lists[0]&&player.a.class==='android.widget.FrameLayout'&&player.parent?.a.class==='android.view.ViewGroup'&&content?.a.class==='android.view.View'&&click?.a.class==='android.view.View'&&click.a.clickable==='true'&&outer?.a.class==='android.view.View'&&outer.parent===summary&&[summary,outer,click,content,player.parent.parent,player.parent,player].every(sameBox)){
    const texts=cardNodes.filter(n=>within(n,content)&&!within(n,player)&&n.a.class==='android.widget.TextView'&&n.a.text);
    const headers=texts.filter(n=>/^.+, \d+$/.test(n.a.text)),header=headers[0],match=header&&/^(.+), ([1-9]\d{1,2})$/.exec(header.a.text),panel=header?.parent;
    const staticText=n=>n.enabled&&fullyVisible(n)&&n.a.clickable!=='true'&&(!n.a['content-desc']||n.a['content-desc']===n.a.text);
    if(headers.length===1&&match&&Number(match[2])>=18&&Number(match[2])<=120&&panel?.a.class==='android.view.View'&&panel.parent===content&&fullyVisible(panel)&&staticText(header)){
     const details=texts.filter(n=>n!==header&&n.parent===panel&&staticText(n)&&label(n).length>=3&&bounds(n).y>=bounds(header).y+bounds(header).height).map(label);
     // Some complete summary videos expose only their own name/age header.
     // Keep their identity static; changing video frames cannot prove a new person.
     if(details.length||texts.length===1){
      result.name=match[1];result.context.name=result.name;result.identity=hash(['bumble-main-video',result.name,header.a.text,[...new Set(details)].sort()]);
      result.profileDiscriminator=hash(['bumble-static-profile',result.name,Number(match[2])]);result.reason='';
     }
    }
   }
  }
 }
 if(result.identity){const b=bounds(lists[0]);result.controls.like={key:hash(['bumble-right',b]),bounds:b,direction:'right',label:'Swipe right to Like'};result.controls.skip={key:hash(['bumble-left',b]),bounds:b,direction:'left',label:'Swipe left to pass'};}
 // Native voting controls are separate from main-card gesture evidence. Scrolling
 // removes the main photo, so only the controller's verified review can bind identity.
 const footers=id('encountersGridItem_votingContainer').filter(n=>within(n,root));
 if(footers.length&&nativeFooterLayout){
  if(footers.length!==1)return block('The Bumble voting footer is ambiguous.');
  const footer=footers[0],footerNodes=cardNodes.filter(n=>within(n,footer)),labels=['Not for me','Send SuperSwipe','Like'];
  if(footer.a.class!=='androidx.compose.ui.platform.ComposeView'||footer.parent!==lists[0]||!footer.enabled||footer.a.clickable==='true'||label(footer))return block('The Bumble voting footer is unavailable.');
  const unavailable = () => block('The Bumble footer control bounds are not verified.');
  const children = parent => footerNodes.filter(n => n.parent === parent);
  const wrappers = children(footer), rows = wrappers.length === 1 ? children(wrappers[0]) : [];
  const wrapper = wrappers[0], row = rows[0];
  if (rows.length !== 1 || [wrapper, row].some(n => n.a.class !== 'android.view.View' || n.a.clickable === 'true' || label(n))) return unavailable();

  const host = bounds(footer), outer = bounds(wrapper), inner = bounds(row), viewport = bounds(lists[0]);
  if (!host || !outer || !inner) return unavailable();
  const bottom = box => box.y + box.height;
  const right = box => box.x + box.width;
  const equalBounds = (a,b) => a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const contains = (a,b) => b.x >= a.x && right(b) <= right(a) && b.y >= a.y && bottom(b) <= bottom(a);
  const overlaps = (a,b) => a && b && a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y;
  const visibleTop = Math.max(outer.y, viewport.y), visibleBottom = Math.min(bottom(outer), bottom(viewport));
  const visibleRow = { x: outer.x, y: visibleTop, width: outer.width, height: visibleBottom - visibleTop };
  // Classify clipping from the native containers alone. Android may truncate
  // a child's bounds a second time at the display edge, or omit it entirely.
  const clipped = visibleRow.height > 0 && visibleRow.height < outer.height && contains(viewport, visibleRow) &&
   (equalBounds(host, outer) || equalBounds(host, visibleRow)) && inner.y === outer.y && inner.height === outer.height && contains(outer, inner);

  const actions = new Map(), reportedBoxes = [];
  for (const button of children(row)) {
   const parts = children(button), box = bounds(button);
   if (button.a.class !== 'android.view.View' || button.a.clickable !== 'true' || label(button) || parts.length > 2) return unavailable();
   const markers = parts.filter(n => n.a.class === 'android.view.View');
   const roles = parts.filter(n => n.a.class === 'android.widget.Button');
   if (markers.length > 1 || roles.length > 1 || parts.length !== markers.length + roles.length ||
       parts.some(n => children(n).length || n.a.clickable !== 'false') || roles.some(label)) return unavailable();
   const marker = markers[0], role = roles[0], text = marker && label(marker);
   if (text && (!labels.includes(text) || actions.has(text))) return block('An unfamiliar Bumble footer control requires attention.');
   if (box && text !== 'Send SuperSwipe') reportedBoxes.push(box);
   if (clipped) {
    // Only an offscreen control may lose its semantic label. A shifted child
    // outside its parent column is inconsistent with vertical clipping.
    if (!text && (!box || overlaps(box, visibleRow))) return unavailable();
    if (box && parts.some(n => { const child = bounds(n); return child && (child.x < box.x || right(child) > right(box)); })) return unavailable();
   } else if (!text || !role || ![button, marker, role].every(n => n.enabled && fullyVisible(n)) ||
              !equalBounds(box, bounds(marker)) || !equalBounds(box, bounds(role))) return unavailable();
   if (text) actions.set(text, { button, box });
  }

  const bars = id('mainApp_navigationTabBar'), bar = bars.length === 1 ? bars[0] : null;
  const verifiedBar = clipped && bar?.a.class === 'android.widget.FrameLayout' && within(bar, main[0]) &&
   !within(bar, stack[0]) && within(people[0], bar) && fullyVisible(bar) && bounds(bar).y >= bottom(viewport);
  const protectedAreas = clipped ? [visibleRow, ...reportedBoxes] : reportedBoxes;
  const extraInput = n => ['long-clickable','context-clickable','scrollable','checkable','editable'].some(key => n.a[key] === 'true');
  const inputRole = n => /(?:Button|EditText|Switch|CheckBox|Spinner|SeekBar|RatingBar|ScrollView|RecyclerView|WebView)$/.test(n.a.class || '');
  const overlays = visible.filter(n => (label(n) || n.a.clickable === 'true' || extraInput(n) || inputRole(n)) &&
   !within(n, footer) && !within(footer, n) && !entries.some(e => e.root !== root && within(n, e.root)) &&
   !(verifiedBar && within(n, bar) && fullyVisible(n)) && protectedAreas.some(area => overlaps(bounds(n), area)));
  let filterBounds;
  if (overlays.length) {
   // Android also exposes the empty-queue layer behind the final People card.
   // Its title and explanation can intersect the voting row in screen coordinates.
   const below = nodes.filter(n => n.parent === stack[0] && n !== top[0].layer);
   const layer = below[0];
   const order = Number(layer?.a['drawing-order']);
   const ordinaryUnderlay = entries.length === 1 && below.length === 1 &&
    top[0].layer.a.class === 'android.widget.FrameLayout' && layer.a.class === 'androidx.compose.ui.platform.ComposeView' &&
    Number.isInteger(order) && order > 0 && order < top[0].order;
   const branch = ordinaryUnderlay ? nodes.filter(n => within(n,layer)) : [];
   const lines = emptyLabels.map(value => branch.find(n => n.a.text === value));
   const [title, explanation, adjust] = lines;
   const button = adjust?.parent;
   const role = branch.find(n => n.a.class === 'android.widget.Button');
   const verified = branch.length === 10 && lines.every(n => n?.a.class === 'android.widget.TextView') &&
    title.parent === explanation.parent && button?.parent === title.parent && role?.parent === button &&
    button.a.class === 'android.view.View' && button.a.clickable === 'true' &&
    branch.every(n => n.enabled && n.visible && !n.a['content-desc'] && !n.a['resource-id'] &&
     !extraInput(n) &&
     (n === button || n.a.clickable === 'false') && (lines.includes(n) || (!label(n) &&
      (n === layer || n === role || n.a.class === 'android.view.View'))));
   if (!verified || !overlays.every(n=>n===title||n===explanation||n===button||n===role||n===adjust))
    return block('An overlay covers the Bumble voting controls.');
   if (overlays.some(n=>n===button||n===role||n===adjust)) {
    if (clipped || ![button,role,adjust].every(fullyVisible) || !equalBounds(bounds(button),bounds(role)) ||
        !contains(bounds(button),bounds(adjust))) return block('An overlay covers the Bumble voting controls.');
    filterBounds=bounds(button);
   }
  }
  if (clipped) {
   result.controls.like = null;
   result.controls.skip = null;
   return finishProfile();
  }
  if (!fullyVisible(footer) || actions.size !== labels.length) return unavailable();
  const [pass, paid, like] = labels.map(text => actions.get(text));
  const square = action => action.box.width === action.box.height;
  if (![pass, paid, like].every(square) || pass.box.y !== like.box.y || pass.box.width !== like.box.width ||
      right(pass.box) >= paid.box.x || right(paid.box) >= like.box.x || paid.box.y >= pass.box.y) return block('The Bumble footer voting layout is not verified.');
  if (filterBounds) {
   // A separate lower layer can project its filter button across both voting
   // targets. Allow one scroll on the front card, well above the entire row.
   // Neither a foreground vote nor the underlying filter is a valid tap here.
   const spansVotes=[pass,like].every(({box})=>filterBounds.x<=box.x&&right(filterBounds)>=right(box)&&
    filterBounds.y>box.y&&bottom(filterBounds)<bottom(box)&&filterBounds.y<box.y+box.height/2&&bottom(filterBounds)>box.y+box.height/2);
   const surface={x:viewport.x+Math.floor(viewport.width*.68),y:viewport.y+Math.ceil(viewport.height*.15),
    width:Math.floor(viewport.width*.20),height:Math.floor(viewport.height*.24)};
   const inputs=visible.filter(n=>n!==lists[0]&&(n.a.clickable==='true'||extraInput(n)||inputRole(n)));
   if (!spansVotes || lists[0].a.scrollable!=='true' || surface.width<96 || surface.height<120 ||
       bottom(surface)>=host.y || inputs.some(n=>!bounds(n)||overlaps(bounds(n),surface)))
    return block('An overlay covers the Bumble voting controls.');
   result.controls.like=null;result.controls.skip=null;result.footerScrollSurface=surface;
   return finishProfile();
  }
  result.controls.profilePass = { ...control(pass.button, true), label: 'Not for me' };
  result.controls.profileLike = { ...control(like.button, true), label: 'Like' };
 }
 return finishProfile();
};
