import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {UBER_DELIVERY,destinationSchema,initialShipping,transitionShipping,formatDestination} from "./delivery.js";
import {buildNotice} from "./notifications.js";
const fail=(m,status=400)=>{throw Object.assign(Error(m),{http:status});};
const destination=destinationSchema.parse({cep:"12345-678",street:"Rua de Teste",number:"10",district:"Bairro Teste",city:"Cidade Teste",state:"PE"});
const pickup="Rua de Retirada, 20, Cidade de Teste - PE";
const sample=()=>({id:randomUUID(),uid:"client",email:"demo@example.test",notifyDemo:true,delivery:UBER_DELIVERY,status:"Simulado",shipping:initialShipping(destination)});
const transition=(o,action,role="admin",extra={})=>{const result=transitionShipping(o,{id:o.id,revision:o.shipping.revision,action,...extra},role,pickup,fail);return {...o,...result};};
test("valida endereço e guarda CEP normalizado",()=>{
 assert.equal(destination.cep,"12345678");assert.match(formatDestination(destination),/12345-678/);
 assert.throws(()=>destinationSchema.parse({...destination,cep:"123"}));
 assert.throws(()=>destinationSchema.parse({...destination,number:""}));
});
test("quotação, aceite do cliente, solicitação e entrega respeitam a sequência",()=>{
 let o=sample();
 assert.throws(()=>transition(o,"request"),/aceito/);
 o=transition(o,"quote","admin",{feeCents:1290});
 assert.equal(o.shipping.stage,"awaiting_customer");
 assert.throws(()=>transition(o,"accept","admin"),/restrito/);
 assert.throws(()=>transition(o,"quote","customer",{feeCents:1}),/restrito/);
 o=transition(o,"accept","customer");
 assert.throws(()=>transition(o,"quote","admin",{feeCents:1}),/alterar/);
 assert.throws(()=>transition(o,"request"),/preparação/);
 o=transition({...o,status:"Em preparação"},"request");
 o=transition(o,"deliver");assert.equal(o.shipping.stage,"delivered");assert.equal(o.shipping.feeCents,1290);
 assert.equal(o.shipping.history.length,5);
});
test("cotação substituída não pode ser aceita com a revisão antiga",()=>{
 let o=transition(sample(),"quote","admin",{feeCents:1200});
 const revision=o.shipping.revision;
 o=transition(o,"quote","admin",{feeCents:2500});
 assert.throws(()=>transitionShipping(o,{action:"accept",revision},"customer",pickup,fail),/atualizada/);
 o=transition(o,"decline","customer");assert.equal(o.shipping.stage,"declined");
 assert.equal(transition(o,"quote","admin",{feeCents:2000}).shipping.stage,"awaiting_customer");
 assert.throws(()=>transition({...o,status:"Cancelado"},"quote","admin",{feeCents:2000}),/ativa/);
});
test("e-mail de cotação usa referência única e não contém endereços",()=>{
 const o=transition(sample(),"quote","admin",{feeCents:1290});
 const n=buildNotice("delivery",{...o,deliveryEvent:o.event},"https://example.test");
 assert.match(n.text,/Frete simulado/);assert.match(n.text,/#pedidos/);
 assert.doesNotMatch(n.text,/Rua de Teste|Rua de Retirada/);
 assert.match(n._id,/delivery_quote\/1$/);
 const later=transition(o,"quote","admin",{feeCents:1000});
 assert.notEqual(n._id,buildNotice("delivery",{...later,deliveryEvent:later.event},"https://example.test")._id);
});
test("API restringe cotação a admin, aceite ao titular e impede edição após aceite",async t=>{
 const {createApp}=await import("./server.js");
 const o=sample();let order={...o,total:39.9};
 const users={client:{_id:"client",role:"customer"},other:{_id:"other",role:"customer"},admin:{_id:"admin",role:"admin"}};
 const sessions=Object.fromEntries(Object.keys(users).map(id=>[createHash("sha256").update(id).digest("hex"),{uid:id}]));
 const cols={
  sessions:{findOne:async q=>sessions[q._id]},
  users:{findOne:async q=>users[q._id]},
  meta:{findOne:async()=>({pickup}),updateOne:async()=>({modifiedCount:1})},
  orders:{findOne:async q=>q.id===order.id&&(!q.uid||q.uid===order.uid)?order:null,updateOne:async(q,u)=>{if(q["shipping.revision"]!==order.shipping.revision)return{modifiedCount:0};order={...order,...u.$set};return{modifiedCount:1};}},
  audit:{insertOne:async()=>{}}
 };
 const origin="http://127.0.0.1:3000",server=createApp({col:k=>cols[k],tx:f=>f({})},origin,{notifications:false}).listen(0,"127.0.0.1");
 t.after(()=>server.close());await new Promise(r=>server.once("listening",r));
 const base="http://127.0.0.1:"+server.address().port;
 const post=(path,who,body)=>fetch(base+path,{method:"POST",headers:{origin,"content-type":"application/json",cookie:"dev-session="+who},body:JSON.stringify({id:o.id,revision:order.shipping.revision,...body})});
 assert.equal((await post("/api/admin/delivery","client",{action:"quote",feeCents:1500})).status,403);
 assert.equal((await post("/api/admin/delivery","admin",{action:"quote",feeCents:1500})).status,200);
 assert.equal((await post("/api/orders/delivery","other",{action:"accept"})).status,404);
 assert.equal((await post("/api/orders/delivery","client",{action:"accept"})).status,200);
 assert.equal((await post("/api/admin/delivery","admin",{action:"quote",feeCents:2000})).status,409);
 assert.equal(order.shipping.feeCents,1500);
});
test("novo pedido Uber exige endereço e inicia cotação sem alterar preço dos produtos",async t=>{
 const {createApp}=await import("./server.js");
 const rows=[];let version=1,stock=5;
 const token="customer-test",uid="client",sessionId=createHash("sha256").update(token).digest("hex");
 const cols={
  sessions:{findOne:async q=>q._id===sessionId?{uid}:null},
  users:{findOne:async()=>({_id:uid,role:"customer",name:"Cliente",email:"demo@example.test"}),updateOne:async()=>({modifiedCount:1})},
  orders:{findOne:async q=>rows.find(r=>r.uid===q.uid&&r.requestId===q.requestId)||null,insertOne:async r=>rows.push(r)},
  meta:{updateOne:async q=>q.version===version?(version++,{modifiedCount:1}):{modifiedCount:0}},
  items:{findOneAndUpdate:async(q,u)=>{stock+=u.$inc.stock;return{n:"Caderno",p:10}}}
 };
 const origin="http://127.0.0.1:3000",server=createApp({col:k=>cols[k],tx:async f=>{const v=version;try{return await f({})}catch(e){version=v;throw e;}}},origin,{notifications:false}).listen(0,"127.0.0.1");
 t.after(()=>server.close());await new Promise(r=>server.once("listening",r));
 const url="http://127.0.0.1:"+server.address().port+"/api/orders";
 const body={version:1,requestId:randomUUID(),lines:[{id:1,qty:2}],contact:"",address:"",payment:"Pix",delivery:UBER_DELIVERY};
 const post=b=>fetch(url,{method:"POST",headers:{origin,"content-type":"application/json",cookie:"dev-session="+token},body:JSON.stringify(b)});
 assert.equal((await post(body)).status,400);assert.equal(stock,5);
 const result=await post({...body,destination});assert.equal(result.status,200);assert.equal((await result.json()).id,rows[0].id);
 assert.equal(rows[0].total,20);assert.equal(rows[0].shipping.stage,"awaiting_quote");assert.equal(rows[0].shipping.feeCents,null);assert.equal(stock,3);
 assert.equal((await post({...body,destination})).status,200);assert.equal(stock,3);
});

test("distância consultada é associada à revisão da cotação",()=>{
 const o=transition(sample(),"quote","admin",{feeCents:1234,distanceKm:5.7});
 assert.equal(o.shipping.distanceKm,5.7);
 assert.equal(o.shipping.history.at(-1).distanceKm,5.7);
 assert.throws(()=>transition(sample(),"quote","admin",{feeCents:1234,distanceKm:-1}));
 assert.equal(transition(o,"quote","admin",{feeCents:1000}).shipping.distanceKm,null);
});
test("WhatsApp exige autorização e número válido; mensagem inclui preço e aprovação",async()=>{
 const {phoneForOrder,customerWhatsApp,quoteMessage,directionsUrl}=await import("./public/delivery-tools.js");
 const {normalizeWhatsApp}=await import("./delivery.js");
 const o={...transition(sample(),"quote","admin",{feeCents:1234,distanceKm:5.7}),name:"Cliente Teste",total:30,lines:[{name:"Caneta",qty:2,price:15}],contact:"(81) 99999-9999",whatsappConsent:true};
 assert.equal(phoneForOrder(o),"5581999999999");
 assert.equal(normalizeWhatsApp(o.contact),phoneForOrder(o));
 assert.equal(customerWhatsApp({...o,whatsappConsent:false},"https://example.test"),null);
 assert.equal(customerWhatsApp({...o,contact:"000000"},"https://example.test"),null);
 const url=new URL(customerWhatsApp(o,"https://example.test"));
 const msg=url.searchParams.get("text");
 assert.equal(url.hostname,"wa.me");
 assert.match(msg,/Caneta/);assert.match(msg,/42,34/);assert.match(msg,/12,34/);assert.match(msg,/5,7 km/);assert.match(msg,/aprova/);assert.match(msg,/#pedidos/);
 assert.doesNotMatch(msg,/Rua de Teste|Rua de Retirada/);
 assert.equal(quoteMessage({...o,shipping:{...o.shipping,stage:"accepted"}},"https://example.test"),null);
 const route=new URL(directionsUrl(pickup,destination));assert.equal(route.hostname,"www.google.com");assert.match(route.searchParams.get("destination"),/Rua de Teste/);
 assert.equal(directionsUrl("",destination),null);
});
