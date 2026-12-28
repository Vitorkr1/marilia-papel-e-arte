const form=document.getElementById("adminAccess"),password=document.getElementById("adminPassword"),toggle=document.getElementById("adminPasswordToggle"),error=document.getElementById("adminLoginError");
toggle.onclick=()=>{const visible=password.type==="password";password.type=visible?"text":"password";toggle.textContent=visible?"Ocultar":"Mostrar";toggle.setAttribute("aria-pressed",String(visible));};
form.onsubmit=async e=>{
 e.preventDefault();const button=form.querySelector('[type="submit"]');if(button.disabled)return;button.disabled=true;error.hidden=true;button.textContent="Entrando…";
 try{
  const response=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...Object.fromEntries(new FormData(form)),adminOnly:true})});
  const data=await response.json();if(!response.ok)throw Error(data.error||"Não foi possível entrar.");
  location.replace("/admin.html");
 }catch(e){error.textContent=e.message;error.hidden=false;if(/código|autenticador/i.test(e.message))document.getElementById("adminMfa").open=true;button.disabled=false;button.textContent="Acessar painel";}
};
