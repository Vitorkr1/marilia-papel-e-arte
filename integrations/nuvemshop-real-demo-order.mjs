// Real Admin API calls, restricted to the explicitly configured demo store.
// Never called by the public checkout. No real payment is performed.
import { normalizeProduct } from "./nuvemshop-full-sync.mjs";
import { buildOrderPreview } from "./nuvemshop-demo-orders.mjs";
const BASE="https://api.nuvemshop.com.br/2025-03";
const fail=(message,http=400)=>Object.assign(Error(message),{http});
const idOk=v=>typeof v==="string"&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const uuid=v=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export const hasOrderAccess=record=>{
  const scopes=typeof record?.scope==="string"?record.scope.split(/[ ,]+/):[];
  return scopes.includes("write_orders")&&scopes.includes("read_products");
};
const validDemo=(config,record)=>record?.kind==="demo"&&idOk(record.storeId)&&record.clientId===config.clientId&&record.domain===config.domain;
const publicAttempt=doc=>({reference:doc.reference,state:doc.state,createdAt:doc.createdAt,
  externalOrderId:doc.externalOrderId??null,number:doc.number??null,statusCode:doc.statusCode??null,
  totalCents:doc.totalCents??null,quantity:doc.quantity,productId:doc.productId,variantId:doc.variantId});
function validate(body){
  if(!body||Object.keys(body).some(k=>!["reference","productId","variantId","quantity","confirmed"].includes(k))||
     !uuid(body.reference)||!idOk(body.productId)||!idOk(body.variantId)||!Number.isInteger(body.quantity)||
     body.quantity<1||body.quantity>5||body.confirmed!==true)
    throw fail("Confirme a criação real do pedido na loja de testes e informe até 5 unidades.");
  return {reference:body.reference.toLowerCase(),productId:body.productId,variantId:body.variantId,quantity:body.quantity};
}
export async function createRealDemoOrder({col,config,record,body,openToken,fetchImpl=fetch}) {
  if(!validDemo(config,record))throw fail("Loja de testes incompatível.",403);
  if(!hasOrderAccess(record))throw fail("Reconecte a loja com permissão de pedidos.",403);
  const input=validate(body);
  const _id=["demo",config.clientId,record.storeId,input.reference].join(":");
  const collection=col("nuvemshopRealDemoOrders");
  const replay=doc=>{
    if(doc.productId!==input.productId||doc.variantId!==input.variantId||doc.quantity!==input.quantity)
      throw fail("Referência já utilizada com outros itens.",409);
    return {...publicAttempt(doc),reused:true};
  };
  const prev=await collection.findOne({_id});
  if(prev)return replay(prev);
  const token=openToken(config,record);
  const headers={Authorization:"Bearer "+token,"User-Agent":config.userAgent,Accept:"application/json"};
  // Fresh price and stock, from the authorized store, before creating an actual order.
  let product;
  try{
    const r=await fetchImpl(BASE+"/"+record.storeId+"/products/"+input.productId,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error();
    product=normalizeProduct(await r.json());
  }catch{throw fail("Não foi possível verificar o produto na Nuvemshop.",502);}
  if(product.productId!==input.productId)throw fail("Produto incompatível.",409);
  const preview=buildOrderPreview([input],[product],input.reference);
  const payload={...preview.payload,note:"PEDIDO REAL DE HOMOLOGAÇÃO - "+input.reference};
  const doc={_id,kind:"demo",clientId:config.clientId,storeId:record.storeId,...input,totalCents:preview.totalCents,
    state:"sending",activeSlot:true,createdAt:new Date()};
  // The durable claim comes before the external side effect. No automatic retry of POST.
  try{await collection.insertOne(doc,{writeConcern:{w:"majority"}});}
  catch(e){
    if(e?.code!==11000)throw e;
    const winner=await collection.findOne({_id});
    if(winner)return replay(winner);
    throw fail("Há outra tentativa de pedido sem confirmação. Confira a loja antes de continuar.",409);
  }
  let change={state:"review"};
  try{
    const r=await fetchImpl(BASE+"/"+record.storeId+"/orders",{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
      headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(payload)});
    change.statusCode=r.status;
    if(r.status===201){
      const created=await r.json();
      if(idOk(String(created?.id))&&String(created.store_id)===record.storeId){
        change={state:"created",statusCode:r.status,externalOrderId:String(created.id),
          number:Number.isSafeInteger(created.number)?created.number:null};
      }
    }else if([400,401,403,404,422].includes(r.status))change.state="rejected";
  }catch{/* The request might have succeeded remotely. Require manual reconciliation. */}
  await collection.updateOne({_id,state:"sending"},{$set:{...change,updatedAt:new Date()},
    ...(["created","rejected"].includes(change.state)?{$unset:{activeSlot:""}}:{})},{writeConcern:{w:"majority"}});
  return {...publicAttempt({...doc,...change}),reused:false};
}
export function registerRealDemoOrders(app,{col,config,admin,needConfig,limit,openToken,fetchImpl}) {
  const base="/api/integrations/nuvemshop";
  const record=()=>col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain});
  app.get(base+"/real-demo-orders",admin,needConfig,limit(30),async(req,res)=>{
    const r=await record();
    if(!validDemo(config,r))return res.status(409).json({error:"Conecte a loja de testes."});
    const docs=await col("nuvemshopRealDemoOrders").find({kind:"demo",clientId:config.clientId,storeId:r.storeId})
      .sort({createdAt:-1}).limit(20).toArray();
    return res.json({hasOrderAccess:hasOrderAccess(r),orders:docs.map(publicAttempt)});
  });
  app.post(base+"/real-demo-orders",admin,needConfig,limit(8),async(req,res)=>{
    try{
      const r=await record();
      const result=await createRealDemoOrder({col,record:r,config,body:req.body,openToken,fetchImpl});
      return res.status(result.state==="created"&&!result.reused?201:200).json(result);
    }catch(e){
      if([400,403,409,502].includes(e?.http))return res.status(e.http).json({error:e.message});
      return res.status(503).json({error:"Não foi possível confirmar o resultado. Consulte o histórico antes de prosseguir."});
    }
  });
}
