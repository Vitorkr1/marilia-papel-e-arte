import test from "node:test";
import assert from "node:assert/strict";
import {createRealDemoOrder,hasOrderAccess} from "./nuvemshop-real-demo-order.mjs";
const config={clientId:"59662",domain:"demo.lojavirtualnuvem.com.br",userAgent:"test"};
const record={kind:"demo",clientId:config.clientId,domain:config.domain,storeId:"8646235",scope:"read_products,write_orders,read_orders"};
const body={reference:"11111111-1111-4111-8111-111111111111",productId:"388948716",variantId:"1662207487",quantity:1,confirmed:true};
const product={id:Number(body.productId),name:{pt:"Caderno"},published:true,variants:[{id:Number(body.variantId),sku:"SKU",price:"122.00",promotional_price:"113.00",stock:50,stock_management:true}]};
function mock(){
  const docs=new Map(),calls=[];
  const col=name=>{assert.equal(name,"nuvemshopRealDemoOrders");return {
    findOne:async({_id})=>docs.get(_id),
    insertOne:async doc=>{
      if(docs.has(doc._id)||[...docs.values()].some(x=>x.activeSlot))throw Object.assign(Error(),{code:11000});
      docs.set(doc._id,{...doc});
    },
    updateOne:async({_id},update)=>{Object.assign(docs.get(_id),update.$set);if(update.$unset)delete docs.get(_id).activeSlot;}
  }};
  const fetchImpl=async(url,opts)=>{
    calls.push({url,opts});
    if(opts.method==="GET")return new Response(JSON.stringify(product));
    return new Response(JSON.stringify({id:123,store_id:8646235,number:101}),{status:201});
  };
  return {docs,calls,args:{col,config,record,body,openToken:()=>"secret",fetchImpl}};
}
test("cria pedido pela API real demo, pede reserva e nunca confirma pagamento",async()=>{
  const {args,calls,docs}=mock();
  const r=await createRealDemoOrder(args);assert.equal(r.state,"created");assert.equal(r.externalOrderId,"123");
  assert.equal(calls.length,2);assert.match(calls[1].url,/8646235\/orders$/);
  const payload=JSON.parse(calls[1].opts.body);
  assert.equal(payload.payment_status,"pending");assert.equal(payload.inventory_behaviour,"claim");
  assert.equal(payload.total,113);assert.equal(payload.send_confirmation_email,false);
  assert.equal(calls[1].opts.redirect,"error");assert.equal([...docs.values()][0].activeSlot,undefined);
  const repeated=await createRealDemoOrder(args);assert.equal(repeated.reused,true);assert.equal(calls.length,2);
});
test("falha ambígua bloqueia nova tentativa e não repete POST",async()=>{
  const {args,calls,docs}=mock();const original=args.fetchImpl;
  args.fetchImpl=async(...x)=>{if(x[1].method==="POST"){calls.push({url:x[0],opts:x[1]});throw Error("timeout");}return original(...x);};
  assert.equal((await createRealDemoOrder(args)).state,"review");
  assert.equal((await createRealDemoOrder(args)).state,"review");
  assert.equal(calls.filter(c=>c.opts.method==="POST").length,1);
  await assert.rejects(createRealDemoOrder({...args,body:{...body,reference:"22222222-2222-4222-8222-222222222222"}}),/outra tentativa/);
  assert.equal([...docs.values()][0].activeSlot,true);
});
test("bloqueia escrita sem scope, sem confirmação ou fora da demo",async()=>{
  const {args,calls}=mock();
  assert.equal(hasOrderAccess({scope:"read_products"}),false);
  await assert.rejects(createRealDemoOrder({...args,record:{...record,scope:"read_products"}}),/permissão/);
  await assert.rejects(createRealDemoOrder({...args,record:{...record,domain:"outra.lojavirtualnuvem.com.br"}}),/incompatível/);
  await assert.rejects(createRealDemoOrder({...args,body:{...body,confirmed:false}}),/Confirme/);
  assert.equal(calls.length,0);
});
