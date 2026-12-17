import { randomUUID } from "node:crypto";

const API = "https://api.nuvemshop.com.br/2025-03";
export const PAGE_SIZE = 100;
const MAX_PAGES = 1000;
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

const safeJob = j => j ? { state: j.state, page: j.page, products: j.products, variants: j.variants, expected: j.expected ?? null, updatedAt: j.updatedAt } : { state: "idle" };
const jobId = (config, record) => ["demo", config.clientId, id(record.storeId)].join(":");
export function pageOperations({config,record,job,products,now}) {
  return products.map(p => ({
    updateOne: {
      filter: { _id: jobId(config, record) + ":" + p.productId },
      update: { $set: { ...p, source: "nuvemshop-demo", clientId: config.clientId, storeId: record.storeId,
        lastSeenRun: job.runId, lastSeenPage: job.page, syncedAt: now }, $setOnInsert: { createdAt: now } },
      upsert: true,
    },
  }));
}

export function registerFullSync(app,{col,admin,needConfig,limit,config,fetchImpl,openToken}) {
  const base = "/api/integrations/nuvemshop";
  const jobs = () => col("nuvemshopDemoSyncJobs");
  const catalog = () => col("nuvemshopDemoFullCatalog");
  const active = async (req,res,next) => {
    const record = await col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain});
    if (!record) return res.status(409).json({error:"Conecte a loja demo primeiro."});
    req.demoRecord = record;
    next();
  };
  app.get(base+"/sync-status",admin,needConfig,limit(60),active,async(req,res)=>{
    res.json(safeJob(await jobs().findOne({_id:jobId(config,req.demoRecord)})));
  });
  app.post(base+"/sync-start",admin,needConfig,limit(12),active,async(req,res)=>{
    const _id = jobId(config,req.demoRecord), now = new Date();
    try {
      const j = await jobs().findOneAndUpdate({_id,state:{$ne:"running"}},
        {$set:{state:"running",runId:randomUUID(),page:1,products:0,variants:0,expected:null,updatedAt:now,leaseUntil:now},
         $unset:{lock:""}},{upsert:true,returnDocument:"after",writeConcern});
      return res.json(safeJob(j));
    } catch(e) {
      if (e?.code !== 11000) return res.status(503).json({error:"Não foi possível iniciar."});
      return res.json(safeJob(await jobs().findOne({_id})));
    }
  });
  app.post(base+"/sync-step",admin,needConfig,limit(500),active,async(req,res)=>{
    const record = req.demoRecord, _id = jobId(config,record);
    const now = new Date(), lock = randomUUID();
    const j = await jobs().findOneAndUpdate({_id,state:"running",leaseUntil:{$lte:now}},
      {$set:{lock,leaseUntil:new Date(now.getTime()+90000)}},{returnDocument:"after",writeConcern});
    if (!j) return res.json({...safeJob(await jobs().findOne({_id})),busy:true});
    const owned = {_id,runId:j.runId,lock};
    const release = {lock:""};
    try {
      const page = await readPage({config,record,token:openToken(config,record),page:j.page,fetchImpl});
      const total = j.expected ?? page.total;
      const scope = {clientId:config.clientId,storeId:record.storeId,lastSeenRun:j.runId};
      // Detect offset pagination drift, without deleting or altering the commercial catalog.
      const duplicates = page.products.length ? await catalog().findOne({...scope,lastSeenPage:{$ne:j.page},
        _id:{$in:page.products.map(p=>_id+":"+p.productId)}},{projection:{_id:1}}) : null;
      if (duplicates || (j.expected != null && page.total != null && j.expected !== page.total) ||
          (!page.more && total != null && j.products+page.products.length !== total)) {
        await jobs().updateOne(owned,{$set:{state:"incomplete",updatedAt:new Date(),leaseUntil:new Date()},$unset:release},{writeConcern});
        return res.json({...safeJob(await jobs().findOne({_id})),error:"O catálogo mudou durante a leitura. Inicie outra sincronização."});
      }
      const ops = pageOperations({config,record,job:j,products:page.products,now});
      // Keep the MongoDB checkpoint unchanged until the complete page has been stored.
      if (ops.length) await catalog().bulkWrite(ops,{ordered:false,writeConcern,timeoutMS:30000});
      const advanced = await jobs().findOneAndUpdate(owned,{$inc:{page:1,products:page.products.length,
        variants:page.products.reduce((n,p)=>n+p.variants.length,0)},$set:{state:page.more?"running":"done",
        expected:total,updatedAt:new Date(),leaseUntil:new Date(Date.now()+650)},$unset:release},{returnDocument:"after",writeConcern});
      return res.json(safeJob(advanced ?? await jobs().findOne({_id})));
    } catch {
      await jobs().updateOne(owned,{$set:{leaseUntil:new Date(Date.now()+1500),updatedAt:new Date()},$unset:release},{writeConcern});
      return res.status(502).json({error:"Sincronização pausada. O progresso foi preservado; tente continuar."});
    }
  });
}
