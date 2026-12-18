"use strict";
const statusEl=document.getElementById("status"), connect=document.getElementById("connect");
const base="/api/integrations/nuvemshop";
const testButton=document.getElementById("catalog-test"), catalogResult=document.getElementById("catalog-result");
const importButton=document.getElementById("import-demo"),importResult=document.getElementById("import-result");
const result=new URLSearchParams(location.search).get("result");
if(result) history.replaceState(null,"",location.pathname);
async function check(){
  try{
    const response=await fetch(base+"/status",{cache:"no-store"});
    if(!response.ok)throw Error();
    const data=await response.json();
    statusEl.textContent=data.connected?"Loja demo conectada (ID "+data.storeId+").":(result==="failed"||result==="invalid"?"Autorização não concluída. Tente novamente.":"Loja demo ainda não conectada.");
    connect.disabled=false;
    testButton.disabled=!data.connected;
    importButton.disabled=!data.connected;
    connect.textContent=data.connected?"Reconectar loja demo":"Conectar loja demo";
  }catch{statusEl.textContent="Integração indisponível. Confira a sessão e a configuração do servidor.";}
}
connect.addEventListener("click",async()=>{
  connect.disabled=true;
  try{
    const response=await fetch(base+"/start",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    if(!response.ok)throw Error();
    const data=await response.json(),url=new URL(data.url);
    if(url.origin!=="https://www.nuvemshop.com.br")throw Error();
    location.assign(url.href);
  }catch{statusEl.textContent="Não foi possível iniciar a autorização.";connect.disabled=false;}
});
testButton.addEventListener("click",async()=>{
  testButton.disabled=true;
  catalogResult.textContent="Consultando catálogo da loja demo...";
  try{
    const response=await fetch(base+"/catalog-test",{cache:"no-store"});
    const data=await response.json();
    if(!response.ok||!data.ok)throw Error();
    catalogResult.textContent=data.products.length?JSON.stringify(data.products,null,2):"Leitura concluída. Nenhum produto cadastrado.";
  }catch{catalogResult.textContent="Falha na leitura. Confira a autorização da loja e tente novamente.";}
  finally{testButton.disabled=false;}
});
importButton.addEventListener("click",async()=>{
  importButton.disabled=true;
  importResult.textContent="Importando amostra para a coleção de testes...";
  try{
    const response=await fetch(base+"/demo-import",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    const data=await response.json();
    if(!response.ok||!data.ok)throw Error();
    importResult.textContent=data.products+" produto(s), "+data.variants+" variante(s). Novos: "+data.inserted+". Existentes: "+data.matched+". Salvos na coleção de testes.";
  }catch{importResult.textContent="Falha na importação. Confira a conexão e tente novamente.";}
  finally{importButton.disabled=false;}
});
check();


const syncButton = document.getElementById("sync-full"), syncProgress = document.getElementById("sync-progress");
function showSync(j) {
  const count = (j.products ?? 0) + " produto(s), " + (j.variants ?? 0) + " variante(s)";
  const expected = j.expected == null ? "" : " de " + j.expected + " produtos previstos";
  syncProgress.textContent = j.state === "idle" ? "Nenhuma sincronização completa iniciada." :
    j.state === "done" ? "Concluído: " + count + ". Salvos no catálogo de testes." :
    j.state === "incomplete" ? "Catálogo alterado durante a leitura. Inicie novamente." :
    "Progresso salvo: " + count + expected + ". Próxima página: " + j.page + ".";
  syncButton.textContent = j.state === "running" ? "Continuar sincronização" : "Sincronizar catálogo completo";
}
async function syncRequest(path, post = false) {
  const response = await fetch(base+path,post?{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}:{cache:"no-store"});
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Falha na sincronização.");
  return data;
}
async function loadSync() {
  try { showSync(await syncRequest("/sync-status")); syncButton.disabled=false; }
  catch { syncProgress.textContent="Conecte a loja demo e recarregue esta página."; }
}
syncButton.addEventListener("click",async()=>{
  syncButton.disabled=true;
  testButton.disabled=true; importButton.disabled=true; connect.disabled=true;
  try {
    let j = await syncRequest("/sync-start",true);
    showSync(j);
    while(j.state === "running") {
      await new Promise(resolve=>setTimeout(resolve,j.busy?2000:800));
      j=await syncRequest("/sync-step",true);
      showSync(j);
    }
  } catch(e){ syncProgress.textContent=e.message+" Clique em continuar para retomar."; syncButton.textContent="Continuar sincronização"; }
  finally { syncButton.disabled=false; testButton.disabled=false; importButton.disabled=false; connect.disabled=false; }
});
loadSync();

const autoButton=document.getElementById("sync-auto"), autoStatus=document.getElementById("auto-status");
let autoEnabled=false, autoBusy=false;
const formatTime=value=>value?new Date(value).toLocaleString("pt-BR"):"—";
function showAuto(j) {
  autoEnabled=j.autoEnabled===true;
  autoButton.textContent=autoEnabled?"Desativar sincronização automática":"Ativar sincronização automática";
  autoButton.disabled=autoBusy;
  autoStatus.textContent=(autoEnabled?"Ativada":"Desativada")+". Última conclusão: "+formatTime(j.lastCompletedAt)+
    (autoEnabled&&j.state==="running"?". Importação em andamento.":autoEnabled?". Próxima execução prevista: "+formatTime(j.nextAutoAt)+".":".")+
    (j.failures?" Aguardando nova tentativa após falha.":"");
}
async function refreshAuto() {
  try {
    const j=await syncRequest("/sync-status");
    showAuto(j);
    if(!syncButton.disabled)showSync(j);
  } catch { autoStatus.textContent="Não foi possível consultar a sincronização automática."; }
}
autoButton.addEventListener("click",async()=>{
  autoBusy=true;autoButton.disabled=true;
  try {
    const r=await fetch(base+"/sync-auto",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({enabled:!autoEnabled})});
    if(!r.ok)throw Error();
    showAuto(await r.json());
  }catch{autoStatus.textContent="Não foi possível alterar a configuração.";}
  finally{autoBusy=false;autoButton.disabled=false;}
});
refreshAuto();
setInterval(()=>{if(!document.hidden&&!autoBusy)refreshAuto();},15000);

const savedButton=document.getElementById("saved-catalog"), savedResult=document.getElementById("saved-result");
const money=cents=>Number.isSafeInteger(cents)?(cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}):"—";
savedButton.addEventListener("click",async()=>{
  savedButton.disabled=true;
  savedResult.textContent="Consultando exclusivamente o banco de testes...";
  try {
    const result=await syncRequest("/saved-catalog");
    if(!result.ready) {
      savedResult.textContent="Aguarde a conclusão da sincronização automática e consulte novamente.";
      return;
    }
    const trigger=result.trigger==="automatic"?"Automática":result.trigger==="manual"?"Manual":"Não registrado nesta execução";
    const lines=["Fonte: MongoDB (catálogo demo)","Última conclusão: "+formatTime(result.completedAt),"Tipo: "+trigger,
      "Total: "+result.totalProducts+" produto(s), "+result.totalVariants+" variante(s).",""];
    for(const p of result.products) {
      lines.push(p.name+" (ID "+p.id+")","Gravado em: "+formatTime(p.syncedAt));
      for(const v of p.variants) {
        lines.push("SKU: "+(v.sku||"—"), "Estoque salvo: "+(v.stockManagement?(v.stock??"Não informado"):"Não controlado"),
          "Preço: "+money(v.priceCents),"Preço promocional: "+money(v.promotionalPriceCents));
      }
      lines.push("");
    }
    savedResult.textContent=lines.join("\n");
  } catch { savedResult.textContent="Não foi possível consultar o banco. Confira sua sessão."; }
  finally { savedButton.disabled=false; }
});

const orderLoad=document.getElementById("order-load"),orderProduct=document.getElementById("order-product");
const orderQuantity=document.getElementById("order-quantity"),orderSimulate=document.getElementById("order-simulate");
const orderRepeat=document.getElementById("order-repeat"),orderResult=document.getElementById("order-result");
let orderOptions=[],lastOrder=null,orderBusy=false;
orderLoad.addEventListener("click",async()=>{
  orderLoad.disabled=true;orderSimulate.disabled=true;orderProduct.disabled=true;
  try {
    const data=await syncRequest("/saved-catalog");
    if(!data.ready)throw Error("Aguarde a sincronização completa.");
    orderOptions=data.products.flatMap(p=>p.variants.map(v=>({productId:p.id,variantId:v.id,label:p.name+" — "+(v.sku||v.id)+" — estoque "+(v.stock??"—")})));
    orderProduct.replaceChildren(...orderOptions.map((p,i)=>{const opt=document.createElement("option");opt.value=String(i);opt.textContent=p.label;return opt;}));
    orderProduct.disabled=!orderOptions.length;orderSimulate.disabled=!orderOptions.length;
    orderResult.textContent=orderOptions.length?"Selecione o produto e a quantidade.":"Nenhum produto disponível.";
  }catch(e){orderResult.textContent=e.message;}
  finally{orderLoad.disabled=false;}
});
async function simulateOrder(repeat=false){
  if(orderBusy)return;
  if(!repeat){
    const choice=orderOptions[Number(orderProduct.value)],quantity=Number(orderQuantity.value);
    if(!choice||!Number.isInteger(quantity)||quantity<1||quantity>1000){orderResult.textContent="Quantidade inválida.";return;}
    lastOrder={requestId:crypto.randomUUID(),items:[{productId:choice.productId,variantId:choice.variantId,quantity}]};
  }
  if(!lastOrder)return;
  orderBusy=true;orderSimulate.disabled=true;orderRepeat.disabled=true;orderLoad.disabled=true;
  try{
    const r=await fetch(base+"/simulate-order",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(lastOrder)});
    const data=await r.json();if(!r.ok)throw Error(data.error||"Falha na simulação.");
    orderResult.textContent=["SIMULAÇÃO LOCAL — nenhum pedido enviado",data.reused?"Referência reutilizada: nenhum novo registro.":"Pedido de teste salvo no MongoDB.", "Referência: "+data.reference,
      ...data.items.map(x=>x.quantity+" × "+x.name+" — "+money(x.unitPriceCents)+" (estoque consultado: "+(x.stockAtSimulation??"—")+")"),"Total: "+money(data.totalCents),
      "Pagamento: não realizado. Estoque: não alterado."].join("\n");
  }catch(e){orderResult.textContent=e.message;}
  finally{orderBusy=false;orderSimulate.disabled=!orderOptions.length;orderRepeat.disabled=!lastOrder;orderLoad.disabled=false;}
}
orderSimulate.addEventListener("click",()=>simulateOrder());
orderRepeat.addEventListener("click",()=>simulateOrder(true));

const realStatus=document.getElementById("real-order-status"),realResult=document.getElementById("real-order-result");
const realConfirm=document.getElementById("real-order-confirm"),realSend=document.getElementById("real-order-send");
let realAccess=false,realBusy=false,realRequest=null,needsReview=false;
function changeRealButton(){realSend.disabled=!realAccess||realBusy||!realConfirm.checked||needsReview;}
realConfirm.addEventListener("change",changeRealButton);
async function realHistory(){
  try{
    const r=await syncRequest("/real-demo-orders");
    realAccess=r.hasOrderAccess===true;
    needsReview=r.orders.some(x=>x.state==="sending"||x.state==="review");
    realResult.textContent=[realAccess?"Permissão para criar pedidos: autorizada.":"Falta a permissão de escrita de pedidos. Reconecte a loja após habilitar no aplicativo.",
      ...r.orders.map(x=>x.reference+" — "+x.state+(x.externalOrderId?" — Pedido Nuvemshop "+x.externalOrderId:"")+(x.statusCode?" — HTTP "+x.statusCode:"")),
      needsReview?"Existe uma tentativa sem confirmação. Confira o pedido na Nuvemshop antes de criar outro.":""].join("\n");
  }catch(e){realAccess=false;realResult.textContent=e.message;}
  changeRealButton();
}
realStatus.addEventListener("click",realHistory);
realSend.addEventListener("click",async()=>{
  if(realBusy||!realAccess||!realConfirm.checked||needsReview)return;
  const choice=orderOptions[Number(orderProduct.value)],quantity=Number(orderQuantity.value);
  if(!choice||!Number.isInteger(quantity)||quantity<1||quantity>5){realResult.textContent="Carregue o produto e informe de 1 a 5 unidades.";return;}
  if(!realRequest)realRequest={reference:crypto.randomUUID(),productId:choice.productId,variantId:choice.variantId,quantity,confirmed:true};
  realBusy=true;changeRealButton();
  try{
    const r=await fetch(base+"/real-demo-orders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(realRequest)});
    const data=await r.json();if(!r.ok)throw Error(data.error);
    realResult.textContent=data.state==="created"?"Pedido real criado na Nuvemshop: "+data.externalOrderId+" | Número: "+(data.number??"—")+". Pagamento pendente.":data.state==="rejected"?"Nuvemshop recusou o pedido (HTTP "+data.statusCode+").":"Resultado incerto; confira o histórico e a loja. Não reenvie.";
    needsReview=data.state==="review"||data.state==="sending";
    if(!needsReview)realRequest=null;
  }catch(e){realResult.textContent=e.message+" Consulte o histórico antes de tentar novamente.";needsReview=true;}
  finally{realBusy=false;realConfirm.checked=false;changeRealButton();}
});
