"use strict";
const base="/api/integrations/nuvemshop/official";
const el=id=>document.getElementById(id);
const statusEl=el("official-status"),connect=el("official-connect"),confirmation=el("official-confirm"),importButton=el("official-import"),progress=el("official-progress"),saved=el("official-saved"),resultEl=el("official-result");
let connected=false,busy=false;
const oauthResult=new URLSearchParams(location.search).get("result");
if(oauthResult)history.replaceState(null,"",location.pathname);
async function request(path,body){
  const r=await fetch(base+path,body===undefined?{cache:"no-store"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const d=await r.json();if(!r.ok)throw Error(d.error||"Operação indisponível.");return d;
}
function buttons(){connect.disabled=busy;importButton.disabled=!connected||busy||!confirmation.checked;saved.disabled=!connected||busy;}
function showJob(j){
  if(!j||j.state==="idle"){progress.textContent="Nenhuma importação iniciada.";return;}
  progress.textContent=(j.state==="done"?"Concluído":j.state==="incomplete"?"Catálogo mudou; inicie novamente":"Progresso salvo")+": "+j.products+" produto(s), "+j.variants+" variante(s).";
  importButton.textContent=j.state==="running"?"Continuar importação":"Importar catálogo oficial";
}
confirmation.addEventListener("change",buttons);
async function load(){
  try{const d=await request("/status");connected=d.connected;statusEl.textContent=(connected?"Loja oficial conectada (ID "+d.storeId+").":"Loja oficial ainda não conectada.")+" Domínio: "+d.domain+(oauthResult==="failed"||oauthResult==="invalid"?" — Autorização não concluída. Verifique a loja selecionada.":"");connect.textContent=connected?"Reconectar loja oficial":"Autorizar loja oficial";showJob(d.job);buttons();}
  catch(e){statusEl.textContent=e.message;connect.disabled=true;}
}
connect.addEventListener("click",async()=>{busy=true;buttons();try{const d=await request("/start",{});const url=new URL(d.url);if(url.origin!=="https://www.nuvemshop.com.br")throw Error();location.assign(url.href);}catch{statusEl.textContent="Não foi possível iniciar a autorização.";busy=false;buttons();}});
importButton.addEventListener("click",async()=>{
  if(!confirmation.checked||!connected||busy)return;busy=true;buttons();
  try{let j=await request("/sync-start",{confirmed:true});showJob(j);while(j.state==="running"){await new Promise(r=>setTimeout(r,j.busy?2000:800));j=await request("/sync-step",{});showJob(j);}}
  catch(e){progress.textContent=e.message+" A importação pode ser retomada.";}finally{busy=false;buttons();}
});
saved.addEventListener("click",async()=>{
  saved.disabled=true;
  try{const d=await request("/saved-catalog");resultEl.textContent=d.ready?JSON.stringify({total:d.totalProducts,variantes:d.totalVariants,produtos:d.products},null,2):"Aguarde a conclusão da importação.";}catch(e){resultEl.textContent=e.message;}finally{buttons();}
});
load();
