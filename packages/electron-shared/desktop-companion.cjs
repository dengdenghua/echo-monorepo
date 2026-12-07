"use strict";
const fs=require("fs"),path=require("path"),{pathToFileURL}=require("url");
const {createProjector,clampBounds}=require("./companion-state.cjs");
const source=require("./companion-source.cjs");
const {readTasks,openConversation}=source;
function createDesktopCompanion({app,BrowserWindow,ipcMain,screen,Menu,getMainWindow,devURL,brand="Echo"}){
 const stateFile=path.join(app.getPath("userData"),"desktop-companion.json"),url=pathToFileURL(path.join(__dirname,"companion.html")).href;
 let win=null,timer=null,dragTimer=null,hitTimer=null,drag=null,refreshing=false,stopped=false,quiet=false,covered=false,tvRegion=null,ecoContext=null,lastEcoPollAt=0,lastSnapshot=0,mouseIgnored=null,nativeShape=false;
 let state={status:"offline",mood:"offline",label:"正在连接 "+brand,title:"",activeCount:0,agentName:"",executionEngine:"",meta:"",continuityApprovalCount:0};
 const projector=createProjector();
 let saved={};try{saved=JSON.parse(fs.readFileSync(stateFile,"utf8"))}catch{}
 function persist(){try{fs.mkdirSync(path.dirname(stateFile),{recursive:true});fs.writeFileSync(stateFile,JSON.stringify(saved))}catch{}}
 function broadcast(){if(win&&!win.isDestroyed())win.webContents.send("companion:state",state);}
 function trusted(e){return win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&e.senderFrame.url===url;}
 const channels=[];
 function handle(channel,fn){channels.push(channel);ipcMain.handle(channel,(e,...args)=>{if(!trusted(e))throw Error("Untrusted companion sender");return fn(...args)})}
 function tvDocked(){return Boolean(tvRegion&&tvRegion.width>0&&tvRegion.height>0);}
 function tvHidden(){return Boolean(tvRegion&&(tvRegion.width<=0||tvRegion.height<=0));}
 function position(){const area=screen.getPrimaryDisplay().workArea,b={x:Number.isFinite(saved.x)?saved.x:area.x+area.width-230,y:Number.isFinite(saved.y)?saved.y:area.y+area.height-(brand==="Echo OS"?420:245),width:210,height:220};return clampBounds(b,screen.getDisplayMatching(b).workArea);}
 function dockedBounds(){
  const mw=getMainWindow?.();
  const cb=typeof mw?.getContentBounds==="function"?mw.getContentBounds():(typeof mw?.getBounds==="function"?mw.getBounds():{x:0,y:0});
  const anchor={x:(cb.x||0)+tvRegion.x,y:(cb.y||0)+tvRegion.y,width:Math.max(1,tvRegion.width),height:Math.max(1,tvRegion.height)};
  const area=screen.getDisplayMatching(anchor).workArea;
  return clampBounds({x:anchor.x+Math.round((tvRegion.width-210)/2),y:anchor.y+Math.round((tvRegion.height-220)/2),width:210,height:220},area);
 }
 function applyVisibilityAndPosition(restoreSaved=false){
  if(!win||win.isDestroyed())return;
  if(stopped||saved.visible===false||quiet||covered||tvHidden()){
   if(win.isVisible?.())win.hide?.();
   return;
  }
  if(tvDocked()){
   const b=dockedBounds();
   if(typeof win.setBounds==="function")win.setBounds(b);
   else win.setPosition?.(b.x,b.y);
  }else if(restoreSaved){
   const b=position();
   if(typeof win.setBounds==="function")win.setBounds(b);
   else win.setPosition?.(b.x,b.y);
  }
  if(!win.isVisible?.())win.showInactive?.();
  win.setAlwaysOnTop?.(true,"screen-saver");
  win.moveTop?.();
 }
 function moveDrag(cursor){if(!drag||!win||win.isDestroyed()||!cursor||!Number.isFinite(cursor.x)||!Number.isFinite(cursor.y)||Math.abs(cursor.x)>100000||Math.abs(cursor.y)>100000)return;const dx=cursor.x-drag.cursor.x,dy=cursor.y-drag.cursor.y;if(Math.hypot(dx,dy)>=5)drag.moved=true;if(drag.moved)win.setBounds(clampBounds({...drag.bounds,x:drag.bounds.x+dx,y:drag.bounds.y+dy},screen.getDisplayNearestPoint(cursor).workArea));}
 function stopDrag(point){moveDrag(point);const moved=drag?.moved||false;clearInterval(dragTimer);dragTimer=null;drag=null;if(win&&!win.isDestroyed()&&!tvDocked()){const b=win.getBounds();saved.x=b.x;saved.y=b.y;persist();}if(moved&&process.platform==="linux"){const main=getMainWindow();if(main&&!main.isDestroyed?.())main.focus?.();}return {moved};}
 function hide(){saved.visible=false;persist();win?.hide?.();stopDrag();}
 async function refresh(forceEco=false){
  if(stopped||refreshing||!win||win.isDestroyed())return getState();refreshing=true;
  try{
   const wc=getMainWindow?.()?.webContents;
   const snapshot=await readTasks(wc,devURL);if(stopped)return getState();
   const now=Date.now();lastSnapshot=now;
   if(snapshot?.connected&&typeof source.readEcosystemContext==="function"&&(forceEco||!ecoContext||now-lastEcoPollAt>=15000)){
    lastEcoPollAt=now;
    const nextEco=await source.readEcosystemContext(wc,devURL).catch(()=>null);
    if(nextEco)ecoContext=nextEco;
   }else if(!snapshot?.connected){ecoContext=null;}
   state=projector.update(snapshot,now,ecoContext);
   quiet=Boolean(snapshot?.quiet);
   applyVisibilityAndPosition();
  }catch{state=projector.update({connected:false});}finally{refreshing=false;if(!stopped)broadcast();}
  return getState();
 }
 function start(){
  if(process.env.ECHO_PET_DISABLED==="1")return {ok:false,reason:"disabled"};
  saved.visible=true;persist();stopped=false;
  if(win&&!win.isDestroyed()){applyVisibilityAndPosition();return {ok:true};}
  win=new BrowserWindow({...position(),parent:process.platform==="linux"?getMainWindow():undefined,title:brand+" 小怪兽",transparent:true,backgroundColor:"#00000000",frame:false,resizable:false,hasShadow:false,skipTaskbar:true,alwaysOnTop:true,show:false,fullscreenable:false,webPreferences:{preload:path.join(__dirname,"companion-preload.cjs"),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
  win.setAlwaysOnTop(true,"screen-saver");
  // Native input regions avoid click-through races on Windows: the sprite
  // remains immediately draggable even before a forwarded mousemove arrives.
  nativeShape=process.platform==="win32"&&typeof win.setShape==="function";
  if(nativeShape){win.setShape([{x:8,y:5,width:194,height:31},{x:23,y:35,width:164,height:164},{x:8,y:199,width:194,height:14}]);win.setIgnoreMouseEvents(false);}
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  win.webContents.on("will-navigate",(event,target)=>{if(target!==url)event.preventDefault()});
  win.once("ready-to-show",()=>{applyVisibilityAndPosition();broadcast();void refresh(true)});
  win.on("closed",()=>{win=null;clearInterval(timer);clearInterval(hitTimer);timer=null;stopDrag()});
  win.loadURL(url);
  // Native cursor sampling also works when an elevated app prevents Chromium
  // mousemove forwarding. No full-screen input hook or keyboard interception.
  if(process.platform!=="linux"&&!nativeShape)hitTimer=setInterval(()=>{
    if(!win||win.isDestroyed()||!win.isVisible())return;
    const c=screen.getCursorScreenPoint(),b=win.getBounds(),x=c.x-b.x,y=c.y-b.y;
    const onBody=((x-105)/76)**2+((y-123)/89)**2<=1;
    const onBubble=x>=8&&x<=202&&y>=5&&y<=36;
    const onQuickAction=x>=24&&x<=186&&y>=188&&y<=220;
    const ignore=!(drag||onBody||onBubble||onQuickAction);
    if(ignore!==mouseIgnored){mouseIgnored=ignore;win.setIgnoreMouseEvents(ignore,{forward:true});if(!ignore)win.moveTop();}
  },50);
  hitTimer?.unref?.();
  timer=setInterval(()=>{if(lastSnapshot&&Date.now()-lastSnapshot>12000){state=projector.update({connected:false});broadcast()}void refresh(false)},2000);timer.unref?.();
  return {ok:true};
 }
 function getEnabled(){return saved.visible!==false;}
 function setEnabled(enabled){
  if(enabled){saved.visible=true;persist();start();applyVisibilityAndPosition();}
  else{hide();}
  return getEnabled();
 }
 function setCovered(next){covered=Boolean(next);applyVisibilityAndPosition();return null;}
 function setTVHomeRegion(region){
  if(region===null||region===undefined){
   const wasTV=Boolean(tvRegion);tvRegion=null;
   applyVisibilityAndPosition(wasTV);return null;
  }
  tvRegion={x:Number(region.x)||0,y:Number(region.y)||0,width:Number(region.width)||0,height:Number(region.height)||0};
  applyVisibilityAndPosition();return null;
 }
 function getState(){
  return {...state,enabled:getEnabled(),covered,tvDocked:tvDocked(),roles:ecoContext?.roles||[],engines:ecoContext?.engines||[],defaultEngine:ecoContext?.default_engine||""};
 }
 function buildMenuTemplate(){
  const mw=getMainWindow?.();
  const targetOpener=typeof source.openCompanionTarget==="function"?(t)=>void source.openCompanionTarget(mw,devURL,t):(t)=>void openConversation(mw,devURL,t?.threadId||"");
  const items=[
   {label:"和 "+brand+" 聊聊",click:()=>void openConversation(mw,devURL,state.threadId||"")},
   {label:"打开任务与审批",click:()=>targetOpener({action:"open-task-space",taskId:state.taskId||""})},
   {label:"打开超级中转站",click:()=>targetOpener({action:"superhub"})}
  ];
  if((state.continuityApprovalCount||0)>0){
   items.push({label:`处理跨设备待确认 (${state.continuityApprovalCount})`,click:()=>targetOpener({route:state.continuityRoute||"devices"})});
  }
  const roles=Array.isArray(ecoContext?.roles)?ecoContext.roles:[];
  if(roles.length>0){
   items.push({label:"切换角色",submenu:roles.slice(0,8).map(r=>({label:r.name||r.id,click:()=>targetOpener({agentId:r.id,engine:ecoContext?.default_engine||""})}))});
  }
  const engines=Array.isArray(ecoContext?.engines)?ecoContext.engines:[];
  if(engines.length>0){
   items.push({label:"执行引擎",submenu:engines.map(e=>({label:e.available===false?`${e.label||e.id} (未就绪)`:(e.label||e.id),enabled:e.available!==false,type:"radio",checked:ecoContext?.default_engine===e.id,click:()=>targetOpener({engine:e.id})}))});
  }
  items.push({type:"separator"},{label:"收起玩伴（重开应用恢复）",click:hide});
  return items;
 }
 handle("companion:ready",()=>state);
 handle("companion:chat",()=>{
  const mw=getMainWindow?.();
  if((state.continuityApprovalCount||0)>0&&!state.threadId&&typeof source.openCompanionTarget==="function"){
   return source.openCompanionTarget(mw,devURL,{route:state.continuityRoute||"devices"});
  }
  return openConversation(mw,devURL,state.threadId);
 });
 handle("companion:quick-action",(action)=>{
  const mw=getMainWindow?.();
  if(typeof source.openCompanionTarget==="function"){
   return source.openCompanionTarget(mw,devURL,{action:action||"open-task-space",taskId:state.taskId||"",threadId:state.threadId||"",route:(state.continuityApprovalCount||0)>0&&!state.threadId?(state.continuityRoute||"devices"):""});
  }
  return openConversation(mw,devURL,state.threadId);
 });
 handle("companion:drop-payload",(payload)=>{
  const mw=getMainWindow?.();
  if(typeof source.forwardCompanionDrop==="function"){
   return source.forwardCompanionDrop(mw,devURL,payload||{});
  }
  return false;
 });
 handle("companion:drag-start",point=>{
  stopDrag();const bounds=win.getBounds(),valid=point&&Number.isFinite(point.x)&&Number.isFinite(point.y)&&point.x>=bounds.x&&point.x<=bounds.x+bounds.width&&point.y>=bounds.y&&point.y<=bounds.y+bounds.height;
  drag={cursor:valid?{x:point.x,y:point.y}:screen.getCursorScreenPoint(),bounds,moved:false,started:Date.now()};
  dragTimer=setInterval(()=>{if(!drag||!win||win.isDestroyed()||Date.now()-drag.started>30000)return stopDrag();},1000);dragTimer.unref?.();return {ok:true};
 });
 handle("companion:drag-move",point=>{moveDrag(point);return {ok:true}});
 handle("companion:drag-end",stopDrag);
 handle("companion:menu",()=>{Menu.buildFromTemplate(buildMenuTemplate()).popup({window:win});return {ok:true}});
 const hitListener=(e,hit)=>{if(trusted(e)&&hit&&process.platform!=="linux"&&!nativeShape){mouseIgnored=false;win.setIgnoreMouseEvents(false,{forward:true});}};
 ipcMain.on("companion:hit",hitListener);
 const displayChanged=()=>{if(win&&!win.isDestroyed()){if(tvDocked())applyVisibilityAndPosition();else win.setBounds(clampBounds(win.getBounds(),screen.getDisplayMatching(win.getBounds()).workArea))}};
 screen.on("display-removed",displayChanged);screen.on("display-metrics-changed",displayChanged);
 function shutdown(){stopped=true;clearInterval(timer);clearInterval(hitTimer);timer=null;stopDrag();if(win&&!win.isDestroyed())win.destroy();for(const c of channels)ipcMain.removeHandler(c);ipcMain.removeListener("companion:hit",hitListener);screen.removeListener("display-removed",displayChanged);screen.removeListener("display-metrics-changed",displayChanged);}
 return {start,stop:hide,isRunning:()=>Boolean(win&&!win.isDestroyed()&&win.isVisible()),shutdown,refresh,getState,getEnabled,setEnabled,setCovered,setTVHomeRegion,getWindow:()=>win};
}
module.exports={createDesktopCompanion};
