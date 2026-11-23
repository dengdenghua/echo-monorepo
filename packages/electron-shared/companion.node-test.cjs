"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createProjector,clampBounds,safeThread}=require("./companion-state.cjs");
const {trustedMainURL,openConversation,openCompanionTarget,readTasks,readEcosystemContext}=require("./companion-source.cjs");
const task=(id,status,time=1000,lease="ok")=>({task_run:{task_id:id,thread_id:"thread_"+id,status,title:"中文任务 "+id,updated_at:new Date(time).toISOString()},lease_health:{state:lease}});
const snap=items=>({connected:true,scope:"user-a",items});

test("live server turns fill the external-engine ledger gap and deduplicate",()=>{const p=createProjector(0);const stream={task_id:"transport-a",thread_id:"thread-a",title:"真实模型",status:"running",updated_at:new Date(2000).toISOString()};assert.equal(p.update({...snap([]),streams:[stream]},2000).status,"running");const durable=task("durable-a","completed",3000);durable.task_run.turn_id="transport-a";const s=p.update({...snap([durable]),streams:[stream]},3100);assert.equal(s.status,"completed");assert.equal(s.activeCount,0)});
test("root app URL is accepted while sibling documents are rejected",()=>{assert.ok(trustedMainURL("echo-app://app/#/workspace/realtime/new"));assert.ok(!trustedMainURL("echo-app://app/other.html"))});
test("startup never announces historical success",()=>{const p=createProjector(2000);assert.equal(p.update(snap([task("a","completed")]),2000).status,"idle")});
test("real running -> completed, notice expires without repeating",()=>{const p=createProjector(0);assert.equal(p.update(snap([task("a","running")]),2000).mood,"working");assert.equal(p.update(snap([task("a","completed",3000)]),3100).status,"completed");assert.equal(p.update(snap([task("a","completed",3000)]),13000).status,"idle")});
test("failed, cancelled and disconnected never turn into success",()=>{for(const s of ["failed","cancelled","disconnected"]){const p=createProjector(0);p.update(snap([task("a","running")]),1000);assert.equal(p.update(snap([task("a",s,2000)]),2100).status,s)}});
test("approval takes priority over other running work",()=>{const p=createProjector(0);const s=p.update(snap([task("a","running",2000),task("b","waiting_approval",1000)]),3000);assert.equal(s.status,"waiting_approval");assert.equal(s.activeCount,2);assert.equal(s.threadId,"thread_b")});
test("expired execution lease cannot look like live work",()=>{const p=createProjector(0);p.update(snap([task("a","running")]),1000);assert.equal(p.update(snap([task("a","running",2000,"expired")]),2200).status,"disconnected")});
test("backend interruption clears content, recovery reads authoritative record",()=>{const p=createProjector(0);p.update(snap([task("a","running")]),1000);assert.equal(p.update({connected:false},2000).status,"offline");assert.equal(p.update(snap([task("a","running")]),3000).mood,"working")});
test("logout and account switch do not leak title or prior outcomes",()=>{const p=createProjector(0);p.update(snap([task("a","running")]),1000);assert.equal(p.update({connected:false,signedOut:true},2000).title,"");assert.equal(p.update({...snap([task("a","completed",3000)]),scope:"other"},4000).status,"idle")});
test("multi-monitor negative coordinates and small work areas clamp safely",()=>{assert.deepEqual(clampBounds({x:-3000,y:-50,width:210,height:220},{x:-1920,y:0,width:1920,height:1040}),{x:-1920,y:0,width:210,height:220});assert.equal(clampBounds({x:999,y:999,width:210,height:220},{x:0,y:0,width:100,height:100}).x,0)});
test("thread IDs cannot inject URL paths or code",()=>{for(const bad of ["../../settings","a?next=x","a';alert(1)",""])assert.equal(safeThread(bad),"");assert.equal(safeThread("abc_DEF-12"),"abc_DEF-12")});
test("only pinned app origins can read tasks or navigate",async()=>{assert.ok(trustedMainURL("echo-app://app/index.html#/tv","http://localhost:3310/"));assert.ok(!trustedMainURL("https://evil.invalid/","http://localhost:3310/"));assert.ok(!trustedMainURL("echo-app://app/other.html","http://localhost:3310/"));let called=false;const wc={isDestroyed:()=>false,getURL:()=>"https://evil.invalid",executeJavaScript:()=>{called=true}};assert.deepEqual(await readTasks(wc,"http://localhost:3310/"),{connected:false});assert.equal(await openConversation({isDestroyed:()=>false,webContents:wc},"http://localhost:3310/","abc"),false);assert.equal(called,false)});
test("polling script returns no token and authenticates fixed task endpoint",async()=>{let script;const wc={isDestroyed:()=>false,getURL:()=>"echo-app://app/index.html",executeJavaScript:async s=>{script=s;return {connected:true,items:[]}}};await readTasks(wc,"http://localhost:3310/");assert.ok(script.includes('/api/task-runs?limit=100'));assert.ok(script.includes('AbortSignal.timeout(5000)'));assert.ok(!script.includes('return {token'))});

test("role and execution engine metadata project into companion meta badge",()=>{
 const p=createProjector(0);
 const item={task_run:{task_id:"t-role",thread_id:"th-role",status:"running",title:"代码重构",agent_name:"研发工程师",execution_engine:"dsh",updated_at:new Date(2000).toISOString()},lease_health:{state:"ok"}};
 const s=p.update(snap([item]),2000,{default_engine:"codex"});
 assert.equal(s.agentName,"研发工程师");
 assert.equal(s.executionEngine,"dsh");
 assert.equal(s.meta,"研发工程师 · DSH");
 const idle=p.update(snap([]),3000,{default_engine:"gemini",active_role_name:"产品架构师"});
 assert.equal(idle.meta,"产品架构师 · Gemini");
});

test("continuity pending approvals surface when idle without interrupting live runs",()=>{
 const p=createProjector(0);
 const eco={continuity:{pending_approvals:[{approval_id:"apr-1",title:"手机端发起的部署确认",device_name:"Pixel 9",route:"/workspace/devices"},{approval_id:"apr-2",title:"次要确认"}]},default_engine:"dsh"};
 const idle=p.update(snap([]),2000,eco);
 assert.equal(idle.status,"waiting_approval");
 assert.equal(idle.mood,"waiting");
 assert.equal(idle.label,"跨设备待确认");
 assert.equal(idle.title,"手机端发起的部署确认");
 assert.equal(idle.continuityApprovalCount,2);
 assert.equal(idle.activeCount,2);
 const running=p.update(snap([task("r1","running",2500)]),2600,eco);
 assert.equal(running.status,"running");
 assert.equal(running.continuityApprovalCount,2);
});

test("ecosystem reader checks continuity and bootstrap securely without token leaks",async()=>{
 let script;
 const evil={isDestroyed:()=>false,getURL:()=>"https://evil.invalid",executeJavaScript:()=>{throw Error("should not run")}};
 assert.equal(await readEcosystemContext(evil,"http://localhost:3310/"),null);
 const wc={isDestroyed:()=>false,getURL:()=>"echo-app://app/index.html",executeJavaScript:async s=>{script=s;return {continuity:{pending_approvals:[]},roles:[],engines:[],default_engine:"dsh"}}};
 const res=await readEcosystemContext(wc,"http://localhost:3310/");
 assert.equal(res.default_engine,"dsh");
 assert.ok(script.includes('/api/continuity/snapshot'));
 assert.ok(script.includes('/api/sync/bootstrap?include_visuals=false'));
 assert.ok(script.includes('AbortSignal.timeout(5000)'));
 assert.ok(!script.includes('return {token'));
 assert.equal(typeof openCompanionTarget,"function");
});

