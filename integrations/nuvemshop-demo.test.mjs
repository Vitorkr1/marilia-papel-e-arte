import test from "node:test";
import assert from "node:assert/strict";
import {createDecipheriv,hkdfSync} from "node:crypto";
import {demoConfig,authorizeDemo,sealDemoToken,openDemoToken,readDemoSample,upsertDemoSample} from "./nuvemshop-demo.mjs";
const config=demoConfig({NUVEMSHOP_CLIENT_ID:"59662",NUVEMSHOP_CLIENT_SECRET:"test-secret",NUVEMSHOP_DEMO_DOMAIN:"demo.lojavirtualnuvem.com.br",NUVEMSHOP_USER_AGENT:"Cria Tech (test@example.test)"});
const token={user_id:12,token_type:"bearer",scope:"read_products",access_token:"fake-token"};
function mock(domain=config.domain,patch={}){
  let n=0;
  return async(url,options)=>{
    if(n++===0){assert.equal(options.method,"POST");assert.equal(options.redirect,"error");return Response.json({...token,...patch});}
    assert.equal(url,"https://api.nuvemshop.com.br/2025-03/12/store?fields=id,original_domain");
    assert.equal(options.headers.Authorization,"Bearer fake-token");
    return Response.json({id:12,original_domain:domain});
  };
}
test("aceita apenas domínio de demo exato verificado pela API",async()=>{
  assert.equal((await authorizeDemo(config,"once",mock())).storeId,"12");
  await assert.rejects(authorizeDemo(config,"once",mock("wrong.lojavirtualnuvem.com.br")),/diferente/);
  await assert.rejects(authorizeDemo(config,"once",mock(config.domain,{scope:"read_orders"})),/Permissões/);
});
test("cifra token com AES-GCM e AAD por instalação",()=>{
  const encrypted=sealDemoToken(config,"12","fake-token");
  assert.notEqual(encrypted.ciphertext,"fake-token");
  const key=hkdfSync("sha256",config.secret,Buffer.from(encrypted.salt,"base64"),"cria-tech/nuvemshop/demo-token/v1",32);
  const decipher=createDecipheriv("aes-256-gcm",key,Buffer.from(encrypted.iv,"base64"));
  decipher.setAAD(Buffer.from([config.clientId,"12",config.domain].join(":")));
  decipher.setAuthTag(Buffer.from(encrypted.tag,"base64"));
  assert.equal(Buffer.concat([decipher.update(Buffer.from(encrypted.ciphertext,"base64")),decipher.final()]).toString(),"fake-token");
});
test("configuração ausente ou domínio externo mantém etapa desativada",()=>{
  assert.equal(demoConfig({}),null);
  assert.equal(demoConfig({NUVEMSHOP_CLIENT_ID:"1",NUVEMSHOP_CLIENT_SECRET:"secret",NUVEMSHOP_DEMO_DOMAIN:"evil.test",NUVEMSHOP_USER_AGENT:"test"}),null);
});
test("recupera token cifrado apenas da instalação correta e consulta catálogo sem escrever",async()=>{
  const record={kind:"demo",clientId:config.clientId,domain:config.domain,storeId:"12",sealed:sealDemoToken(config,"12","fake-token")};
  assert.equal(openDemoToken(config,record),"fake-token");
  assert.throws(()=>openDemoToken(config,{...record,storeId:"13"}));
  const products=await readDemoSample(config,record,async(url,opts)=>{
    assert.equal(url.pathname,"/2025-03/12/products");
    assert.equal(url.searchParams.get("per_page"),"5");
    assert.equal(opts.method,"GET");
    assert.equal(opts.headers.Authorization,"Bearer fake-token");
    return Response.json([{id:1,name:{pt:"Caderno"},variants:[{id:2,sku:"TESTE-01",price:"9.90",stock:10,stock_management:true}]}]);
  });
  assert.equal(products[0].name,"Caderno");
  assert.equal(products[0].variants[0].stock,10);
  assert.equal(JSON.stringify(products).includes("fake-token"),false);
});
test("importa amostra de forma idempotente em coleção isolada e preserva promoção",async()=>{
  const record={kind:"demo",clientId:config.clientId,domain:config.domain,storeId:"12"};
  const stored=new Map();
  const col=name=>({bulkWrite:async operations=>{
    assert.equal(name,"nuvemshopDemoCatalog");
    let upsertedCount=0,matchedCount=0;
    for(const {updateOne:op} of operations){
      const existing=stored.get(op.filter._id);
      if(existing)matchedCount++;else upsertedCount++;
      stored.set(op.filter._id,{...(existing??op.update.$setOnInsert),...op.update.$set});
      assert.ok(op.upsert);
    }
    return {upsertedCount,matchedCount,modifiedCount:matchedCount};
  }});
  const products=[{id:"1",name:"Caderno",variants:[{id:"2",sku:"teste",price:"122.00",promotionalPrice:"113.00",stock:77,stockManagement:true}]}];
  assert.equal((await upsertDemoSample({config,record,products,col})).inserted,1);
  products[0].variants[0].stock=70;
  assert.equal((await upsertDemoSample({config,record,products,col})).matched,1);
  assert.equal(stored.size,1);
  const saved=[...stored.values()][0];
  assert.equal(saved.stock,70);
  assert.equal(saved.priceCents,12200);
  assert.equal(saved.promotionalPriceCents,11300);
  await assert.rejects(upsertDemoSample({config,record:{...record,kind:"production"},products,col}));
});
