import { registerOfficialRoutes } from "./nuvemshop-official.mjs";
import { registerRealDemoOrders } from "./nuvemshop-real-demo-order.mjs";
import { registerDemoOrders } from "./nuvemshop-demo-orders.mjs";
import { registerFullSync } from "./nuvemshop-full-sync.mjs";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

const API = "https://api.nuvemshop.com.br/2025-03";
const OAUTH = "https://www.nuvemshop.com.br";
const idOk = v => /^[1-9]\d{0,19}$/.test(String(v ?? ""));
const stateOk = v => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const digest = v => createHash("sha256").update(v).digest("hex");
const validToken = v => typeof v === "string" && v.length > 0 && v.length < 4096 && !/\s/.test(v);

export function demoConfig(env = process.env) {
  const { NUVEMSHOP_CLIENT_ID: clientId, NUVEMSHOP_CLIENT_SECRET: secret,
    NUVEMSHOP_DEMO_DOMAIN: domain, NUVEMSHOP_USER_AGENT: userAgent } = env;
  if (!idOk(clientId) || !validToken(secret) ||
      typeof domain !== "string" || !/^[a-z0-9-]+\.lojavirtualnuvem\.com\.br$/.test(domain) ||
      typeof userAgent !== "string" || !userAgent.trim() || /[\r\n]/.test(userAgent)) return null;
  return { clientId, secret, domain, userAgent };
}

export function officialConfig(env=process.env) {
  const domain=env.NUVEMSHOP_OFFICIAL_DOMAIN;
  if(!domain||domain===env.NUVEMSHOP_DEMO_DOMAIN)return null;
  const base=demoConfig({...env,NUVEMSHOP_DEMO_DOMAIN:domain});
  return base?{...base,kind:"official"}:null;
}

export async function authorizeDemo(config, code, fetchImpl = fetch) {
  if (!validToken(code)) throw Error("Autorização inválida.");
  const tokenResponse = await fetchImpl(OAUTH + "/apps/authorize/token", {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(12000),
    headers:{"Content-Type":"application/json",Accept:"application/json"},
    body:JSON.stringify({client_id:config.clientId,client_secret:config.secret,grant_type:"authorization_code",code}),
  });
  if (!tokenResponse.ok) throw Error("Autorização recusada.");
  const data = await tokenResponse.json();
  const storeId = String(data?.user_id ?? data?.store_id ?? "");
  if (!idOk(storeId) || !validToken(data?.access_token) ||
      String(data?.token_type ?? "").toLowerCase() !== "bearer" ||
      (data.user_id != null && data.store_id != null && String(data.user_id) !== String(data.store_id)) ||
      typeof data.scope !== "string" || !data.scope.split(/[ ,]+/).includes("read_products"))
    throw Error("Permissões incompatíveis.");
  // Never accept a token for a different store. GET only, no catalogue writes.
  const verified = await fetchImpl(API + "/" + storeId + "/store?fields=id,original_domain", {
    redirect:"error",signal:AbortSignal.timeout(12000),headers:{Authorization:"Bearer "+data.access_token,"User-Agent":config.userAgent,Accept:"application/json"},
  });
  if (!verified.ok) throw Error("Não foi possível verificar a loja.");
  const store = await verified.json();
  if (String(store?.id) !== storeId || store?.original_domain !== config.domain)
    throw Error("Loja diferente da autorizada.");
  return { storeId, accessToken:data.access_token, scope:data.scope };
}

function sealToken(config, storeId, accessToken, kind) {
  const salt=randomBytes(32), iv=randomBytes(12);
  const key=hkdfSync("sha256",config.secret,salt,"cria-tech/nuvemshop/"+kind+"-token/v1",32);
  const cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from([config.clientId,storeId,config.domain].join(":")));
  const ciphertext=Buffer.concat([cipher.update(accessToken,"utf8"),cipher.final()]);
  return {version:1,salt:salt.toString("base64"),iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")};
}

function openToken(config, record, kind) {
  if (record.kind !== kind || record.clientId !== config.clientId || record.domain !== config.domain ||
      !idOk(record.storeId) || record.sealed?.version !== 1) throw Error("Instalação incompatível.");
  const sealed=record.sealed;
  const salt=Buffer.from(sealed.salt,"base64"),iv=Buffer.from(sealed.iv,"base64"),tag=Buffer.from(sealed.tag,"base64");
  if(salt.length!==32||iv.length!==12||tag.length!==16)throw Error("Credencial inválida.");
  const key=hkdfSync("sha256",config.secret,salt,"cria-tech/nuvemshop/"+kind+"-token/v1",32);
  const decipher=createDecipheriv("aes-256-gcm",key,iv);
  decipher.setAAD(Buffer.from([config.clientId,record.storeId,config.domain].join(":")));
  decipher.setAuthTag(tag);
  const value=Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext,"base64")),decipher.final()]).toString("utf8");
  if(!validToken(value))throw Error("Credencial inválida.");
  return value;
}

export const sealDemoToken=(config,storeId,token)=>sealToken(config,storeId,token,"demo");
export const openDemoToken=(config,record)=>openToken(config,record,"demo");
export const sealOfficialToken=(config,storeId,token)=>sealToken(config,storeId,token,"official");
export const openOfficialToken=(config,record)=>openToken(config,record,"official");

export async function readDemoSample(config,record,fetchImpl=fetch) {
  const accessToken=openDemoToken(config,record);
  const url=new URL(API+"/"+record.storeId+"/products");
  url.searchParams.set("page","1");
  url.searchParams.set("per_page","5");
  url.searchParams.set("fields","id,name,variants");
  const response=await fetchImpl(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(12000),
    headers:{Authorization:"Bearer "+accessToken,"User-Agent":config.userAgent,Accept:"application/json"}});
  if(!response.ok)throw Error("Não foi possível ler o catálogo (HTTP "+response.status+").");
  const products=await response.json();
  if(!Array.isArray(products)||products.length>5)throw Error("Catálogo em formato inesperado.");
  const label=value=>typeof value==="string"?value.slice(0,200):"";
  return products.map(product=>({
    id:String(product.id),name:label(product.name?.pt??product.name?.es??product.name?.en??product.name),
    variants:(Array.isArray(product.variants)?product.variants:[]).slice(0,30).map(v=>({
      id:String(v.id),sku:label(v.sku),price:label(String(v.price??"")),
      promotionalPrice:v.promotional_price==null?null:label(String(v.promotional_price)),
      stock:Number.isSafeInteger(v.stock)?v.stock:null,
      stockManagement:v.stock_management===true,
    })),
  }));
}

// Restricted diagnostic import: at most five products, only the demo installation.
// A real catalogue uses an asynchronous paginated reconciliation job, not this route.
export async function upsertDemoSample({config,record,products,col,now=new Date()}) {
  if(record.kind!=="demo"||record.domain!==config.domain||record.clientId!==config.clientId||!idOk(record.storeId)||
     !Array.isArray(products)||products.length>5) throw Error("Origem de teste incompatível.");
  const ops=[],seen=new Set();
  const price=v=>typeof v==="string"&&/^\d{1,6}(?:\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):null;
  for(const p of products){
    if(!idOk(p.id)||!Array.isArray(p.variants)||p.variants.length>30)throw Error("Produto inválido.");
    for(const v of p.variants){
      if(!idOk(v.id)||price(v.price)===null||(v.promotionalPrice!=null&&price(v.promotionalPrice)===null))throw Error("Variante inválida.");
      const _id=["demo",config.clientId,record.storeId,p.id,v.id].join(":");
      if(seen.has(_id))throw Error("Variante duplicada.");
      seen.add(_id);
      ops.push({updateOne:{filter:{_id},update:{$set:{source:"nuvemshop-demo",clientId:config.clientId,storeId:record.storeId,productId:p.id,variantId:v.id,name:p.name,sku:v.sku,priceCents:price(v.price),promotionalPriceCents:v.promotionalPrice==null?null:price(v.promotionalPrice),stock:v.stock,stockManagement:v.stockManagement,syncedAt:now},$setOnInsert:{createdAt:now}},upsert:true}});
    }
  }
  if(!ops.length)return {products:products.length,variants:0,inserted:0,matched:0,modified:0};
  const result=await col("nuvemshopDemoCatalog").bulkWrite(ops,{ordered:false,writeConcern:{w:"majority"}});
  return {products:products.length,variants:ops.length,inserted:result.upsertedCount,matched:result.matchedCount,modified:result.modifiedCount};
}

export function registerDemoOAuth(app,{col,admin,limit,config=demoConfig(),official=officialConfig(),fetchImpl=fetch}) {
  const base="/api/integrations/nuvemshop";
  const needConfig=(req,res,next)=>config?next():res.status(503).json({error:"Integração demo não configurada."});
  registerOfficialRoutes(app,{col,admin,limit,config:official,fetchImpl,openToken:openOfficialToken});
  registerRealDemoOrders(app,{col,admin,needConfig,limit,config,openToken:openDemoToken,fetchImpl});
  registerDemoOrders(app,{col,admin,needConfig,limit,config});
  registerFullSync(app,{col,admin,needConfig,limit,config,fetchImpl,openToken:openDemoToken});
  app.get(base+"/setup",admin,(req,res)=>res.type("html").send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Integração Nuvemshop</title><main><h1>Integração Nuvemshop — teste</h1><p>Autorização exclusiva da loja demo. A sincronização é somente leitura; a criação real de pedido exige confirmação no painel e pode baixar o estoque demo.</p><p id="status" role="status">Verificando conexão...</p><button id="connect" type="button" disabled>Conectar loja demo</button><p><button id="catalog-test" type="button" disabled>Testar leitura dos produtos</button></p><pre id="catalog-result" aria-live="polite"></pre><p><button id="import-demo" type="button" disabled>Importar amostra no MongoDB (teste)</button></p><p id="import-result" role="status"></p><hr><h2>Catálogo completo (teste)</h2><p>Importação paginada no MongoDB, sem alterar a loja comercial. Se fechar esta página, poderá continuar depois.</p><button id="sync-full" type="button" disabled>Sincronizar catálogo completo</button><p id="sync-progress" role="status"></p><h2>Sincronização automática</h2><p>A cada 15 minutos enquanto o servidor estiver ativo. No plano gratuito, o Render pode suspender a execução.</p><button id="sync-auto" type="button" disabled>Ativar sincronização automática</button><p id="auto-status" role="status"></p><h2>Conferir dados gravados</h2><p>Consulta exclusiva ao MongoDB: não chama a Nuvemshop nem sincroniza produtos. Mostra até 20 produtos e 30 variantes por produto da última execução concluída.</p><button id="saved-catalog" type="button">Ver estoque salvo no MongoDB</button><pre id="saved-result" aria-live="polite"></pre><hr><h2>Simular pedido (sem venda real)</h2><p>Calcula o pedido pelo estoque e preço do MongoDB. Não envia à Nuvemshop nem à Velo, não cobra e não altera o estoque.</p><button id="order-load" type="button">Carregar produtos de teste</button><p><label for="order-product">Produto</label> <select id="order-product" disabled></select></p><p><label for="order-quantity">Quantidade</label> <input id="order-quantity" type="number" min="1" max="1000" value="2"></p><button id="order-simulate" disabled>Simular pedido</button> <button id="order-repeat" disabled>Repetir referência (teste de duplicidade)</button><pre id="order-result" aria-live="polite"></pre><hr><h2>Pedido real na Nuvemshop de testes</h2><p>Usa o produto e quantidade escolhidos acima (máximo 5). Cria um pedido de homologação pendente, sem cobrança ou e-mail. Pode reduzir o estoque da loja demo. Não use na loja comercial.</p><p><button id="real-order-status" type="button">Conferir permissões e histórico</button></p><pre id="real-order-result" aria-live="polite"></pre><label><input id="real-order-confirm" type="checkbox"> Confirmo a criação de um pedido real na loja demo, com possível baixa no estoque.</label><p><button id="real-order-send" type="button" disabled>Criar pedido real na demo</button></p><p><a href="/api/integrations/nuvemshop/official/setup">Conectar loja oficial</a></p><p><a href="/admin.html">Voltar ao painel</a></p></main><script src="/nuvemshop-demo.js" defer></script></html>`));
  app.get(base+"/status",admin,needConfig,async(req,res)=>{
    const record=await col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain},{projection:{storeId:1,connectedAt:1}});
    res.json({connected:Boolean(record),storeId:record?.storeId??null,connectedAt:record?.connectedAt??null});
  });
  app.get(base+"/catalog-test",admin,needConfig,limit(12),async(req,res)=>{
    const record=await col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain});
    if(!record)return res.status(409).json({error:"Conecte a loja demo primeiro."});
    try{
      const products=await readDemoSample(config,record,fetchImpl);
      return res.json({ok:true,storeId:record.storeId,products});
    }catch{
      return res.status(502).json({error:"Não foi possível consultar os produtos. Verifique a autorização da loja demo."});
    }
  });
  app.post(base+"/demo-import",admin,needConfig,limit(6),async(req,res)=>{
    const record=await col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain});
    if(!record)return res.status(409).json({error:"Conecte a loja demo primeiro."});
    try{
      const products=await readDemoSample(config,record,fetchImpl);
      const stats=await upsertDemoSample({config,record,products,col});
      return res.json({ok:true,collection:"nuvemshopDemoCatalog",...stats});
    }catch{
      return res.status(502).json({error:"Importação não concluída. Tente novamente e confira a conexão."});
    }
  });
  app.post(base+"/start",admin,needConfig,limit(8),async(req,res)=>{
    if(!req.sid)return res.status(403).json({error:"Sessão inválida."});
    const state=randomBytes(32).toString("hex");
    await col("oauthFlows").insertOne({_id:digest(state),provider:"nuvemshop-demo",sid:req.sid,clientId:config.clientId,domain:config.domain,expires:new Date(Date.now()+600000)});
    const url=new URL(OAUTH+"/apps/"+config.clientId+"/authorize");
    url.searchParams.set("state",state);
    res.json({url:url.href});
  });
  app.get(base+"/callback",admin,limit(12),async(req,res)=>{
    res.set("Referrer-Policy","no-referrer");
    let kind="demo";
    const finish=status=>res.redirect(303,base+(kind==="official"?"/official/setup":"/setup")+"?result="+status);
    if(!req.sid||!stateOk(req.query.state))return finish("invalid");
    try {
      const allowed=[config&&{provider:"nuvemshop-demo",clientId:config.clientId,domain:config.domain},
        official&&{provider:"nuvemshop-official",clientId:official.clientId,domain:official.domain}].filter(Boolean);
      if(!allowed.length)return finish("invalid");
      const flow=await col("oauthFlows").findOneAndDelete({_id:digest(req.query.state),sid:req.sid,expires:{$gt:new Date()},$or:allowed});
      if(!flow)return finish("invalid");
      kind=flow.provider==="nuvemshop-official"?"official":"demo";
      const target=kind==="official"?official:config;
      if(!target||flow.domain!==target.domain||flow.clientId!==target.clientId||!validToken(req.query.code)||req.query.error)return finish("invalid");
      const result=await authorizeDemo(target,req.query.code,fetchImpl);
      const other=await col("nuvemshopInstallations").findOne({clientId:target.clientId,storeId:result.storeId,kind:{$ne:kind}});
      if(other)return finish("failed");
      const sealed=kind==="official"?sealOfficialToken(target,result.storeId,result.accessToken):sealDemoToken(target,result.storeId,result.accessToken);
      await col("nuvemshopInstallations").updateOne({_id:kind+":"+target.clientId+":"+result.storeId},{$set:{kind,clientId:target.clientId,domain:target.domain,storeId:result.storeId,scope:result.scope,sealed,connectedAt:new Date()}},{upsert:true,writeConcern:{w:"majority"}});
      return finish("connected");
    }catch{return finish("failed");}
  });
}
