import { createCipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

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

export function sealDemoToken(config, storeId, accessToken) {
  const salt=randomBytes(32), iv=randomBytes(12);
  const key=hkdfSync("sha256",config.secret,salt,"cria-tech/nuvemshop/demo-token/v1",32);
  const cipher=createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from([config.clientId,storeId,config.domain].join(":")));
  const ciphertext=Buffer.concat([cipher.update(accessToken,"utf8"),cipher.final()]);
  return {version:1,salt:salt.toString("base64"),iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")};
}

export function registerDemoOAuth(app,{col,admin,limit,config=demoConfig(),fetchImpl=fetch}) {
  const base="/api/integrations/nuvemshop";
  const needConfig=(req,res,next)=>config?next():res.status(503).json({error:"Integração demo não configurada."});
  app.get(base+"/setup",admin,(req,res)=>res.type("html").send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Integração Nuvemshop</title><main><h1>Integração Nuvemshop — teste</h1><p>Autorização exclusiva da loja demo, somente leitura. Nenhum pedido ou estoque será alterado.</p><p id="status" role="status">Verificando conexão...</p><button id="connect" type="button" disabled>Conectar loja demo</button><p><a href="/admin.html">Voltar ao painel</a></p></main><script src="/nuvemshop-demo.js" defer></script></html>`));
  app.get(base+"/status",admin,needConfig,async(req,res)=>{
    const record=await col("nuvemshopInstallations").findOne({kind:"demo",clientId:config.clientId,domain:config.domain},{projection:{storeId:1,connectedAt:1}});
    res.json({connected:Boolean(record),storeId:record?.storeId??null,connectedAt:record?.connectedAt??null});
  });
  app.post(base+"/start",admin,needConfig,limit(8),async(req,res)=>{
    if(!req.sid)return res.status(403).json({error:"Sessão inválida."});
    const state=randomBytes(32).toString("hex");
    await col("oauthFlows").insertOne({_id:digest(state),provider:"nuvemshop-demo",sid:req.sid,clientId:config.clientId,domain:config.domain,expires:new Date(Date.now()+600000)});
    const url=new URL(OAUTH+"/apps/"+config.clientId+"/authorize");
    url.searchParams.set("state",state);
    res.json({url:url.href});
  });
  app.get(base+"/callback",admin,needConfig,limit(12),async(req,res)=>{
    res.set("Referrer-Policy","no-referrer");
    const finish=status=>res.redirect(303,base+"/setup?result="+status);
    if(!req.sid||!stateOk(req.query.state))return finish("invalid");
    try {
      const flow=await col("oauthFlows").findOneAndDelete({_id:digest(req.query.state),provider:"nuvemshop-demo",sid:req.sid,clientId:config.clientId,domain:config.domain,expires:{$gt:new Date()}});
      if(!flow||!validToken(req.query.code)||req.query.error)return finish("invalid");
      const result=await authorizeDemo(config,req.query.code,fetchImpl);
      const sealed=sealDemoToken(config,result.storeId,result.accessToken);
      await col("nuvemshopInstallations").updateOne({_id:"demo:"+config.clientId+":"+result.storeId},{$set:{kind:"demo",clientId:config.clientId,domain:config.domain,storeId:result.storeId,scope:result.scope,sealed,connectedAt:new Date()}},{upsert:true,writeConcern:{w:"majority"}});
      return finish("connected");
    }catch{
      // Neither OAuth code nor token nor API body is logged or sent to the client.
      return finish("failed");
    }
  });
}
