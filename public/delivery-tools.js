export const brl=value=>Number(value).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export function phoneForOrder(o){
 if(o.whatsappConsent!==true||typeof o.contact!=="string"||!/^\+?[0-9 ()-]+$/.test(o.contact.trim()))return null;
 let n=o.contact.replace(/\D/g,"");
 if(n.length===10||n.length===11)n="55"+n;
 return /^55[1-9][0-9](?:9[0-9]{8}|[2-5][0-9]{7})$/.test(n)?n:null;
}
export function directionsUrl(pickup,d){
 if(!pickup?.trim()||!d)return null;
 const destination=[d.street,d.number,d.district,d.city,d.state,d.cep,"Brasil"].filter(Boolean).join(", ");
 return "https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",origin:pickup+", Brasil",destination,travelmode:"driving"});
}
export function quoteMessage(o,origin){
 const s=o.shipping;
 if(s?.stage!=="awaiting_customer"||!Number.isSafeInteger(s.feeCents))return null;
 const items=Array.isArray(o.lines)&&o.lines.length?o.lines.map(l=>`• ${l.qty} × ${l.name} — ${brl(Math.round(l.price*100)*l.qty/100)}`):(o.products||[]).map(l=>"• "+l);
 return ["[DEMONSTRAÇÃO — sem cobrança]","Olá, "+o.name+"! Aqui é da Marília Papel e Arte.","Segue a cotação do seu pedido #"+o.id.slice(0,8)+":","",...items,"","Produtos: "+brl(o.total),"Entrega via Uber: "+brl(s.feeCents/100),...(Number.isFinite(s.distanceKm)?["Distância consultada: "+s.distanceKm.toLocaleString("pt-BR")+" km"]:[]),"*Total: "+brl((Math.round(o.total*100)+s.feeCents)/100)+"*","","Você aprova esse valor? Confirme ou recuse em Minha conta: "+origin+"/#pedidos","Este é um pedido de teste; não haverá cobrança nem entrega real."].join("\n");
}
export function customerWhatsApp(o,origin){
 const phone=phoneForOrder(o),message=quoteMessage(o,origin);
 return phone&&message?"https://wa.me/"+phone+"?text="+encodeURIComponent(message):null;
}
