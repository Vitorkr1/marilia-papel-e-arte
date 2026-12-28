import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {buildNotice,notificationSender,queueNotice,processNotice} from "./notifications.js";
const now=1_800_000_000_000;
const record={id:randomUUID(),uid:"client",email:"client@example.test",notifyDemo:true,status:"Simulado",address:"private street",payment:"Pix"};
test("mensagens só existem para registros autorizados, rotuladas como demonstração",()=>{
  const order=buildNotice("orders",record,"https://example.test",now);
  assert.equal(order.status,"pending");
  assert.match(order.subject,/DEMONSTRAÇÃO/);
  assert.match(order.text,/Não houve cobrança/);
  assert.doesNotMatch(order.text,/private street/);
  assert.equal(buildNotice("orders",{...record,notifyDemo:false},"https://example.test",now),null);
  assert.equal(buildNotice("orders",{...record,status:"Pago"},"https://example.test",now),null);
  assert.notEqual(buildNotice("orders",{...record,status:"Cancelado"},"https://example.test",now)._id,order._id);
  assert.match(buildNotice("enrollments",{...record,status:"Confirmada"},"https://example.test",now).text,/#inscricoes/);
});
test("Resend fica bloqueado sem flag e usa uma referência idempotente para cada mensagem",async()=>{
  const env={RESEND_API_KEY:"test",RECOVERY_FROM:"Loja <mail@example.test>"};
  assert.equal(notificationSender(env),null);
  let request;
  const send=notificationSender({...env,DEMO_EMAIL_NOTIFICATIONS:"true"},async(...args)=>{request=args;return {ok:true};});
  const event=buildNotice("orders",record,"https://example.test",now);
  assert.equal(await send(event),true);
  assert.equal(request[1].headers["Idempotency-Key"],event._id);
  assert.deepEqual(JSON.parse(request[1].body).to,[record.email]);
  const rejected=notificationSender({...env,DEMO_EMAIL_NOTIFICATIONS:"true"},async()=>({ok:false,status:400}));
  await assert.rejects(rejected(event),{retryable:false});
});
test("fila: mesma referência deduplicada e limite diário não gera destinatário",async()=>{
  const rows=new Map();
  let count=0;
  const col=()=>({countDocuments:async()=>count,updateOne:async(q,u)=>{if(!rows.has(q._id))rows.set(q._id,u.$setOnInsert);}});
  await queueNotice(col,"orders",record,"https://example.test",{},()=>now);
  await queueNotice(col,"orders",record,"https://example.test",{},()=>now);
  assert.equal(rows.size,1);
  count=51;
  assert.equal(await queueNotice(col,"orders",{...record,status:"Cancelado"},"https://example.test",{},()=>now),false);
  const skipped=[...rows.values()].find(x=>x.status==="skipped");
  assert.equal(skipped.to,undefined);
});
test("worker aceita, remove conteúdo pessoal e usa lease; falha transitória volta à fila",async()=>{
  let job=buildNotice("orders",record,"https://example.test",now), filter;
  const col=()=>({
    updateMany:async()=>{},
    findOneAndUpdate:async(q,u)=>{if(job.status!=="pending")return null; Object.assign(job,u.$set);job.attempts++;return {...job};},
    updateOne:async(q,u)=>{filter=q;Object.assign(job,u.$set);for(const k of Object.keys(u.$unset||{}))delete job[k];}
  });
  await processNotice({col,send:async()=>{throw Error("network");},now:()=>now});
  assert.equal(job.status,"pending");assert.equal(job.attempts,1);
  assert.ok(job.nextAt>new Date(now));assert.equal(job.to,record.email);
  assert.ok(filter.lease);
  await processNotice({col,send:async()=>true,now:()=>now+180000});
  assert.equal(job.status,"accepted");assert.equal(job.to,undefined);assert.equal(job.text,undefined);
});
test("API de oficinas: inscrição única, confirmação, cancelamento e avisos de teste",async t=>{
  const {createApp}=await import("./server.js");
  const users={client:{_id:"client",role:"customer",name:"Cliente",email:"client@example.test",googleSub:"verified"},admin:{_id:"admin",role:"admin",name:"Admin",email:"admin@example.test"}};
  const sessions=Object.fromEntries(Object.keys(users).map(id=>[createHash("sha256").update(id).digest("hex"),{uid:id}]));
  const enrollments=[],jobs=new Map(),audits=[];let version=1,used=0;
  const cols={
    sessions:{findOne:async q=>sessions[q._id]},
    users:{findOne:async q=>users[q._id]},
    meta:{updateOne:async q=>q.version===version?(version++,{modifiedCount:1}):{modifiedCount:0}},
    enrollments:{
      findOne:async q=>enrollments.find(row=>Object.entries(q).every(([k,v])=>row[k]===v)),
      insertOne:async row=>enrollments.push(row),
      updateOne:async(q,u)=>{Object.assign(enrollments.find(r=>r.id===q.id),u.$set);return {modifiedCount:1};}
    },
    courses:{findOneAndUpdate:async q=>q.id===1&&used<1?(used++,{n:"Oficina",date:"Data teste",p:50}):null,
      updateOne:async()=>used>0?(used--,{modifiedCount:1}):{modifiedCount:0}},
    audit:{insertOne:async x=>audits.push(x)},
    mailOutbox:{countDocuments:async()=>0,updateOne:async(q,u)=>{if(!jobs.has(q._id))jobs.set(q._id,u.$setOnInsert);}}
  };
  const origin="http://127.0.0.1:3000";
  // Exercise routing with an in-memory DB test double; simulate rollback of catalog version on errors.
  const server=createApp({col:k=>cols[k],tx:async f=>{const v=version;try{return await f({})}catch(e){version=v;throw e;}}},origin,{notifications:true}).listen(0,"127.0.0.1");
  t.after(()=>server.close());await new Promise(r=>server.once("listening",r));
  const base="http://127.0.0.1:"+server.address().port;
  const post=(path,body,who="client")=>fetch(base+path,{method:"POST",headers:{origin,"content-type":"application/json",cookie:"dev-session="+who},body:JSON.stringify(body)});
  const body={version:1,requestId:randomUUID(),courseId:1,payment:"Pix",notifyDemo:true};
  assert.equal((await post("/api/enrollments",body)).status,200);
  assert.equal((await post("/api/enrollments",body)).status,200);
  assert.equal((await post("/api/enrollments",{...body,version:2,requestId:randomUUID()})).status,409);
  assert.equal(used,1);assert.equal(enrollments.length,1);assert.equal(jobs.size,1);
  const ref=enrollments[0].id;
  const status=(s,v,who)=>post("/api/admin",{version:v,ref,kind:"enrollments",action:"status",status:s},who);
  assert.equal((await status("Confirmada",2,"client")).status,403);
  assert.equal((await status("Confirmada",2,"admin")).status,200);
  assert.equal((await status("Cancelada",3,"admin")).status,200);
  assert.equal((await status("Cancelada",4,"admin")).status,400);
  assert.equal(used,0);assert.equal(enrollments[0].live,false);
  assert.deepEqual(enrollments[0].statusHistory.map(x=>x.status),["Simulada","Confirmada","Cancelada"]);
  assert.equal(jobs.size,3);
  assert.equal((await post("/api/enrollments",{...body,version:4,requestId:randomUUID()})).status,200);
  assert.equal(used,1);assert.equal(enrollments.length,2);
  assert.equal((await fetch(base+"/api/admin/notifications",{headers:{cookie:"dev-session=client"}})).status,403);
});
