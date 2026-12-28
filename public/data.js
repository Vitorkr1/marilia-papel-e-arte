const $ = (id) => document.getElementById(id),
  money = (v) =>
    Number(v || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    }),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const pictures = [
  "papelaria",
  "bomboniere",
  "confeitaria",
  "descartaveis",
  "utilidades",
  "cupcake",
  "craft",
  "kit",
  "confeitos",
];
let db = { items: [], courses: [], cats: [], orders: [], enrollments: [] };
async function api(path, data, method = "POST") {
  const r = await fetch("/api/" + path, {
    method: data ? method : "GET",
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await r.json();
  if (!r.ok) throw Error(result.error || "Falha na operação");
  return result;
}
async function loadStore(admin = false) {
  const previousItems = db.items;
  db = await api(admin ? "store?scope=admin&compact=1" : "store?compact=1");
  if (!admin) db.items = previousItems;
  return db;
}
window.addEventListener("unhandledrejection", (e) =>
  toast(e.reason?.message || "Falha de conexão"),
);
const asset = (n) =>
  typeof n === "string" && /^\/api\/catalog\/image\/\d+$/.test(n) ? n :
  typeof n === "string" &&
  /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(n)
    ? n
    : "assets/" + (pictures.includes(n) ? n : "papelaria") + ".jpg";
const catName = (id) =>
  db.cats.find((c) => c.id === Number(id))?.n || "Sem categoria";
const slots = (c) => Math.max(0, c.capacity - c.used);
const formatDate = (d) => (d ? new Date(d).toLocaleDateString("pt-BR") : "—");
let timer;
function toast(msg) {
  const el = $("toast");
  (document.querySelector("dialog[open]") || document.body).append(el);
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 3000);
}

// Entregas manuais: rótulos compartilhados pelo cliente e painel.
const shippingLabels={awaiting_quote:"Aguardando cotação",awaiting_customer:"Aguardando aceite do cliente",accepted:"Frete aceito",declined:"Frete recusado",requested:"Uber solicitado (teste)",delivered:"Entrega concluída (teste)"};
const shippingLabel=s=>shippingLabels[s]||"Não informado";
const shippingMoney=s=>Number.isInteger(s?.feeCents)?money(s.feeCents/100):"A combinar";
const shippingTotal=o=>money(Math.round(o.total*100)/100+(o.shipping?.feeCents||0)/100);
const shippingDestination=d=>d?[d.street+", "+d.number,d.complement,d.district,d.city+" - "+d.state,"CEP "+d.cep?.replace(/^(\d{5})(\d{3})$/,"$1-$2"),d.reference&&"Referência: "+d.reference].filter(Boolean).join(" · "):"Endereço não informado";
const deliveryWhatsApp=id=>"https://wa.me/5581981552075?text="+encodeURIComponent("[DEMONSTRAÇÃO] Olá! Registrei o pedido de teste #"+id+". Consulte a cotação no painel da loja. Não solicitar uma entrega real.");
