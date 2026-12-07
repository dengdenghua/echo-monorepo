const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events');
function harness(platform="win32",opts={}){
 const handlers=new Map(),ipc=new EventEmitter(),screen=new EventEmitter(),files=new Map(),timers=new Set();let cursor={x:1750,y:900},opened=0,focused=0,openedTargets=[],menus=[];
 ipc.handle=(k,f)=>handlers.set(k,f);ipc.removeHandler=k=>handlers.delete(k);
 const area={x:0,y:0,width:1920,height:1040};screen.getPrimaryDisplay=()=>({workArea:area});screen.getDisplayMatching=screen.getDisplayNearestPoint=()=>({workArea:area});screen.getCursorScreenPoint=()=>cursor;
 class Window extends EventEmitter {constructor(o){super();this.options=o;this.bounds={x:o.x,y:o.y,width:o.width,height:o.height};this.visible=false;this.webContents=new EventEmitter();this.webContents.mainFrame={url:''};this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{};}loadURL(u){this.webContents.mainFrame.url=u}isDestroyed(){return !!this.dead}getBounds(){return {...this.bounds}}setBounds(b){this.bounds={...b}}showInactive(){this.visible=true}hide(){this.visible=false}isVisible(){return this.visible}setAlwaysOnTop(){}setIgnoreMouseEvents(){}moveTop(){}destroy(){this.dead=true;this.emit('closed')}}
 const src={readTasks:async()=>({connected:true,scope:'a',items:[]}),openConversation:async()=>{opened++;return true}};
 if(opts.eco){src.readEcosystemContext=async()=>opts.eco;src.openCompanionTarget=async(_w,_d,t)=>{openedTargets.push(t);return true};}
 const context={module:{exports:{}},__dirname,process:{platform,env:{}},setInterval:f=>{timers.add(f);return f},clearInterval:f=>timers.delete(f),require:id=>id==='fs'?{readFileSync:p=>{if(!files.has(p))throw Error('missing');return files.get(p)},mkdirSync:()=>{},writeFileSync:(p,s)=>files.set(p,s)}:id==='./companion-source.cjs'?src:require(id)};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'desktop-companion.cjs'),'utf8'),context);
 const contentBounds=opts.contentBounds||{x:100,y:40,width:1280,height:800};
 const c=context.module.exports.createDesktopCompanion({app:{getPath:()=>'/preview'},BrowserWindow:Window,ipcMain:ipc,screen,Menu:{buildFromTemplate:t=>{menus.push(t);return {popup(){}}}},getMainWindow:()=>({focus(){focused++},getContentBounds:()=>({...contentBounds})})});c.start();const w=c.getWindow();w.visible=true;const event={sender:w.webContents,senderFrame:w.webContents.mainFrame};return {c,w,files,handlers,timers,screen,ipc,setCursor:v=>{cursor=v},call:(k,...args)=>handlers.get(k)(event,...args),focused:()=>focused,opened:()=>opened,openedTargets:()=>openedTargets,menus:()=>menus};
}
test('quick drag before first timer tick still moves and persists without opening chat',()=>{const h=harness(),b=h.w.getBounds(),start={x:b.x+105,y:b.y+120};h.setCursor(start);h.call('companion:drag-start',start);h.setCursor({x:start.x-50,y:start.y-80});assert.equal(h.call('companion:drag-end',{x:start.x-50,y:start.y-80}).moved,true);assert.equal(h.w.getBounds().x,b.x-50);assert.equal(h.w.getBounds().y,b.y-80);assert.equal(JSON.parse([...h.files.values()][0]).y,b.y-80);assert.equal(h.opened(),0);h.c.shutdown()});
test('click jitter stays a click and foreign frames cannot use IPC',()=>{const h=harness(),b=h.w.getBounds(),p={x:b.x+105,y:b.y+120};h.setCursor(p);h.call('companion:drag-start',p);h.setCursor({x:p.x+2,y:p.y+1});assert.equal(h.call('companion:drag-end',{x:p.x+2,y:p.y+1}).moved,false);assert.throws(()=>h.handlers.get('companion:chat')({sender:h.w.webContents,senderFrame:{url:h.w.webContents.mainFrame.url}}),/Untrusted/);h.c.shutdown()});
test('shutdown removes native timers and all IPC/display listeners',()=>{const h=harness();h.call('companion:drag-start');h.c.shutdown();assert.equal(h.timers.size,0);assert.equal(h.handlers.size,0);assert.equal(h.screen.listenerCount('display-removed'),0);assert.equal(h.ipc.listenerCount('companion:hit'),0);assert.equal(h.w.isDestroyed(),true)});

test("Linux pet drag cannot take remote keyboard focus, but explicit chat remains available",async()=>{const h=harness("linux");h.call("companion:drag-start",{x:1750,y:900});h.call("companion:drag-end",{x:1720,y:880});assert.equal(h.opened(),0);assert.equal(h.focused(),1);await h.call("companion:chat");assert.equal(h.opened(),1);h.c.shutdown()});

test("setTVHomeRegion docks inside TV shelf, hides on empty region, and restores saved position on exit",()=>{
 const h=harness("win32",{contentBounds:{x:100,y:50,width:1280,height:800}});
 const initial=h.w.getBounds();
 h.c.setTVHomeRegion({x:800,y:100,width:360,height:300});
 const docked=h.w.getBounds();
 assert.equal(h.w.isVisible(),true);
 assert.equal(docked.x,100+800+Math.round((360-210)/2));
 assert.equal(docked.y,50+100+Math.round((300-220)/2));
 assert.equal(h.c.getState().tvDocked,true);
 h.c.setTVHomeRegion({x:0,y:0,width:0,height:0});
 assert.equal(h.w.isVisible(),false);
 assert.equal(h.c.getState().tvDocked,false);
 h.c.setTVHomeRegion(null);
 assert.equal(h.w.isVisible(),true);
 assert.deepEqual(h.w.getBounds(),initial);
 h.c.setCovered(true);
 assert.equal(h.w.isVisible(),false);
 h.c.setCovered(false);
 assert.equal(h.w.isVisible(),true);
 h.c.setEnabled(false);
 assert.equal(h.c.getEnabled(),false);
 assert.equal(h.w.isVisible(),false);
 h.c.setEnabled(true);
 assert.equal(h.c.getEnabled(),true);
 assert.equal(h.w.isVisible(),true);
 h.c.shutdown();
});

test("dynamic companion menu exposes synced roles, engines, and continuity approvals",async()=>{
 const eco={
  continuity:{pending_approvals:[{approval_id:"a1",title:"批准发布",device_name:"Android",route:"/workspace/devices"}]},
  roles:[{id:"coder",name:"研发工程师"},{id:"reviewer",name:"代码审查员"}],
  engines:[{id:"dsh",label:"DSH",available:true},{id:"gemini",label:"Gemini",available:false}],
  default_engine:"dsh"
 };
 const h=harness("win32",{eco});
 await h.c.refresh(true);
 assert.equal(h.c.getState().continuityApprovalCount,1);
 await h.call("companion:menu");
 const menu=h.menus().at(-1);
 assert.ok(menu.some(item=>item.label==="处理跨设备待确认 (1)"));
 const roleMenu=menu.find(item=>item.label==="切换角色");
 assert.equal(roleMenu.submenu.length,2);
 roleMenu.submenu[0].click();
 const engineMenu=menu.find(item=>item.label==="执行引擎");
 assert.equal(engineMenu.submenu.length,2);
 assert.equal(engineMenu.submenu[0].checked,true);
 assert.equal(engineMenu.submenu[1].enabled,false);
 await h.call("companion:chat");
 assert.deepEqual(JSON.parse(JSON.stringify(h.openedTargets()[0])),{agentId:"coder",engine:"dsh"});
 assert.deepEqual(JSON.parse(JSON.stringify(h.openedTargets()[1])),{route:"/workspace/devices"});
 await h.call("companion:quick-action","open-task-space");
 assert.equal(h.openedTargets().at(-1).action,"open-task-space");
 h.c.shutdown();
});
