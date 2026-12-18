// Official store connection and read-only staging. No order, payment or stock writes.
import { createHash, randomBytes } from "node:crypto";
import { createSyncEngine, readSavedDemoCatalog } from "./nuvemshop-full-sync.mjs";
const base="/api/integrations/nuvemshop/official";

export function registerOfficialRoutes(app,{col,admin,limit,config,fetchImpl,openToken}){
  const need=(req,res,next)=>config?next():res.status(503).json({error:"Domínio oficial ainda não configurado."});
  const engine=config?createSyncEngine({col,config,fetchImpl,openToken}):null;
  const active=async(req,res,next)=>{
    const record=await engine.installation();
    if(!record)return res.status(409).json({error:"Autorize a loja oficial primeiro."});
    req.officialRecord=record;next();
  };
  app.get(base+"/setup",admin,(req,res)=>res.type("html").send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nuvemshop oficial</title><main><h1>Marília Papel e Arte — integração oficial</h1><p>Ambiente comercial isolado da demo. Nesta etapa, somente leitura de produtos; não cria pedidos, não altera estoque e não publica produtos no site.</p><p id="official-status" role="status">Verificando conexão...</p><button id="official-connect" disabled>Autorizar loja oficial</button><hr><h2>Importação para conferência</h2><p>Inicie após a equipe da Velo confirmar a sincronização de mercadorias. O catálogo ficará separado no MongoDB; vendas e automação permanecem bloqueadas.</p><label><input id="official-confirm" type="checkbox"> A Velo confirmou a importação das mercadorias na Nuvemshop.</label><p><button id="official-import" disabled>Importar catálogo oficial</button></p><p id="official-progress" role="status"></p><button id="official-saved" disabled>Conferir amostra gravada</button><pre id="official-result" aria-live="polite"></pre><p><a href="/api/integrations/nuvemshop/setup">Voltar à loja demo</a></p><p><a href="/admin.html">Voltar ao painel</a></p></main><script src="/nuvemshop-official.js" defer></script></html>`));
  app.get(base+"/status",admin,need,limit(120),async(req,res)=>{
    const record=await engine.installation();
    res.json({domain:config.domain,connected:Boolean(record),storeId:record?.storeId??null,job:record?await engine.status(record):null});
  });
  app.post(base+"/start",admin,need,limit(8),async(req,res)=>{
    if(!req.sid)return res.status(403).json({error:"Sessão inválida."});
    const state=randomBytes(32).toString("hex");
    await col("oauthFlows").insertOne({_id:createHash("sha256").update(state).digest("hex"),provider:"nuvemshop-official",
      sid:req.sid,clientId:config.clientId,domain:config.domain,expires:new Date(Date.now()+600000)});
    const url=new URL("https://www.nuvemshop.com.br/apps/"+config.clientId+"/authorize");
    url.searchParams.set("state",state);
    res.json({url:url.href});
  });
  app.post(base+"/sync-start",admin,need,limit(12),active,async(req,res)=>{
    if(req.body?.confirmed!==true)return res.status(400).json({error:"Confirme a integração da Velo."});
    res.json(await engine.start(req.officialRecord));
  });
  app.post(base+"/sync-step",admin,need,limit(500),active,async(req,res)=>{
    const result=await engine.step(req.officialRecord);
    res.status(result.retrying?502:200).json(result);
  });
  app.get(base+"/saved-catalog",admin,need,limit(30),active,async(req,res)=>{
    res.json(await readSavedDemoCatalog({col,config,record:req.officialRecord}));
  });
}
