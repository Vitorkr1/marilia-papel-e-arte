import test from "node:test";
import assert from "node:assert/strict";
import { demoConfig,officialConfig,sealDemoToken,sealOfficialToken,openDemoToken,openOfficialToken,registerDemoOAuth } from "./nuvemshop-demo.mjs";
import {createSyncEngine,pageOperations,syncNamespace} from "./nuvemshop-full-sync.mjs";
const env={NUVEMSHOP_CLIENT_ID:"59662",NUVEMSHOP_CLIENT_SECRET:"test-secret",NUVEMSHOP_DEMO_DOMAIN:"demo.lojavirtualnuvem.com.br",NUVEMSHOP_OFFICIAL_DOMAIN:"mariliapapelearte.lojavirtualnuvem.com.br",NUVEMSHOP_USER_AGENT:"Test"};
const demo=demoConfig(env),official=officialConfig(env);
const record={kind:"official",clientId:official.clientId,domain:official.domain,storeId:"12"};
test("domínio oficial explícito e diferente do demo",()=>{
  assert.equal(official.domain,env.NUVEMSHOP_OFFICIAL_DOMAIN);
  assert.equal(officialConfig({...env,NUVEMSHOP_OFFICIAL_DOMAIN:env.NUVEMSHOP_DEMO_DOMAIN}),null);
  assert.equal(officialConfig({...env,NUVEMSHOP_OFFICIAL_DOMAIN:"evil.test"}),null);
});
test("token oficial cifrado não abre no contexto demo",()=>{
  const sealed=sealOfficialToken(official,"12","secret");
  assert.equal(openOfficialToken(official,{...record,sealed}),"secret");
  assert.throws(()=>openDemoToken(official,{...record,kind:"demo",sealed}));
  assert.throws(()=>openOfficialToken(official,{...record,sealed:sealDemoToken(official,"12","secret")}));
});
test("namespace oficial independente e automação bloqueada",async()=>{
  assert.equal(syncNamespace(official).jobs,"nuvemshopOfficialSyncJobs");
  assert.equal(syncNamespace(official).catalog,"nuvemshopOfficialCatalog");
  const ops=pageOperations({config:official,record,job:{runId:"run",page:1},products:[{productId:"22"}],now:new Date()});
  assert.equal(ops[0].updateOne.filter._id,"official:59662:12:22");
  assert.equal(ops[0].updateOne.update.$set.source,"nuvemshop-official");
  const engine=createSyncEngine({config:official,col:name=>({findOne:async filter=>{
    assert.equal(name,"nuvemshopInstallations");assert.equal(filter.kind,"official");return record;
  }}),openToken:openOfficialToken});
  assert.equal(await engine.installation(),record);
  await assert.rejects(engine.setAuto(record,true),/não autorizada/);
  await assert.rejects(engine.start(record,true),/não autorizada/);
  await assert.rejects(engine.step({...record,kind:"demo"}),/incompatível/);
});
test("callback compartilhado encaminha a autorização oficial pela sessão e domínio, sem trocar a demo",async()=>{
  const routes=new Map(),app={get:(p,...h)=>routes.set("GET "+p,h.at(-1)),post:(p,...h)=>routes.set("POST "+p,h.at(-1))};
  let written,filter;
  const col=name=>{
    if(name==="oauthFlows")return {findOneAndDelete:async f=>{filter=f;return {provider:"nuvemshop-official",clientId:official.clientId,domain:official.domain};}};
    assert.equal(name,"nuvemshopInstallations");return {findOne:async()=>null,updateOne:async(f,u)=>{written={f,u};}};
  };
  const fetchImpl=async(url,opts)=>opts.method==="POST"?Response.json({user_id:12,token_type:"bearer",scope:"read_products",access_token:"fake"}):Response.json({id:12,original_domain:official.domain});
  registerDemoOAuth(app,{col,admin:()=>{},limit:()=>()=>{},config:demo,official,fetchImpl});
  let location;
  await routes.get("GET /api/integrations/nuvemshop/callback")({sid:"admin-session",query:{state:"a".repeat(64),code:"once"}},{set:()=>{},redirect:(code,url)=>{assert.equal(code,303);location=url;}});
  assert.equal(filter.sid,"admin-session");assert.equal(filter.$or.length,2);
  assert.equal(location,"/api/integrations/nuvemshop/official/setup?result=connected");
  assert.equal(written.f._id,"official:59662:12");
  assert.equal(openOfficialToken(official,written.u.$set),"fake");
});
