import { randomUUID } from "node:crypto";
const MIN = 60000;
const WINDOW = 12 * 60 * MIN;
const MAX_ATTEMPTS = 5;
const RETAIN = 14 * 24 * 60 * MIN;
const statusCodes = {
  orders: {"Simulado":"received","Em preparação":"preparing","Concluído":"completed","Cancelado":"cancelled"},
  enrollments: {"Simulada":"received","Confirmada":"confirmed","Cancelada":"cancelled"},
};
const labels = {orders:"Pedido",enrollments:"Inscrição",delivery:"Pedido"};
const deliveryLabels={delivery_quote:"Frete de teste disponível",delivery_accepted:"Frete de teste aceito",delivery_declined:"Frete de teste recusado",delivery_requested:"Solicitação de Uber registrada em teste",delivery_delivered:"Entrega de teste concluída"};
export function notificationSender(env = process.env, request = fetch) {
  const key = env.RESEND_API_KEY?.trim(), from = env.RECOVERY_FROM?.trim();
  if (!key || !from || env.DEMO_EMAIL_NOTIFICATIONS !== "true") return null;
  return async job => {
    const r = await request("https://api.resend.com/emails", {
      method:"POST", headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":job._id},
      body:JSON.stringify({from,to:[job.to],subject:job.subject,text:job.text}),
      signal:AbortSignal.timeout(10000),
    });
    if(!r.ok) throw Object.assign(Error("Falha no provedor de e-mail"),{retryable:r.status===409||r.status===429||r.status>=500});
    return true;
  };
}
export function buildNotice(kind, record, origin, timestamp = Date.now()) {
  const delivery=kind==="delivery";
  const code=delivery?(Object.hasOwn(deliveryLabels,record.deliveryEvent)&&Number.isInteger(record.shipping?.revision)&&record.shipping.revision>0?record.deliveryEvent:null):statusCodes[kind]?.[record.status];
  if (!code || record.notifyDemo !== true || !record.uid || !/^[a-f0-9-]{36}$/i.test(record.id) ||
      typeof record.email!=="string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) return null;
  const label=labels[kind], ref=record.id.slice(0,8);
  const statusText=delivery?deliveryLabels[code]:kind==="orders" ? {received:"Pedido de teste recebido",preparing:"Pedido de teste em preparação",completed:"Pedido de teste concluído",cancelled:"Pedido de teste cancelado"}[code]
    : {received:"Inscrição de teste recebida",confirmed:"Inscrição de teste confirmada",cancelled:"Inscrição de teste cancelada"}[code];
  const createdAt=new Date(timestamp);
  return {_id:"demo/"+kind+"/"+record.id+"/"+code+(delivery?"/"+record.shipping.revision:""),uid:record.uid,kind,ref:record.id,event:code,status:"pending",attempts:0,createdAt,nextAt:createdAt,
    deadline:new Date(timestamp+WINDOW),expires:new Date(timestamp+RETAIN),to:record.email,
    subject:"[DEMONSTRAÇÃO] "+statusText+" #"+ref,
    text:statusText+".\n"+label+" de referência: "+ref+"\nStatus: "+(delivery?statusText:record.status)+(delivery&&code==="delivery_quote"&&Number.isInteger(record.shipping.feeCents)?"\nFrete simulado: "+(record.shipping.feeCents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})+"\nConfira e responda em Minha conta.":"")+
      "\n\nEste e-mail faz parte do ambiente de demonstração da Marília Papel e Arte. Não houve cobrança, confirmação de pagamento, reserva real ou expedição.\nAcompanhe seu registro em "+origin+"/#"+(kind==="enrollments"?"inscricoes":"pedidos")+
      "\n\nSe não reconhece esta mensagem, ignore-a e entre em contato com a loja."};
}
export async function queueNotice(col,kind,record,origin,options,now=Date.now) {
  const job=buildNotice(kind,record,origin,now());
  if(!job)return false;
  const queue=col("mailOutbox");
  const day=new Date(job.createdAt);day.setUTCHours(0,0,0,0);
  // Catalog mutations already serialize via the transactional catalog version.
  // Budget protects the shared free email quota and avoids flooding any one customer.
  const global=await queue.countDocuments({createdAt:{$gte:day},status:{$ne:"skipped"}},options);
  const personal=await queue.countDocuments({uid:job.uid,createdAt:{$gte:day},status:{$ne:"skipped"}},options);
  if(global>=50||personal>=8){
    job.status="skipped";delete job.to;delete job.subject;delete job.text;
  }
  await queue.updateOne({_id:job._id},{$setOnInsert:job},{...options,upsert:true});
  return job.status==="pending";
}
export async function processNotice({col,send,now=Date.now}) {
  const queue=col("mailOutbox"),time=new Date(now());
  await queue.updateMany({status:{$in:["pending","processing"]},nextAt:{$lte:time},$or:[{deadline:{$lte:time}},{attempts:{$gte:MAX_ATTEMPTS}}]},
    {$set:{status:"failed",finishedAt:time},$unset:{to:"",subject:"",text:"",lease:""}});
  const lease=randomUUID();
  const job=await queue.findOneAndUpdate(
    {status:{$in:["pending","processing"]},nextAt:{$lte:time},deadline:{$gt:time},attempts:{$lt:MAX_ATTEMPTS}},
    {$set:{status:"processing",lease,nextAt:new Date(+time+2*MIN)},$inc:{attempts:1}},
    {sort:{createdAt:1,_id:1},returnDocument:"after"});
  if(!job)return false;
  let failure;
  try { if(!await send(job)) throw Error("Falha no provedor"); } catch(e){failure=e;}
  const finishedAt=new Date(now());
  const filter={_id:job._id,lease,status:"processing"};
  if(!failure) await queue.updateOne(filter,{$set:{status:"accepted",finishedAt},$unset:{to:"",subject:"",text:"",lease:""}});
  else if(failure.retryable === false || job.attempts>=MAX_ATTEMPTS || +finishedAt+MIN>=+job.deadline)
    await queue.updateOne(filter,{$set:{status:"failed",finishedAt},$unset:{to:"",subject:"",text:"",lease:""}});
  else await queue.updateOne(filter,{$set:{status:"pending",nextAt:new Date(+finishedAt+2**job.attempts*MIN)},$unset:{lease:""}});
  return true;
}
export function startNotificationWorker(col,send=notificationSender()) {
  if(!send)return;
  let running=false;
  const tick=async()=>{
    if(running)return;running=true;
    try { await processNotice({col,send}); } catch { console.warn("Notificações: processamento adiado."); }
    finally{running=false;}
  };
  const timer=setInterval(tick,20000);timer.unref?.();void tick();
  return ()=>clearInterval(timer);
}
export function registerNotificationAdmin(app,{col,admin,limit,enabled}){
  app.get("/api/admin/notifications",admin,limit(30),async(req,res)=>{
    const queue=col("mailOutbox");
    const [counts,rows]=await Promise.all([
      queue.aggregate([{$group:{_id:"$status",count:{$sum:1}}}]).toArray(),
      queue.find({}, {projection:{_id:0,kind:1,ref:1,event:1,status:1,attempts:1,createdAt:1,finishedAt:1}}).sort({createdAt:-1,_id:-1}).limit(50).toArray(),
    ]);
    res.json({enabled,counts,rows});
  });
}
