import { randomUUID } from "node:crypto";

const API = "https://api.nuvemshop.com.br/2025-03";
export const PAGE_SIZE = 100;
const MAX_PAGES = 1000;
export const AUTO_INTERVAL_MS = 15 * 60 * 1000;
const writeConcern = { w: "majority" };
const id = value => {
  if ((typeof value !== "string" && !Number.isSafeInteger(value)) || !/^[1-9]\d{0,19}$/.test(String(value))) throw Error("ID inválido.");
  return String(value);
};
const label = (v, max = 200) => typeof v === "string" ? v.slice(0, max) : "";
const localized = (v, max) => label(v?.pt ?? v?.es ?? v?.en ?? v, max);
const list = (v, max) => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > max) throw Error("Lista inesperada.");
  return v;
};
const cents = value => {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(String(value ?? ""))) throw Error("Preço inválido.");
  return Math.round(Number(value) * 100);
};
const httpsUrl = value => {
  try {
    const u = new URL(value);
    if (u.protocol === "https:" && !u.username && !u.password && u.href.length <= 2048) return u.href;
  } catch {}
  return null;
};

export function normalizeProduct(p) {
  const productId = id(p.id);
  const variants = list(p.variants, 1000).map(v => ({
    id: id(v.id), sku: label(v.sku), barcode: label(v.barcode),
    priceCents: cents(v.price), promotionalPriceCents: v.promotional_price == null || v.promotional_price === "" ? null : cents(v.promotional_price),
    stock: Number.isSafeInteger(v.stock) ? v.stock : null, stockManagement: v.stock_management === true,
    values: list(v.values, 20).map(x => localized(x)),
    imageId: v.image_id == null ? null : id(v.image_id),
  }));
  if (!variants.length || new Set(variants.map(v => v.id)).size !== variants.length) throw Error("Variantes inválidas.");
  return {
    productId, name: localized(p.name), descriptionHtml: localized(p.description, 20000),
    published: p.published === true, variants,
    categories: list(p.categories, 200).map(c => ({ id: id(c.id ?? c), name: localized(c.name) })),
    images: list(p.images, 200).map(x => ({ id: id(x.id), url: httpsUrl(x.src), alt: localized(x.alt) })).filter(x => x.url),
  };
}

export async function readPage({config,record,token,page,fetchImpl = fetch}) {
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGES) throw Error("Limite de páginas.");
  const u = new URL(API + "/" + id(record.storeId) + "/products");
  u.searchParams.set("page", String(page));
  u.searchParams.set("per_page", String(PAGE_SIZE));
  const response = await fetchImpl(u, { method: "GET", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + token, "User-Agent": config.userAgent, Accept: "application/json" } });
  if (!response.ok) throw Error("Catálogo indisponível.");
  const raw = await response.json();
  if (!Array.isArray(raw) || raw.length > PAGE_SIZE) throw Error("Página inválida.");
  const products = raw.map(normalizeProduct);
  if (new Set(products.map(p => p.productId)).size !== products.length) throw Error("IDs duplicados.");
  const totalHeader = response.headers.get("x-total-count");
  const total = /^\d{1,9}$/.test(totalHeader ?? "") ? Number(totalHeader) : null;
  const link = response.headers.get("link");
  const more = /;\s*rel\s*=\s*"?next"?/i.test(link ?? "") || (!link && products.length === PAGE_SIZE && (total === null || page * PAGE_SIZE < total));
  if ((products.length === 0 && more) || (more && page === MAX_PAGES)) throw Error("Paginação incompleta.");
  return { products, total, more };
}

const safeJob = j => j ? { state: j.state, page: j.page, products: j.products, variants: j.variants, expected: j.expected ?? null, updatedAt: j.updatedAt, autoEnabled:j.autoEnabled===true, nextAutoAt:j.nextAutoAt??null, lastCompletedAt:j.lastCompletedAt??null, failures:j.failures??0 } : { state: "idle", autoEnabled:false };
export const syncNamespace = config => config?.kind === "official"
  ? {kind:"official",source:"nuvemshop-official",jobs:"nuvemshopOfficialSyncJobs",catalog:"nuvemshopOfficialCatalog"}
  : {kind:"demo",source:"nuvemshop-demo",jobs:"nuvemshopDemoSyncJobs",catalog:"nuvemshopDemoFullCatalog"};
const jobId = (config, record) => [syncNamespace(config).kind, config.clientId, id(record.storeId)].join(":");
export function pageOperations({config,record,job,products,now}) {
  return products.map(p => ({
    updateOne: {
      filter: { _id: jobId(config, record) + ":" + p.productId },
      update: { $set: { ...p, source: syncNamespace(config).source, clientId: config.clientId, storeId: record.storeId,
        lastSeenRun: job.runId, lastSeenPage: job.page, syncedAt: now }, $setOnInsert: { createdAt: now } },
      upsert: true,
    },
  }));
}

// Shared by HTTP endpoints and the server-side scheduler; no synthetic HTTP sessions.
export function createSyncEngine({col,config,fetchImpl,openToken}) {
  const ns = syncNamespace(config);
  const jobs = () => col(ns.jobs);
  const catalog = () => col(ns.catalog);
  const installation = () => col("nuvemshopInstallations").findOne({kind:ns.kind,clientId:config.clientId,domain:config.domain});
  const status = async record => safeJob(await jobs().findOne({_id:jobId(config,record)}));
  function assertScope(record) {
    if(record.kind!==ns.kind||record.clientId!==config.clientId||record.domain!==config.domain)throw Error("Instalação incompatível.");
  }
  async function start(record, automatic = false) {
    assertScope(record);
    if(ns.kind==="official"&&automatic)throw Error("Automação oficial não autorizada.");
    const _id = jobId(config,record), now = new Date();
    const filter = {_id,state:{$ne:"running"}};
    if (automatic) Object.assign(filter,{autoEnabled:true,nextAutoAt:{$lte:now}});
    try {
      const j = await jobs().findOneAndUpdate(filter,
        {$set:{state:"running",runId:randomUUID(),page:1,products:0,variants:0,expected:null,updatedAt:now,leaseUntil:now,failures:0,trigger:automatic?"automatic":"manual"},
         $unset:{lock:""}},{upsert:!automatic,returnDocument:"after",writeConcern});
      return j ? safeJob(j) : status(record);
    } catch(e) {
      if (e?.code !== 11000) throw e;
      return status(record);
    }
  }
  async function setAuto(record,enabled) {
    assertScope(record);
    if(ns.kind==="official")throw Error("Automação oficial não autorizada.");
    const now=new Date();
    await jobs().updateOne({_id:jobId(config,record)},{$set:{autoEnabled:enabled,nextAutoAt:now},
      $setOnInsert:{state:"idle",page:1,products:0,variants:0,updatedAt:now}},{upsert:true,writeConcern});
    return status(record);
  }
  async function step(record) {
    assertScope(record);
    const _id = jobId(config,record);
    const now = new Date(), lock = randomUUID();
    const j = await jobs().findOneAndUpdate({_id,state:"running",leaseUntil:{$lte:now}},
      {$set:{lock,leaseUntil:new Date(now.getTime()+90000)}},{returnDocument:"after",writeConcern});
    if (!j) return {...await status(record),busy:true};
    const owned = {_id,runId:j.runId,lock};
    const release = {lock:""};
    try {
      const page = await readPage({config,record,token:openToken(config,record),page:j.page,fetchImpl});
      const total = j.expected ?? page.total;
      const scope = {clientId:config.clientId,storeId:record.storeId,lastSeenRun:j.runId};
      const duplicates = page.products.length ? await catalog().findOne({...scope,lastSeenPage:{$ne:j.page},
        _id:{$in:page.products.map(p=>_id+":"+p.productId)}},{projection:{_id:1}}) : null;
      if (duplicates || (j.expected != null && page.total != null && j.expected !== page.total) ||
          (!page.more && total != null && j.products+page.products.length !== total)) {
        await jobs().updateOne(owned,{$set:{state:"incomplete",updatedAt:new Date(),leaseUntil:new Date(),nextAutoAt:new Date(Date.now()+AUTO_INTERVAL_MS)},$unset:release},{writeConcern});
        return {...await status(record),error:"O catálogo mudou durante a leitura."};
      }
      const ops = pageOperations({config,record,job:j,products:page.products,now});
      if (ops.length) await catalog().bulkWrite(ops,{ordered:false,writeConcern,timeoutMS:30000});
      const finished = new Date();
      const changes = {state:page.more?"running":"done",expected:total,updatedAt:finished,
        leaseUntil:new Date(finished.getTime()+650),failures:0};
      if(!page.more) Object.assign(changes,{lastCompletedAt:finished,lastCompletedTrigger:j.trigger??null,nextAutoAt:new Date(finished.getTime()+AUTO_INTERVAL_MS)});
      const advanced = await jobs().findOneAndUpdate(owned,{$inc:{page:1,products:page.products.length,
        variants:page.products.reduce((n,p)=>n+p.variants.length,0)},$set:changes,$unset:release},{returnDocument:"after",writeConcern});
      return advanced ? safeJob(advanced) : status(record);
    } catch {
      const failures=(j.failures??0)+1;
      const retryMs=Math.min(AUTO_INTERVAL_MS,60000*2**Math.min(4,failures-1));
      await jobs().updateOne(owned,{$set:{leaseUntil:new Date(Date.now()+retryMs),updatedAt:new Date(),failures},$unset:release},{writeConcern});
      return {...await status(record),retrying:true,error:"Sincronização pausada. Progresso preservado; nova tentativa após espera."};
    }
  }
  return {installation,status,start,step,setAuto};
}

export async function autoTick(engine, now = new Date()) {
  const record=await engine.installation();
  if(!record) return false;
  let job=await engine.status(record);
  if(!job.autoEnabled) return false;
  if(job.state!=="running") {
    if(job.nextAutoAt && new Date(job.nextAutoAt)>now) return false;
    job=await engine.start(record,true);
  }
  if(job.state!=="running" || !job.autoEnabled) return false;
  const result=await engine.step(record);
  return result.state==="running" && !result.busy && !result.retrying;
}

export function startAutoWorker(engine,{onError=()=>{}}={}) {
  let stopped=false,timer;
  async function tick() {
    let fast=false;
    try { fast=await autoTick(engine); } catch { onError(); }
    if(!stopped) { timer=setTimeout(tick,fast?1000:15000);timer.unref?.(); }
  }
  timer=setTimeout(tick,2000);timer.unref?.();
  return ()=>{stopped=true;clearTimeout(timer);};
}

// Read only the latest completed run in the isolated demo catalog; never call Nuvemshop.
export async function readSavedDemoCatalog({col,config,record}) {
  const ns=syncNamespace(config);
  if(record.kind!==ns.kind||record.clientId!==config.clientId||record.domain!==config.domain)throw Error("Instalação incompatível.");
  const job=await col(ns.jobs).findOne({_id:jobId(config,record)});
  if(job?.state!=="done"||!job.runId) return {ready:false,state:job?.state??"idle"};
  const docs=await col(ns.catalog).find({
    source:ns.source,clientId:config.clientId,storeId:record.storeId,lastSeenRun:job.runId
  },{projection:{_id:0,productId:1,name:1,syncedAt:1,variants:{$slice:30}}})
    .sort({_id:1}).limit(20).toArray();
  // A new run could start while the query is in flight. Do not present a partial result as complete.
  const latest=await col(ns.jobs).findOne({_id:jobId(config,record)},{projection:{state:1,runId:1}});
  if(latest?.state!=="done"||latest.runId!==job.runId)return {ready:false,state:latest?.state??"idle"};
  return {ready:true,source:"mongodb",completedAt:job.lastCompletedAt??job.updatedAt,
    trigger:job.lastCompletedTrigger??null,totalProducts:job.products,totalVariants:job.variants,
    products:docs.map(p=>({id:p.productId,name:p.name,syncedAt:p.syncedAt,variants:p.variants.map(v=>({
      id:v.id,sku:v.sku,stock:v.stock,stockManagement:v.stockManagement,priceCents:v.priceCents,promotionalPriceCents:v.promotionalPriceCents
    }))}))};
}

export function registerFullSync(app,{col,admin,needConfig,limit,config,fetchImpl,openToken}) {
  const base="/api/integrations/nuvemshop";
  const engine=createSyncEngine({col,config,fetchImpl,openToken});
  const active=async(req,res,next)=>{
    const record=await engine.installation();
    if(!record)return res.status(409).json({error:"Conecte a loja demo primeiro."});
    req.demoRecord=record;next();
  };
  app.get(base+"/sync-status",admin,needConfig,limit(120),active,async(req,res)=>res.json(await engine.status(req.demoRecord)));
  app.get(base+"/saved-catalog",admin,needConfig,limit(60),active,async(req,res)=>{
    res.set("Cache-Control","no-store");
    return res.json(await readSavedDemoCatalog({col,config,record:req.demoRecord}));
  });
  app.post(base+"/sync-start",admin,needConfig,limit(12),active,async(req,res)=>{
    try{return res.json(await engine.start(req.demoRecord));}
    catch{return res.status(503).json({error:"Não foi possível iniciar."});}
  });
  app.post(base+"/sync-step",admin,needConfig,limit(500),active,async(req,res)=>{
    const result=await engine.step(req.demoRecord);
    return res.status(result.retrying?502:200).json(result);
  });
  app.post(base+"/sync-auto",admin,needConfig,limit(12),active,async(req,res)=>{
    if(typeof req.body?.enabled!=="boolean") return res.status(400).json({error:"Configuração inválida."});
    return res.json(await engine.setAuto(req.demoRecord,req.body.enabled));
  });
}
