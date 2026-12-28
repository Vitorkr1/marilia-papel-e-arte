import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import { fingerprint, previousRequest } from "./request-id.js";
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
test("referência de pedido: repetição retorna o registro original e verifica proprietário",async()=>{
  const requestId=randomUUID(), payload={lines:[{id:1,qty:2}],payment:"Pix"};
  const record={uid:"client",requestId,id:"order",requestFingerprint:fingerprint(payload)};
  const col=kind=>({findOne:async filter=>kind==="orders" && filter.uid===record.uid && filter.requestId===record.requestId?record:null});
  assert.deepEqual(await previousRequest(col,"orders","client",requestId,{payment:"Pix",lines:[{qty:2,id:1}]},{},fail),{ok:true,reused:true,id:"order"});
  assert.equal(await previousRequest(col,"orders","other",requestId,payload,{},fail),null);
  await assert.rejects(previousRequest(col,"orders","client",requestId,{...payload,payment:"Cartão"}, {},fail),{status:409});
  await assert.rejects(previousRequest(col,"orders","client",null,payload,{},fail),{status:400});
});
test("API de pedidos: repetição não reduz estoque nem incrementa versão novamente",async t=>{
  const {createApp}=await import("./server.js");
  const {createHash}=await import("node:crypto");
  const token="test-session";
  const uid="client", user={_id:uid,name:"Cliente",email:"client@example.test",role:"customer"};
  const rows=[];let version=1,stock=10;
  const sessionId=createHash("sha256").update(token).digest("hex");
  const cols={
    sessions:{findOne:async q=>q._id===sessionId?{uid}:null},
    users:{findOne:async()=>user,updateOne:async()=>({modifiedCount:1})},
    orders:{findOne:async q=>rows.find(r=>r.uid===q.uid&&r.requestId===q.requestId)||null,insertOne:async r=>rows.push(r)},
    meta:{updateOne:async q=>{if(q.version!==version)return{modifiedCount:0};version++;return{modifiedCount:1};}},
    items:{findOneAndUpdate:async(q,u)=>{if(q.id!==1||stock<q.stock.$gte)return null;stock+=u.$inc.stock;return{n:"Caderno",p:10}}}
  };
  const origin="http://127.0.0.1:3000";
  const server=createApp({col:k=>cols[k],tx:fn=>fn({})},origin).listen(0,"127.0.0.1");
  t.after(()=>server.close());await new Promise(r=>server.once("listening",r));
  const url="http://127.0.0.1:"+server.address().port+"/api/orders";
  const body={version:1,requestId:randomUUID(),lines:[{id:1,qty:2}],contact:"",address:"",payment:"Pix",delivery:"Retirar na loja"};
  const post=b=>fetch(url,{method:"POST",headers:{origin,"content-type":"application/json",cookie:"dev-session="+token},body:JSON.stringify(b)});
  assert.equal((await post(body)).status,200);
  const repeated=await post(body);assert.equal(repeated.status,200);
  assert.deepEqual(await repeated.json(),{ok:true,reused:true,id:rows[0].id});
  assert.equal((await post({...body,lines:[{id:1,qty:3}]})).status,409);
  assert.equal(rows.length,1);assert.equal(stock,8);assert.equal(version,2);
});
