import {z} from "zod";

export const UBER_DELIVERY="Uber Envios (a combinar)";
const text=(max,min=1)=>z.string().trim().min(min).max(max).refine(v=>!/[\x00-\x1f\x7f]/.test(v),"Texto inválido");
const states=["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"];
export const destinationSchema=z.strictObject({
  cep:z.string().trim().regex(/^\d{5}-?\d{3}$/).transform(v=>v.replace("-","")),
  street:text(120),number:text(20),district:text(80),city:text(80),state:z.enum(states),
  complement:text(120,0).default(""),reference:text(120,0).default("")
});
export function formatDestination(d){
  return [d.street+", "+d.number,d.complement,d.district,d.city+" - "+d.state,"CEP "+d.cep.slice(0,5)+"-"+d.cep.slice(5),d.reference&&"Referência: "+d.reference].filter(Boolean).join(" · ");
}
export function normalizeWhatsApp(value){
  if(typeof value!=="string"||!/^\+?[0-9 ()-]+$/.test(value.trim()))return null;
  let digits=value.replace(/\D/g,"");
  if(digits.length===10||digits.length===11)digits="55"+digits;
  return /^55[1-9][0-9](?:9[0-9]{8}|[2-5][0-9]{7})$/.test(digits)?digits:null;
}
export function initialShipping(destination,now=new Date()){
  return {method:"uber-manual",destination,stage:"awaiting_quote",revision:0,feeCents:null,history:[{stage:"awaiting_quote",at:now}]};
}
const stages={quote:"awaiting_customer",accept:"accepted",decline:"declined",request:"requested",deliver:"delivered"};
const activeOrder=o=>["Simulado","Em preparação"].includes(o.status);
const events={quote:"delivery_quote",accept:"delivery_accepted",decline:"delivery_declined",request:"delivery_requested",deliver:"delivery_delivered"};
const reject=(fail,message)=>fail(message,409);
export function transitionShipping(order,input,role,pickup,fail,now=new Date()){
  const previous=order.shipping;
  if(!previous||order.delivery!==UBER_DELIVERY||previous.method!=="uber-manual"||!activeOrder(order))reject(fail,"Pedido sem entrega ativa.");
  if(previous.revision!==input.revision)reject(fail,"A entrega foi atualizada. Recarregue o pedido.");
  const {action}=input;
  if(role==="admin"? !["quote","request","deliver"].includes(action): !["accept","decline"].includes(action))
    fail("Acesso restrito",403);
  let next={...previous};
  switch(action){
    case "quote":
      if(!["awaiting_quote","awaiting_customer","declined"].includes(previous.stage))reject(fail,"Não é possível alterar este frete.");
      if(!pickup?.trim())reject(fail,"Configure o endereço de retirada em Entregas.");
      z.number().int().min(0).max(100000).parse(input.feeCents);
      next.feeCents=input.feeCents;next.pickup=pickup;next.distanceKm=input.distanceKm===undefined?null:z.number().min(0).max(1000).parse(input.distanceKm);break;
    case "accept":
    case "decline":
      if(previous.stage!=="awaiting_customer"||!Number.isInteger(previous.feeCents))reject(fail,"Não há cotação aguardando resposta.");
      break;
    case "request":
      if(previous.stage!=="accepted"||order.status!=="Em preparação")reject(fail,"O frete precisa estar aceito e o pedido em preparação.");
      break;
    case "deliver":
      if(previous.stage!=="requested")reject(fail,"Registre a solicitação antes da entrega.");
      break;
    default:fail("Ação inválida");
  }
  next.stage=stages[action];next.revision=previous.revision+1;
  next.history=[...previous.history,{stage:next.stage,at:now,...(action==="quote"?{feeCents:next.feeCents,distanceKm:next.distanceKm}:{})}];
  // Keep the record bounded. Reject excessive re-quoting instead of silently losing history.
  if(next.history.length>50)reject(fail,"Limite de alterações alcançado. Revise o pedido.");
  return {shipping:next,event:events[action]};
}
const inputSchema=z.discriminatedUnion("action",[
  z.strictObject({id:z.string().uuid(),revision:z.number().int().nonnegative(),action:z.literal("quote"),feeCents:z.number().int().min(0).max(100000),distanceKm:z.number().min(0).max(1000).optional()}),
  ...["accept","decline","request","deliver"].map(action=>z.strictObject({id:z.string().uuid(),revision:z.number().int().nonnegative(),action:z.literal(action)}))
]);
export function registerDelivery(app,{col,tx,auth,admin,limit,fail,notify}){
  app.get("/api/admin/delivery-settings",admin,limit(30),async(req,res)=>{
    const settings=await col("meta").findOne({_id:"delivery-settings"});
    res.json({pickup:settings?.pickup||""});
  });
  app.post("/api/admin/delivery-settings",admin,limit(10),async(req,res)=>{
    const {pickup}=z.strictObject({pickup:text(500,10)}).parse(req.body);
    await tx(async o=>{
      await col("meta").updateOne({_id:"delivery-settings"},{$set:{pickup,updatedAt:new Date()}},{...o,upsert:true});
      await col("audit").insertOne({actor:req.user._id,kind:"deliveries",action:"edit",ref:"pickup",at:new Date()},o);
    });res.json({ok:true});
  });
  const apply=role=>async(req,res)=>{
    const input=inputSchema.parse(req.body);
    await tx(async o=>{
      const filter={id:input.id,...(role==="customer"?{uid:req.user._id}:{})};
      const order=await col("orders").findOne(filter,o);
      if(!order)fail("Pedido não encontrado",404);
      // Serialize with existing order transitions and stock/catalog mutations.
      await col("meta").updateOne({_id:"catalog"},{$inc:{version:1}},o);
      const settings=input.action==="quote"?await col("meta").findOne({_id:"delivery-settings"},o):null;
      const {shipping,event}=transitionShipping(order,input,role,settings?.pickup,fail);
      const write=await col("orders").updateOne({...filter,"shipping.revision":input.revision,status:order.status},{$set:{shipping,updated:new Date()}},o);
      if(!write.modifiedCount)reject(fail,"O pedido foi atualizado. Recarregue.");
      await col("audit").insertOne({actor:req.user._id,kind:"deliveries",action:input.action,ref:order.id,at:new Date()},o);
      await notify("delivery",{...order,shipping,deliveryEvent:event},o);
    });
    res.json({ok:true});
  };
  app.post("/api/admin/delivery",admin,limit(30),apply("admin"));
  app.post("/api/orders/delivery",auth,limit(15),(req,res,next)=>req.user.role==="customer"?next():fail("Acesso restrito",403),apply("customer"));
}
