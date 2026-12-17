"use strict";
const statusEl=document.getElementById("status"), connect=document.getElementById("connect");
const base="/api/integrations/nuvemshop";
const result=new URLSearchParams(location.search).get("result");
if(result) history.replaceState(null,"",location.pathname);
async function check(){
  try{
    const response=await fetch(base+"/status",{cache:"no-store"});
    if(!response.ok)throw Error();
    const data=await response.json();
    statusEl.textContent=data.connected?"Loja demo conectada (ID "+data.storeId+").":(result==="failed"||result==="invalid"?"Autorização não concluída. Tente novamente.":"Loja demo ainda não conectada.");
    connect.disabled=false;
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
check();
