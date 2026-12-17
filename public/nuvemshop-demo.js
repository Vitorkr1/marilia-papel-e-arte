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
