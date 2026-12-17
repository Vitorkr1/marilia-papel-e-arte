import test from "node:test";
import assert from "node:assert/strict";
import { normalizeProduct, readPage, pageOperations, registerFullSync, autoTick, readSavedDemoCatalog, AUTO_INTERVAL_MS, PAGE_SIZE } from "./nuvemshop-full-sync.mjs";

const config={clientId:"59662",domain:"demo.lojavirtualnuvem.com.br",userAgent:"test (test@example.com)"};
const record={kind:"demo",storeId:"8646235",clientId:config.clientId,domain:config.domain};
const product=i=>({id:i,name:{pt:"Caderno "+i},description:{pt:"Descrição"},published:true,
  images:[{id:2,src:"https://cdn.example.com/image.jpg"},{id:3,src:"javascript:alert(1)"}],
  categories:[{id:4,name:{pt:"Papelaria"}}],variants:[{id:i+100000,sku:"SKU-"+i,price:"122.00",promotional_price:"113.00",stock:70,stock_management:true}]});

test("normaliza campos, ignora URL insegura e conserva centavos",()=>{
  const p=normalizeProduct(product(1));
  assert.equal(p.variants[0].priceCents,12200);
  assert.equal(p.variants[0].promotionalPriceCents,11300);
  assert.equal(p.variants[0].stock,70);
  assert.equal(p.categories[0].name,"Papelaria");
  assert.equal(p.images.length,1);
  assert.throws(()=>normalizeProduct({...product(1),id:0}));
  assert.throws(()=>normalizeProduct({...product(1),variants:[{id:2,price:"NaN"}]}));
});

test("10.050 produtos são lidos em páginas limitadas e IDs persistentes",async()=>{
  const n=10050, seen=new Map(); let pages=0, count=0;
  const fetchImpl=async(url,options)=>{
    assert.equal(options.method,"GET");
    assert.equal(url.hostname,"api.nuvemshop.com.br");
    assert.equal(options.redirect,"error");
    const page=Number(url.searchParams.get("page"));
    assert.equal(Number(url.searchParams.get("per_page")),PAGE_SIZE);
    return new Response(JSON.stringify(Array.from({length:Math.min(PAGE_SIZE,n-(page-1)*PAGE_SIZE)},(_,i)=>product((page-1)*PAGE_SIZE+i+1))),{headers:{"x-total-count":String(n)}});
  };
  for(let page=1;;page++){
    const r=await readPage({config,record,token:"test",page,fetchImpl});
    const args={config,record,job:{runId:"run",page},products:r.products,now:new Date()};
    for(const batch of [pageOperations(args),pageOperations(args)]) {
      for(const op of batch) seen.set(op.updateOne.filter._id,op.updateOne.update.$set);
    }
    pages++;count+=r.products.length;
    if(!r.more)break;
  }
  assert.equal(pages,101);assert.equal(count,n);assert.equal(seen.size,n);
});

test("trata falha de leitura e duplicações",async()=>{
  const args={config,record,token:"test",page:1};
  await assert.rejects(readPage({...args,fetchImpl:async()=>new Response("",{status:429})}));
  await assert.rejects(readPage({...args,fetchImpl:async()=>new Response(JSON.stringify([product(1),product(1)]))}));
});

test("checkpoint só avança depois da gravação; retoma sem duplicar",async()=>{
  const routes=new Map(), app={get:(p,...h)=>routes.set("GET "+p,h.at(-1)),post:(p,...h)=>routes.set("POST "+p,h.at(-1))};
  let job=null, failWrite=true; const saved=new Map();
  const apply=(update)=>{
    for(const [k,v] of Object.entries(update.$set??{})) job[k]=v;
    for(const [k,v] of Object.entries(update.$inc??{})) job[k]+=v;
    for(const k of Object.keys(update.$unset??{})) delete job[k];
    return {...job};
  };
  const db={nuvemshopDemoSyncJobs:{
      findOne:async()=>job,
      findOneAndUpdate:async(filter,update)=>{
        if(filter.state?.$ne==="running" && job?.state==="running") throw Object.assign(Error(),{code:11000});
        if(filter.state==="running" && (job?.state!=="running"||job.leaseUntil>filter.leaseUntil.$lte))return null;
        if(filter.lock && job.lock!==filter.lock)return null;
        job??={_id:filter._id};return apply(update);
      },updateOne:async(filter,update)=>{assert.equal(filter.lock,job.lock);apply(update);}
    },nuvemshopDemoFullCatalog:{
      findOne:async()=>null,
      bulkWrite:async ops=>{
        for(const op of ops)saved.set(op.updateOne.filter._id,op.updateOne.update.$set);
        if(failWrite)throw Error("simulação de falha após escrita");
      }
    }};
  registerFullSync(app,{col:n=>db[n],admin:()=>{},needConfig:()=>{},limit:()=>()=>{},config,
    openToken:()=>"test",fetchImpl:async()=>new Response(JSON.stringify([product(1)]),{headers:{"x-total-count":"1"}})});
  const call=async(path)=>{
    let response,status=200;const res={status(v){status=v;return this;},json(v){response=v;return this;}};
    await routes.get("POST /api/integrations/nuvemshop/"+path)({demoRecord:record},res);
    return {status,response};
  };
  const start=await call("sync-start");assert.equal(start.response.page,1);
  const failure=await call("sync-step");assert.equal(failure.status,502);assert.equal(job.page,1);assert.equal(job.products,0);
  job.leaseUntil=new Date(0);failWrite=false;
  const retry=await call("sync-start");assert.equal(retry.response.page,1);
  const result=await call("sync-step");assert.equal(result.response.state,"done");assert.equal(result.response.products,1);assert.equal(saved.size,1);
});

test("agendamento respeita ativação, horário e retomada sem navegador",async()=>{
  let j={state:"done",autoEnabled:false,nextAutoAt:new Date(0)},starts=0,steps=0;
  const engine={installation:async()=>record,status:async()=>j,
    start:async(r,automatic)=>{assert.equal(r,record);assert.equal(automatic,true);starts++;j={...j,state:"running"};return j;},
    step:async()=>{steps++;return {...j,busy:false};}};
  const now=new Date(1000000);
  assert.equal(await autoTick(engine,now),false);assert.equal(starts,0);
  j={...j,autoEnabled:true,nextAutoAt:new Date(now.getTime()+AUTO_INTERVAL_MS)};
  assert.equal(await autoTick(engine,now),false);assert.equal(steps,0);
  j={...j,nextAutoAt:now};
  assert.equal(await autoTick(engine,now),true);assert.equal(starts,1);assert.equal(steps,1);
  assert.equal(await autoTick(engine,now),true);assert.equal(starts,1);assert.equal(steps,2);
  j.autoEnabled=false;
  assert.equal(await autoTick(engine,now),false);assert.equal(steps,2);
});

test("worker não avança quando o lease está ocupado ou há falha",async()=>{
  const engine={installation:async()=>record,status:async()=>({state:"running",autoEnabled:true}),
    step:async()=>({state:"running",busy:true})};
  assert.equal(await autoTick(engine),false);
  engine.step=async()=>({state:"running",retrying:true});
  assert.equal(await autoTick(engine),false);
  engine.installation=async()=>null;
  engine.step=async()=>assert.fail("não acessa loja desconectada");
  assert.equal(await autoTick(engine),false);
});

test("consulta somente produtos da última execução concluída no MongoDB demo",async()=>{
  const done={state:"done",runId:"complete",lastCompletedAt:new Date(),lastCompletedTrigger:"automatic",products:1,variants:1};
  const col=name=>{
    if(name==="nuvemshopDemoSyncJobs")return {findOne:async filter=>{
      assert.equal(filter._id,"demo:59662:8646235");return done;
    }};
    assert.equal(name,"nuvemshopDemoFullCatalog");
    return {find:(filter,opts)=>{
      assert.deepEqual(filter,{source:"nuvemshop-demo",clientId:"59662",storeId:"8646235",lastSeenRun:"complete"});
      assert.equal(opts.projection.variants.$slice,30);
      return {sort:()=>({limit:n=>{assert.equal(n,20);return {toArray:async()=>[{...normalizeProduct(product(1)),syncedAt:done.lastCompletedAt}]};}})};
    }};
  };
  const r=await readSavedDemoCatalog({col,config,record});
  assert.equal(r.ready,true);assert.equal(r.source,"mongodb");assert.equal(r.trigger,"automatic");
  assert.equal(r.products[0].variants[0].stock,70);assert.equal(r.products[0].variants[0].priceCents,12200);
});

test("não apresenta catálogo parcialmente atualizado como concluído",async()=>{
  const col=name=>{assert.equal(name,"nuvemshopDemoSyncJobs");return {findOne:async()=>({state:"running",runId:"new"})}};
  assert.deepEqual(await readSavedDemoCatalog({col,config,record}),{ready:false,state:"running"});
  let reads=0;
  const racing=name=>name==="nuvemshopDemoSyncJobs"?{findOne:async()=>++reads===1?{state:"done",runId:"old"}:{state:"running",runId:"new"}}:
    {find:()=>({sort:()=>({limit:()=>({toArray:async()=>[]})})})};
  assert.deepEqual(await readSavedDemoCatalog({col:racing,config,record}),{ready:false,state:"running"});
});
