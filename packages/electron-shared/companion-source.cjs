"use strict";
const {safeThread}=require("./companion-state.cjs");
const VALID_ENGINES=new Set(["auto","echo","codex","opencode","codebuddy","dsh","gemini"]);
function safeAgentId(value){return typeof value==="string"&&/^[a-zA-Z0-9_.-]{1,64}$/.test(value)?value:"";}
function safeEngineId(value){const v=typeof value==="string"?value.trim():"";return VALID_ENGINES.has(v)?v:"";}
function safeWorkspaceRoute(value){return typeof value==="string"&&/^\/workspace\/[a-zA-Z0-9_/?=&%-]{1,160}$/.test(value)?value:"";}
function trustedMainURL(raw,devURL){
 try{const u=new URL(raw);if(u.protocol==="echo-app:")return u.hostname==="app"&&["/","/index.html"].includes(u.pathname);
 const d=new URL(devURL);return ["http:","https:"].includes(u.protocol)&&u.origin===d.origin&&u.pathname===d.pathname;}catch{return false;}
}
// Execute a fixed read in the authenticated app frame. Tokens stay inside that
// frame; the companion renderer receives only bounded status/title coordinates.
async function readTasks(contents,devURL){
 if(!contents||contents.isDestroyed()||!trustedMainURL(contents.getURL(),devURL))return {connected:false};
 return contents.executeJavaScript(`(async()=>{
  if(location.hash.startsWith("#/login")||location.hash.startsWith("#/register"))return {connected:false,signedOut:true};
  const token=sessionStorage.getItem("echo_auth_token");
  const headers=token&&token!=="__account_free__"?{Authorization:"Bearer "+token}:{};
  const response=await fetch("/api/task-runs?limit=100",{headers,credentials:"include",cache:"no-store",signal:AbortSignal.timeout(5000)});
  if(!response.ok)return {connected:false,signedOut:response.status===401||response.status===403};
  const body=await response.json();
  if(!Array.isArray(body.items)&&!Array.isArray(body.tasks))throw Error("Invalid task snapshot");
  let user={};try{user=JSON.parse(sessionStorage.getItem("echo_user")||"{}")}catch{}
  let assistantName="";try{assistantName=(localStorage.getItem("echo.assistant-name")||"").trim().slice(0,48)}catch{}
  return {connected:true,assistantName,scope:String(user?.actor_id||user?.user_id||body.filters?.owner_id||"local"),
   quiet:Boolean(document.fullscreenElement||document.querySelector(".tv-player")),
   streams:typeof window.echoCompanionActivity==="function"?window.echoCompanionActivity():[],
   items:(body.items||body.tasks).map(item=>{const t=item.task_run||item;return {task_run:{task_id:t.task_id,thread_id:t.thread_id,status:t.status,title:String(t.title||"").slice(0,100),updated_at:t.updated_at,completed_at:t.completed_at,created_at:t.created_at,turn_id:t.metadata?.turn_id,agent_name:String(t.agent_name||t.metadata?.agent_name||t.metadata?.agent_id||"").slice(0,48),execution_engine:String(t.execution_engine||t.metadata?.execution_engine||t.metadata?.engine||"").slice(0,32)},lease_health:{state:item.lease_health?.state}}})};
 })()`);
}
async function readEcosystemContext(contents,devURL){
 const wc=contents?.webContents||contents;
 if(!wc||wc.isDestroyed()||!trustedMainURL(wc.getURL(),devURL))return null;
 return wc.executeJavaScript(`(async()=>{
  if(location.hash.startsWith("#/login")||location.hash.startsWith("#/register"))return null;
  const token=sessionStorage.getItem("echo_auth_token");
  const headers=token&&token!=="__account_free__"?{Authorization:"Bearer "+token}:{};
  const req=p=>fetch(p,{headers,credentials:"include",cache:"no-store",signal:AbortSignal.timeout(5000)}).then(r=>r.ok?r.json():null).catch(()=>null);
  const [cont,boot]=await Promise.all([req("/api/continuity/snapshot"),req("/api/sync/bootstrap?include_visuals=false")]);
  if(!cont&&!boot)return null;
  let scope="local";try{const u=JSON.parse(sessionStorage.getItem("echo_user")||"{}");scope=String(u?.actor_id||u?.user_id||"local");}catch{}
  let defaultEngine="";try{defaultEngine=String(localStorage.getItem("echo:execution-engine-last:"+scope)||"");}catch{}
  const approvals=Array.isArray(cont?.pending_approvals)?cont.pending_approvals.slice(0,8).map(a=>({approval_id:String(a.approval_id||"").slice(0,80),title:String(a.title||a.action||"").slice(0,100),device_name:String(a.source_device||a.device_name||"").slice(0,48),action:String(a.action||"").slice(0,48),route:String(a.route||"").slice(0,160),run_id:String(a.run_id||"").slice(0,160)})):[];
  const rolesRaw=Array.isArray(boot?.roles?.roles)?boot.roles.roles:(Array.isArray(boot?.roles)?boot.roles:[]);
  const roles=rolesRaw.slice(0,12).map(r=>({id:String(r.id||r.name||"").slice(0,64),name:String(r.display_name||r.name||r.id||"").slice(0,64),category:String(r.category||"").slice(0,32),default_engine:String(r.default_engine||"").slice(0,32)}));
  const engRaw=Array.isArray(boot?.engines?.engines)?boot.engines.engines:(Array.isArray(boot?.engines)?boot.engines:[]);
  const engines=engRaw.slice(0,12).map(e=>({id:String(e.id||"").slice(0,32),label:String(e.display_name||e.label||e.id||"").slice(0,32),available:e.available!==false}));
  if(!defaultEngine){const avail=engines.find(e=>e.available&&e.id!=="auto");if(avail)defaultEngine=avail.id;}
  return {continuity:{pending_approvals:approvals,running_count:Array.isArray(cont?.active_tasks)?cont.active_tasks.length:0,online_devices:0},roles,engines,default_engine:defaultEngine};
 })()`).catch(()=>null);
}
async function openConversation(win,devURL,threadId){
 if(!win||win.isDestroyed()||!trustedMainURL(win.webContents.getURL(),devURL))return false;
 if(win.isMinimized?.())win.restore();win.show?.();win.focus?.();
 const id=safeThread(threadId);
 return win.webContents.executeJavaScript(`(async()=>{
  const id=${JSON.stringify(id)};
  if(location.hash.startsWith("#/tv")){
   // The companion can become interactive before the TV shell has mounted its
   // listener. Wait for an acknowledged input instead of dropping that first click.
   const input=()=>document.querySelector('textarea[aria-label="给 Agent 的任务"], textarea[aria-label="继续对话"]');
   const current=new URLSearchParams(location.hash.split("?")[1]||"").get("conversation")||"";
   if(input()&&(!id||current===id)){input().focus();return true;}
   const deadline=Date.now()+20000;
   while(location.hash.startsWith("#/tv")&&Date.now()<deadline){
    if(document.querySelector('[data-testid="tv-shell"]'))
     window.dispatchEvent(new CustomEvent("echo:companion-chat",{detail:{threadId:id}}));
    await new Promise(resolve=>setTimeout(resolve,150));
    if(input()){input().focus();return true;}
   }
   return false;
  }else{const target=id?"#/workspace/realtime/"+id:"#/workspace/realtime/echo-assistant?agent=echo";
   if(location.hash!==target)location.hash=target;
   else document.querySelector('[contenteditable="true"],textarea')?.focus();
  }
  return true;
 })()`,true);
}
async function openCompanionTarget(win,devURL,target={}){
 if(!win||win.isDestroyed()||!trustedMainURL(win.webContents.getURL(),devURL))return false;
 if(win.isMinimized?.())win.restore();win.show?.();win.focus?.();
 const threadId=safeThread(target.threadId);
 const taskId=safeThread(target.taskId);
 const agentId=safeAgentId(target.agentId);
 const engine=safeEngineId(target.engine);
 const action=typeof target.action==="string"&&/^[a-z0-9-]{1,32}$/.test(target.action)?target.action:"";
 const route=target.route==="tasks"||target.route==="devices"?"/workspace/devices":safeWorkspaceRoute(target.route);
 if(threadId&&!agentId&&!engine&&!route&&!action&&!taskId)return openConversation(win,devURL,threadId);
 return win.webContents.executeJavaScript(`(()=>{
  const agentId=${JSON.stringify(agentId)},engine=${JSON.stringify(engine)},route=${JSON.stringify(route)},threadId=${JSON.stringify(threadId)},taskId=${JSON.stringify(taskId)},action=${JSON.stringify(action)};
  let scope="local";try{const u=JSON.parse(sessionStorage.getItem("echo_user")||"{}");scope=String(u?.actor_id||u?.user_id||"local");}catch{}
  if(engine){
   try{
    localStorage.setItem("echo:execution-engine-last:"+scope,engine);
    const tid=threadId||(location.hash.match(/^#\\/workspace\\/realtime\\/([^?]+)/)||[])[1]||"new";
    localStorage.setItem("echo:execution-engine:"+scope+":"+tid,engine);
    window.dispatchEvent(new CustomEvent("echo:default-model-route-changed",{detail:{principal:scope}}));
   }catch{}
  }
  if(action==="superhub"){
   window.dispatchEvent(new Event("echo:open-edge-superhub"));
   return true;
  }
  if(action==="open-task-space"&&location.hash.startsWith("#/desktop")){
   window.dispatchEvent(new CustomEvent("echo:companion-quick-action",{detail:{action:"open-task-space",taskId}}));
   return true;
  }
  if(route){
   const hash="#"+route;
   if(location.hash!==hash)location.hash=hash;
   return true;
  }
  if(agentId||!location.hash.startsWith("#/workspace/realtime/")){
   const base="#/workspace/realtime/"+(threadId||"new");
   const hash=agentId?base+"?agent="+encodeURIComponent(agentId):base;
   if(location.hash!==hash)location.hash=hash;
  }
  document.querySelector('[contenteditable="true"],textarea')?.focus();
  return true;
 })()`,true);
}
async function forwardCompanionDrop(win,devURL,payload={}){
 if(!win||win.isDestroyed()||!trustedMainURL(win.webContents.getURL(),devURL))return false;
 const text=typeof payload.text==="string"?payload.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").trim().slice(0,4000):"";
 if(!text)return false;
 if(win.isMinimized?.())win.restore();win.show?.();win.focus?.();
 return win.webContents.executeJavaScript(`(()=>{
  const text=${JSON.stringify(text)};
  const detail={text,claimed:false};
  window.dispatchEvent(new CustomEvent("echo:companion-text-drop",{detail}));
  if(!detail.claimed){
   const hash="#/workspace/realtime/new?prompt="+encodeURIComponent(text.slice(0,1200));
   if(location.hash!==hash)location.hash=hash;
  }
  return true;
 })()`,true);
}
module.exports={readTasks,readEcosystemContext,openConversation,openCompanionTarget,forwardCompanionDrop,trustedMainURL};
