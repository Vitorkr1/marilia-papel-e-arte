// Local-only order simulations. This module deliberately has no API client or fetch.
import { createHash } from "node:crypto";
const fail=(message,status=400)=>Object.assign(new Error(message),{http:status});
const numericId=v=>typeof v==="string"&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const money=cents=>cents/100;

export function normalizeSimulation(body) {
  if(!body||!uuid(body.requestId)||!Array.isArray(body.items)||body.items.length<1||body.items.length>30)
    throw fail("Informe itens válidos e uma referência de teste.");
  if(Object.keys(body).some(k=>!["requestId","items"].includes(k)))throw fail("Campos não permitidos.");
  const combined=new Map();
  for(const item of body.items) {
    if(!item||Object.keys(item).some(k=>!["productId","variantId","quantity"].includes(k))||
       !numericId(item.productId)||!numericId(item.variantId)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>1000)
      throw fail("Produto, variante ou quantidade inválida.");
    const old=combined.get(item.variantId);
    if(old&&old.productId!==item.productId)throw fail("Variante pertence a outro produto.");
    const quantity=(old?.quantity??0)+item.quantity;
    if(quantity>1000)throw fail("Quantidade máxima de teste excedida.");
    combined.set(item.variantId,{productId:item.productId,variantId:item.variantId,quantity});
  }
  return {requestId:body.requestId.toLowerCase(),items:[...combined.values()].sort((a,b)=>a.variantId.localeCompare(b.variantId))};
}

export function buildOrderPreview(items,products,reference) {
  let totalCents=0;
  const lines=items.map(item=>{
    const p=products.find(p=>p.productId===item.productId);
    const v=p?.variants?.find(v=>v.id===item.variantId);
    if(!v||p.published!==true)throw fail("Produto indisponível no catálogo demo.",409);
    if(v.stockManagement&&(!Number.isSafeInteger(v.stock)||v.stock<item.quantity))throw fail("Estoque insuficiente no catálogo demo.",409);
    const price=v.priceCents,promo=v.promotionalPriceCents;
    if(!Number.isSafeInteger(price)||price<0)throw fail("Preço inválido no catálogo.",409);
    const unit=Number.isSafeInteger(promo)&&promo>0&&promo<price?promo:price;
    const lineTotal=unit*item.quantity;
    totalCents+=lineTotal;
    if(!Number.isSafeInteger(totalCents)||totalCents>1000000000)throw fail("Valor máximo de teste excedido.");
    return {productId:item.productId,variantId:item.variantId,name:p.name,sku:v.sku,
      quantity:item.quantity,unitPriceCents:unit,lineTotalCents:lineTotal,stockAtSimulation:v.stock};
  });
  if(totalCents<=0)throw fail("O valor do pedido de teste deve ser positivo.",409);
  const billing={first_name:"Cliente",last_name:"Simulado",address:"Endereço fictício",number:"1",city:"Recife",province:"Pernambuco",zipcode:"00000000",country:"BR"};
  // Preview of the 2025-03 format only; fake address and no payment/stock actions.
  const payload={currency:"BRL",language:"pt",gateway:"not-provided",payment_status:"pending",status:"open",
    products:lines.map(x=>({variant_id:Number(x.variantId),quantity:x.quantity,price:money(x.unitPriceCents)})),
    total:money(totalCents),inventory_behaviour:"claim",
    customer:{name:"Cliente Simulado",email:"teste@example.invalid"},
    billing_address:billing,shipping_address:{...billing,number:1},
    shipping_pickup_type:"pickup",shipping:"not-provided",shipping_option:"Retirada (teste)",shipping_cost_customer:0,
    note:"SIMULAÇÃO LOCAL - "+reference,send_confirmation_email:false,send_fulfillment_email:false};
  return {items:lines,totalCents,payload};
}

export async function simulateDemoOrder({col,config,record,body,now=new Date()}) {
  if(record?.kind!=="demo"||record.clientId!==config.clientId||record.domain!==config.domain||!numericId(record.storeId))
    throw fail("Loja demo incompatível.",403);
  const input=normalizeSimulation(body);
  const scope={clientId:config.clientId,storeId:record.storeId};
  const prefix=["demo",scope.clientId,scope.storeId].join(":");
  const _id=prefix+":"+input.requestId;
  const fingerprint=createHash("sha256").update(JSON.stringify(input.items)).digest("hex");
  const orders=col("nuvemshopDemoOrders");
  const response=(doc,reused)=>({mode:"simulation",reference:input.requestId,reused,createdAt:doc.createdAt,
    catalogCompletedAt:doc.catalogCompletedAt,items:doc.items,totalCents:doc.totalCents,payload:doc.payload,
    externalOrderId:null,sent:false});
  const replay=doc=>{
    if(doc.fingerprint!==fingerprint)throw fail("Referência já usada com outros itens.",409);
    return response(doc,true);
  };
  const existing=await orders.findOne({_id});
  if(existing)return replay(existing);
  const jobs=col("nuvemshopDemoSyncJobs");
  const job=await jobs.findOne({_id:prefix});
  if(job?.state!=="done"||!job.runId)throw fail("Aguarde uma sincronização completa.",409);
  const ids=[...new Set(input.items.map(x=>x.productId))];
  const products=await col("nuvemshopDemoFullCatalog").find({source:"nuvemshop-demo",...scope,lastSeenRun:job.runId,
    _id:{$in:ids.map(id=>prefix+":"+id)}},{projection:{productId:1,name:1,published:1,variants:1}}).toArray();
  const preview=buildOrderPreview(input.items,products,input.requestId);
  const latest=await jobs.findOne({_id:prefix},{projection:{state:1,runId:1}});
  if(latest?.state!=="done"||latest.runId!==job.runId)throw fail("Catálogo em atualização. Tente novamente.",409);
  const doc={_id,...scope,source:"nuvemshop-demo",mode:"simulation",fingerprint,createdAt:now,
    catalogCompletedAt:job.lastCompletedAt??job.updatedAt,...preview};
  try{await orders.insertOne(doc,{writeConcern:{w:"majority"}});}
  catch(e){
    if(e?.code!==11000)throw e;
    const winner=await orders.findOne({_id});
    if(!winner)throw e;
    return replay(winner);
  }
  return response(doc,false);
}

export function registerDemoOrders(app,{col,admin,needConfig,limit,config}) {
  app.post("/api/integrations/nuvemshop/simulate-order",admin,needConfig,limit(30),async(req,res)=>{
    const record=await col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain});
    if(!record)return res.status(409).json({error:"Conecte a loja demo primeiro."});
    try{
      const result=await simulateDemoOrder({col,config,record,body:req.body});
      return res.status(result.reused?200:201).json(result);
    }catch(e){
      if([400,403,409].includes(e?.http))return res.status(e.http).json({error:e.message});
      return res.status(503).json({error:"Não foi possível salvar a simulação."});
    }
  });
}
