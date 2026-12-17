import test from "node:test";
import assert from "node:assert/strict";
import {normalizeSimulation,buildOrderPreview,simulateDemoOrder} from "./nuvemshop-demo-orders.mjs";
const config={clientId:"59662",domain:"demo.lojavirtualnuvem.com.br"};
const record={kind:"demo",clientId:config.clientId,domain:config.domain,storeId:"8646235"};
const requestId="11111111-1111-4111-8111-111111111111";
const item={productId:"388948716",variantId:"1662207487",quantity:2};
const body={requestId,items:[item]};
const p={productId:item.productId,published:true,name:"Caderno",variants:[{id:item.variantId,sku:"teste-0001",stock:50,stockManagement:true,priceCents:12200,promotionalPriceCents:11300}]};

test("recalcula valor pelo catálogo, não marca pago e não envia notificações",()=>{
  const r=buildOrderPreview(normalizeSimulation(body).items,[p],requestId);
  assert.equal(r.totalCents,22600);
  assert.deepEqual(r.payload.products,[{variant_id:1662207487,quantity:2,price:113}]);
  assert.equal(r.payload.payment_status,"pending");
  assert.equal(r.payload.inventory_behaviour,"claim");
  assert.equal(r.payload.send_confirmation_email,false);
  assert.equal(r.payload.send_fulfillment_email,false);
  assert.equal(p.variants[0].stock,50);
});

test("soma linhas repetidas e valida estoque agregado",()=>{
  const combined=normalizeSimulation({requestId,items:[{...item,quantity:30},{...item,quantity:21}]});
  assert.equal(combined.items[0].quantity,51);
  assert.throws(()=>buildOrderPreview(combined.items,[p],requestId),/Estoque insuficiente/);
});
test("rejeita preço enviado pelo navegador, quantidade, variantes e produto oculto",()=>{
  assert.throws(()=>normalizeSimulation({requestId,items:[{...item,price:1}]}));
  assert.throws(()=>normalizeSimulation({requestId,items:[{...item,quantity:-1}]}));
  assert.throws(()=>buildOrderPreview([{...item,variantId:"999"}],[p],requestId));
  assert.throws(()=>buildOrderPreview([item],[{...p,published:false}],requestId));
});
test("salva simulação separada e reusa referência sem duplicar",async()=>{
  const saved=new Map();let reads=0,writes=0;
  const col=name=>{
    if(name==="nuvemshopDemoOrders")return {findOne:async({_id})=>saved.get(_id),insertOne:async doc=>{
      writes++;if(saved.has(doc._id))throw Object.assign(Error(),{code:11000});saved.set(doc._id,doc);
    }};
    if(name==="nuvemshopDemoSyncJobs")return {findOne:async()=>({state:"done",runId:"run",lastCompletedAt:new Date()})};
    assert.equal(name,"nuvemshopDemoFullCatalog");return {find:filter=>{
      reads++;assert.equal(filter.lastSeenRun,"run");assert.equal(filter.storeId,record.storeId);return {toArray:async()=>[p]};
    }};
  };
  const args={col,config,record,body};
  const first=await simulateDemoOrder(args);
  const second=await simulateDemoOrder(args);
  assert.equal(first.sent,false);assert.equal(first.externalOrderId,null);
  assert.equal(second.reused,true);assert.equal(writes,1);assert.equal(reads,1);
  await assert.rejects(simulateDemoOrder({...args,body:{requestId,items:[{...item,quantity:3}]}}),/Referência já usada/);
  await assert.rejects(simulateDemoOrder({...args,record:{...record,kind:"production"}}),/incompatível/);
});
test("não salva ordem durante sincronização parcial",async()=>{
  const col=name=>name==="nuvemshopDemoOrders"?{findOne:async()=>null}:{
    findOne:async()=>({state:"running",runId:"new"})
  };
  await assert.rejects(simulateDemoOrder({col,record,config,body}),/sincronização completa/);
});
