import {directionsUrl,quoteMessage,customerWhatsApp,phoneForOrder} from "./delivery-tools.js?v=1";
const labels = {
  dashboard: "Visão geral",
  items: "Produtos",
  cats: "Categorias",
  courses: "Oficinas",
  orders: "Pedidos",
  deliveries: "Entregas",
  enrollments: "Inscrições",
  customers: "Clientes",
  reports: "Relatórios",
  audit: "Histórico",
  integrations: "Integrações",
  notifications: "Notificações",
  security: "Segurança",
};
const singular = { items: "produto", cats: "categoria", courses: "oficina" };
let activeTab = location.hash.slice(1);
if (!labels[activeTab]) activeTab = "dashboard";
let search = "", tablePage = 1, customerGeneration = 0, inventoryGeneration=0, overview=null;
let inventoryFilters={category:0,stock:"all",status:"all",sort:"default"};
function nav(t) {
  activeTab = t;
  search = ""; tablePage = 1;
  location.hash = t;
  renderAdmin();
}
async function refresh() {
  await loadStore(true);
  overview=await api("admin/overview");
  renderAdmin();
}
function modal(title, content) {
  $("adminModalContent").innerHTML =
    `<div class="modal-body admin-modal"><div class="modal-head"><h2>${esc(title)}</h2><button class="close" data-close-admin aria-label="Fechar">×</button></div>${content}</div>`;
  if (!$("adminModal").open) $("adminModal").showModal();
}
const badge = (text, style = "") =>
  `<span class="status-pill ${style}">${esc(text)}</span>`;
const imgCell = (x, sub) =>
  `<div class="table-item"><img loading="lazy" decoding="async" src="${asset(x.img)}" alt=""><div><strong>${esc(x.n)}</strong><small>${esc(sub || "")}</small></div></div>`;
const editBtns = (t, x) =>
  `<div class="row-actions"><button class="small-action" data-edit="${t}" data-id="${x.id}">Editar</button><button class="small-action danger" data-delete="${t}" data-id="${x.id}">Excluir</button></div>`;
function head(title, desc, action = "") {
  return `<div class="admin-heading"><div><h1>${title}</h1><p>${desc}</p></div>${action}</div>`;
}
function table(headers, rows, empty = "Nenhum registro encontrado.") {
  return `<div class="table-wrap"><table class="admin-table"><thead><tr>${headers.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td class="empty" colspan="${headers.length}">${empty}</td></tr>`}</tbody></table></div>`;
}
function dashboard() {
  let revenue =
    db.orders
      .filter((x) => x.status !== "Cancelado")
      .reduce((s, x) => s + x.total, 0) +
    db.enrollments
      .filter((x) => x.status !== "Cancelada")
      .reduce((s, x) => s + x.total, 0);
  const k = [
    [
      "Produtos ativos",
      overview?.inventory.active ?? 0,
      db.cats.length + " categorias",
    ],
    ["Clientes", overview?.customers ?? 0, "Contas cadastradas"],
    ["Pedidos", db.orders.length, "Registros de teste"],
    [
      "Inscrições",
      db.enrollments.length,
      db.courses.filter((x) => x.active).length + " oficinas ativas",
    ],
    ["Receita simulada", money(revenue), "Sem transações reais"],
  ];
  return (
    head(
      "Visão geral",
      "Acompanhe a operação da loja e gerencie o seu catálogo.",
    ) +
    `<div class="kpis">${k.map(([l, v, sub]) => `<div class="kpi"><small>${l}</small><strong>${v}</strong><span>${sub}</span></div>`).join("")}</div><div class="shortcut-grid"><button class="shortcut" data-tab="reports"><span>↗</span>Relatórios da operação</button><button class="shortcut" data-tab="customers"><span>◎</span>Gerenciar clientes</button><button class="shortcut" data-new="items"><span>＋</span>Cadastrar produto</button><button class="shortcut" data-new="cats"><span>＋</span>Criar categoria</button><button class="shortcut" data-new="courses"><span>＋</span>Nova oficina</button></div><div class="admin-grid"><div class="admin-card"><div class="admin-card-head"><h2>Pedidos recentes</h2><button class="text-btn" data-tab="orders">Ver todos</button></div><div class="admin-card-body">${
      db.orders
        .slice(0, 5)
        .map(
          (o) =>
            `<div class="recent-row"><div><b>${esc(o.name)}</b><small>${esc(o.id)} · ${esc(o.status)}</small></div><b>${money(o.total)}</b></div>`,
        )
        .join("") ||
      '<p class="empty">Os pedidos feitos na loja aparecerão aqui.</p>'
    }</div></div><div class="admin-card"><div class="admin-card-head"><h2>Oficinas e vagas</h2><button class="text-btn" data-tab="courses">Gerenciar</button></div><div class="admin-card-body">${db.courses.map((c) => `<div class="recent-row"><div><b>${esc(c.n)}</b><small>${esc(c.date)}</small></div>${badge(slots(c) + " de " + c.capacity + " vagas", slots(c) ? "" : "warn")}</div>`).join("") || '<p class="empty">Cadastre uma oficina.</p>'}</div></div><div class="admin-card"><div class="admin-card-head"><h2>Últimas inscrições</h2><button class="text-btn" data-tab="enrollments">Ver todas</button></div><div class="admin-card-body">${
      db.enrollments
        .slice(0, 4)
        .map(
          (o) =>
            `<div class="recent-row"><div><b>${esc(o.name)}</b><small>${esc(o.course)}</small></div><b>${money(o.total)}</b></div>`,
        )
        .join("") || '<p class="empty">Inscrições simuladas aparecem aqui.</p>'
    }</div></div><div class="admin-card"><div class="admin-card-head"><h2>Estoque baixo</h2><button class="text-btn" data-tab="items">Produtos</button></div><div class="admin-card-body">${
      (overview?.low || [])
        .map(
          (i) =>
            `<div class="recent-row"><b>${esc(i.n)}</b>${badge(i.stock + " un.", "warn")}</div>`,
        )
        .join("") || '<p class="empty">Nenhum produto com estoque baixo.</p>'
    }</div></div></div>`
  );
}
function dataTable(t) {
  let collection = db[t],
    q = search.trim().toLowerCase(),
    arr = collection.filter((x) =>
      JSON.stringify({ ...x, img: undefined })
        .toLowerCase()
        .includes(q),
    ),
    totalMatches = arr.length,
    pages = Math.max(1, Math.ceil(totalMatches/25)),
    headers = [],
    rows = [],
    desc = "";
  tablePage = Math.min(tablePage, pages);
  arr = arr.slice((tablePage-1)*25,tablePage*25);
  if (t === "items") {
    desc = "Cadastre, edite, precifique e controle o estoque dos produtos.";
    headers = ["Produto", "Categoria", "Preço", "Estoque", "Status", "Ações"];
    rows = arr.map(
      (x) =>
        `<tr><td>${imgCell(x, x.sku)}</td><td>${esc(catName(x.cid))}</td><td><b>${money(x.p)}</b></td><td>${badge(x.stock + " un.", x.stock <= 5 ? "warn" : "")}</td><td>${badge(x.active ? "Ativo" : "Inativo", x.active ? "" : "off")}</td><td>${editBtns(t, x)}</td></tr>`,
    );
  }
  if (t === "cats") {
    desc = "Organize as seções exibidas na vitrine da loja.";
    headers = ["Categoria", "Descrição", "Produtos", "Ações"];
    rows = arr.map(
      (x) =>
        `<tr><td>${imgCell(x, "")}</td><td>${esc(x.desc)}</td><td>${overview?.categories.find(i=>i._id===x.id)?.count || 0}</td><td>${editBtns(t, x)}</td></tr>`,
    );
  }
  if (t === "courses") {
    desc = "Gerencie as turmas, valores, descrição e disponibilidade de vagas.";
    headers = [
      "Oficina",
      "Data / horário",
      "Valor",
      "Vagas restantes",
      "Status",
      "Ações",
    ];
    rows = arr.map(
      (x) =>
        `<tr><td>${imgCell(x, "Curso presencial")}</td><td>${esc(x.date)}</td><td><b>${money(x.p)}</b></td><td>${badge(slots(x) + " / " + x.capacity, slots(x) ? "" : "warn")}</td><td>${badge(x.active ? "Ativa" : "Inativa", x.active ? "" : "off")}</td><td>${editBtns(t, x)}</td></tr>`,
    );
  }
  if (t === "orders") {
    desc = "Confira os pedidos simulados e acompanhe o andamento.";
    headers = [
      "Pedido",
      "Cliente",
      "Recebimento",
      "Pagamento",
      "Total",
      "Status",
      "Ações",
    ];
    rows = arr.map(
      (x) =>
        `<tr><td><b>${esc(x.id)}</b><br><small>${formatDate(x.created)}</small></td><td>${esc(x.name)}</td><td>${esc(x.delivery)}</td><td>${esc(x.payment)}</td><td><b>${money(x.total)}</b></td><td>${badge(x.status, x.status === "Cancelado" ? "off" : x.status === "Simulado" ? "warn" : "")}</td><td><button class="small-action" data-record="orders" data-id="${esc(x.id)}">Detalhes</button></td></tr>`,
    );
  }
  if (t === "enrollments") {
    desc = "Consulte alunos, oficinas e status de inscrição.";
    headers = [
      "Inscrição",
      "Participante",
      "Oficina",
      "Pagamento",
      "Valor",
      "Status",
      "Ações",
    ];
    rows = arr.map(
      (x) =>
        `<tr><td><b>${esc(x.id)}</b><br><small>${formatDate(x.created)}</small></td><td>${esc(x.name)}</td><td>${esc(x.course)}</td><td>${esc(x.payment)}</td><td><b>${money(x.total)}</b></td><td>${badge(x.status, x.status === "Cancelada" ? "off" : x.status === "Simulada" ? "warn" : "")}</td><td><button class="small-action" data-record="enrollments" data-id="${esc(x.id)}">Detalhes</button></td></tr>`,
    );
  }
  return (
    head(
      labels[t],
      desc,
      singular[t]
        ? `<button class="btn primary" data-new="${t}">+ ${t === "cats" ? "Nova categoria" : t === "courses" ? "Nova oficina" : "Novo produto"}</button>`
        : "",
    ) +
    `<div class="admin-card"><div class="admin-toolbar"><input id="adminSearch" placeholder="Buscar ${labels[t].toLowerCase()}..." aria-label="Buscar ${labels[t].toLowerCase()}" value="${esc(search)}"><small>${totalMatches} de ${collection.length} registros</small></div><div id="tableArea">${table(headers, rows)}</div><div class="catalog-pager"><span>Página ${tablePage} de ${pages}</span><button class="btn secondary" data-admin-page="${tablePage-1}" ${tablePage===1?"disabled":""}>Anterior</button><button class="btn secondary" data-admin-page="${tablePage+1}" ${tablePage===pages?"disabled":""}>Próxima</button></div></div>`
  );
}
async function loadCustomers() {
  const generation = ++customerGeneration;
  const area = $("customerArea");
  if (!area) return;
  area.textContent = "Carregando clientes...";
  try {
    const data = await api("admin/customers?" + new URLSearchParams({page:tablePage,q:search}));
    if (generation !== customerGeneration || activeTab !== "customers") return;
    const pages = Math.max(1,Math.ceil(data.total/25));
    area.innerHTML = table(["Nome","E-mail"],data.rows.map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(x.email)}</td></tr>`))+
      `<div class="catalog-pager"><span>${data.total} clientes · Página ${data.page} de ${pages}</span><button class="btn secondary" data-admin-page="${data.page-1}" ${data.page===1?"disabled":""}>Anterior</button><button class="btn secondary" data-admin-page="${data.page+1}" ${data.page>=pages?"disabled":""}>Próxima</button></div>`;
  } catch(e) { if(generation === customerGeneration) area.textContent = e.message; }
}
function pager(page,pages,total) {
  return `<div class="catalog-pager"><span>${total} registros · Página ${page} de ${pages}</span><button class="btn secondary" data-admin-page="${page-1}" ${page===1?"disabled":""}>Anterior</button><button class="btn secondary" data-admin-page="${page+1}" ${page>=pages?"disabled":""}>Próxima</button></div>`;
}
function renderInventory(){
  const selection=(name,choices,value)=> `<select name="${name}" aria-label="${name}">${choices.map(([k,n])=>`<option value="${esc(k)}" ${String(k)===String(value)?"selected":""}>${esc(n)}</option>`).join("")}</select>`;
  $("adminView").innerHTML=head("Produtos","Gerencie o catálogo, estoque e preços.",'<button class="btn primary" data-new="items">+ Novo produto</button>')+`<div class="admin-card"><form class="admin-toolbar inventory-toolbar" id="inventorySearch"><input name="q" maxlength="100" placeholder="Buscar nome ou SKU" value="${esc(search)}" aria-label="Buscar produtos">${selection("category",[[0,"Todas as categorias"],...db.cats.map(c=>[c.id,c.n])],inventoryFilters.category)}${selection("stock",[["all","Todo estoque"],["low","Estoque baixo"],["empty","Sem estoque"]],inventoryFilters.stock)}${selection("status",[["all","Todos os status"],["active","Ativos"],["inactive","Inativos"]],inventoryFilters.status)}${selection("sort",[["default","Ordem padrão"],["asc","Menor preço"],["desc","Maior preço"]],inventoryFilters.sort)}<button class="btn secondary">Filtrar</button></form><div id="inventoryArea" aria-live="polite">Carregando…</div></div>`;
  $("inventorySearch").onsubmit=e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.target));search=f.q;delete f.q;inventoryFilters=f;tablePage=1;renderInventory();};
  loadInventory();
}
async function loadInventory(){
  const generation=++inventoryGeneration;
  try{
    const data=await api("catalog?"+new URLSearchParams({scope:"admin",page:tablePage,q:search,...inventoryFilters}));
    if(activeTab!=="items"||generation!==inventoryGeneration)return;
    db.items=data.rows;tablePage=data.page;
    $("inventoryArea").innerHTML=table(["Produto","Categoria","Preço","Estoque","Status","Ações"],db.items.map(x=>`<tr><td>${imgCell(x,x.sku)}</td><td>${esc(catName(x.cid))}</td><td><b>${money(x.p)}</b></td><td>${badge(x.stock+" un.",x.stock<=5?"warn":"")}</td><td>${badge(x.active?"Ativo":"Inativo",x.active?"":"off")}</td><td>${editBtns("items",x)}</td></tr>`))+pager(data.page,data.pages,data.total);
  } catch(e){if(generation===inventoryGeneration&&$("inventoryArea"))$("inventoryArea").textContent=e.message;}
}
function reports(){
  if(!overview)return head("Relatórios","Dados indisponíveis no momento.");
  const inv=overview.inventory, max=Math.max(1,...overview.daily.map(x=>x.total));
  const chart=overview.daily.length?`<div class="report-bars">${overview.daily.map(x=>`<div class="report-bar"><span>${esc(x._id.slice(5).split("-").reverse().join("/"))}</span><progress max="${max}" value="${Math.max(0,x.total)}"></progress><b>${money(x.total)}</b></div>`).join("")}</div>`:'<p class="empty">Ainda não existem pedidos simulados nos últimos 30 dias.</p>';
  return head("Relatórios","Estoque e movimentações da demonstração. Nenhum valor representa faturamento real.",'<div class="report-export"><a class="btn secondary" href="/api/admin/export/orders">Pedidos .xlsx</a><a class="btn secondary" href="/api/admin/export/enrollments">Inscrições .xlsx</a></div>')+`<div class="kpis">${[["Produtos",inv.total],["Unidades em estoque",inv.units],["Estoque baixo (1–5)",inv.low],["Sem estoque",inv.empty]].map(([n,v])=>`<div class="kpi"><small>${n}</small><strong>${Number(v).toLocaleString("pt-BR")}</strong></div>`).join("")}</div><div class="admin-grid"><div class="admin-card"><div class="admin-card-head"><h2>Pedidos simulados · últimos 30 dias</h2></div><div class="admin-card-body">${chart}</div></div><div class="admin-card"><div class="admin-card-head"><h2>Estoque por categoria</h2></div>${table(["Categoria","Produtos","Unidades"],overview.categories.map(x=>`<tr><td>${esc(catName(x._id))}</td><td>${x.count}</td><td>${x.units}</td></tr>`))}</div><div class="admin-card"><div class="admin-card-head"><h2>Pedidos por status</h2></div>${table(["Status","Quantidade","Total simulado"],overview.orders.map(x=>`<tr><td>${esc(x._id)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`))}</div><div class="admin-card"><div class="admin-card-head"><h2>Inscrições por status</h2></div>${table(["Status","Quantidade","Total simulado"],overview.enrollments.map(x=>`<tr><td>${esc(x._id)}</td><td>${x.count}</td><td>${money(x.total)}</td></tr>`))}</div></div>`;
}
async function renderAudit(){
  $("adminView").innerHTML=head("Histórico administrativo","Registro das alterações de produtos, categorias, oficinas e status.")+'<div class="admin-card" id="auditArea" aria-live="polite">Carregando…</div>';
  const area=$("auditArea");
  try{const data=await api("admin/audit?page="+tablePage);if(activeTab!=="audit"||!area.isConnected)return;tablePage=data.page;const actions={create:"Cadastro",edit:"Edição",delete:"Exclusão",status:"Alteração de status"};area.innerHTML=table(["Data e hora","Responsável","Seção","Ação","Referência"],data.rows.map(x=>`<tr><td>${esc(new Date(x.at).toLocaleString("pt-BR",{timeZone:"America/Recife"}))}</td><td>${esc(x.actor)}</td><td>${esc(labels[x.kind]||x.kind)}</td><td>${esc(actions[x.action]||x.action)}</td><td>${esc(x.ref??"—")}</td></tr>`))+pager(data.page,data.pages,data.total);}catch(e){area.textContent=e.message;}
}
function integrations(){
  return head("Integrações","Acompanhe os ambientes separados de homologação e produção.")+`<div class="admin-grid"><div class="admin-card integration-card"><h2>Nuvemshop · loja oficial</h2><p>Catálogo oficial em conferência. Não publica produtos nem envia pedidos.</p><a class="btn secondary" href="/api/integrations/nuvemshop/official/setup">Abrir integração oficial</a></div><div class="admin-card integration-card"><h2>Nuvemshop · testes</h2><p>Ambiente isolado para validar a sincronização e pedidos de homologação.</p><a class="btn secondary" href="/api/integrations/nuvemshop/setup">Abrir ambiente de testes</a></div><div class="admin-card integration-card"><h2>Velo</h2><p>Aguardando ativação e teste com a equipe responsável.</p></div><div class="admin-card integration-card"><h2>Pagamentos e entregas</h2><p>Operações simuladas. Ativação depende dos provedores e da validação comercial.</p></div></div>`;
}
async function renderNotifications(){
  $("adminView").innerHTML=head("Notificações por e-mail","Acompanhe as mensagens de demonstração. Aceito pelo provedor não significa entregue na caixa de entrada.",'<button class="btn secondary" data-tab="notifications">Atualizar</button>')+'<div class="admin-card" id="mailArea" aria-live="polite">Carregando…</div>';
  const area=$("mailArea");
  try{
    const data=await api("admin/notifications");if(!area.isConnected||activeTab!=="notifications")return;
    const states={pending:"Na fila",processing:"Em processamento",accepted:"Aceito pelo provedor",failed:"Falhou",skipped:"Limite de envio"};
    const events={received:"Registro recebido",preparing:"Em preparação",completed:"Concluído",confirmed:"Confirmada",cancelled:"Cancelamento",delivery_quote:"Cotação de frete",delivery_accepted:"Frete aceito",delivery_declined:"Frete recusado",delivery_requested:"Uber solicitado (teste)",delivery_delivered:"Entrega concluída (teste)"};
    const counts=Object.fromEntries(data.counts.map(x=>[x._id,x.count]));
    area.innerHTML='<p class="notice">'+(data.enabled?'Avisos de demonstração habilitados para clientes verificados que solicitarem o envio.':'Avisos desativados. Configure DEMO_EMAIL_NOTIFICATIONS=true no Render.')+'</p><div class="kpis">'+Object.entries(states).map(([k,v])=>'<div class="kpi"><small>'+esc(v)+'</small><strong>'+Number(counts[k]||0)+'</strong></div>').join("")+'</div>'+table(["Data","Tipo","Referência","Evento","Status","Tentativas"],data.rows.map(r=>'<tr><td>'+esc(new Date(r.createdAt).toLocaleString("pt-BR",{timeZone:"America/Recife"}))+'</td><td>'+esc(r.kind==="delivery"?"Entrega":labels[r.kind]||r.kind)+'</td><td>'+esc(r.ref.slice(0,8))+'</td><td>'+esc(events[r.event]||r.event)+'</td><td>'+badge(states[r.status]||r.status,r.status==="failed"?"off":"")+'</td><td>'+Number(r.attempts||0)+'</td></tr>'));
  }catch(e){area.textContent=e.message;}
}
async function renderSecurity(){
  $("adminView").innerHTML=head("Segurança","Proteja o acesso administrativo com seu aplicativo autenticador.")+'<div class="admin-card integration-card" id="securityArea">Carregando…</div>';
  const area=$("securityArea");
  try{
    const data=await api("admin/security");if(!area.isConnected)return;
    if(data.enabled){area.innerHTML='<h2>Autenticação em dois fatores ativa</h2><p>Use o código do aplicativo ao entrar. Códigos de recuperação restantes: '+Number(data.remaining)+'.</p>';return;}
    if(!data.configured){area.innerHTML='<h2>Configuração necessária</h2><p>Defina ADMIN_MFA_KEY no Render antes de ativar.</p>';return;}
    area.innerHTML='<h2>Ativar segundo fator</h2><p>Use um aplicativo autenticador (TOTP). Guarde os códigos de recuperação fora do computador.</p><form class="form-grid" id="mfaSetup"><label>Senha atual<input name="password" type="password" autocomplete="current-password" minlength="12" required></label><button class="btn primary">Iniciar configuração</button></form>';
    $("mfaSetup").onsubmit=async e=>{e.preventDefault();const btn=e.target.querySelector("button");btn.disabled=true;try{const result=await api("admin/security/setup",Object.fromEntries(new FormData(e.target)));area.innerHTML='<h2>Cadastre a chave manualmente no autenticador</h2><p>Tipo: baseado em tempo (TOTP). Não compartilhe esta chave.</p><code class="mfa-key">'+esc(result.secret)+'</code><form id="mfaConfirm" class="form-grid"><label>Código de 6 dígitos<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label><button class="btn primary">Ativar</button></form>';
     $("mfaConfirm").onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;try{const result=await api("admin/security/confirm",Object.fromEntries(new FormData(e.target)));area.innerHTML='<h2>Segundo fator ativado</h2><p>Guarde estes códigos de uso único agora. Eles não serão mostrados novamente.</p><pre class="mfa-key">'+esc(result.codes.join("\n"))+'</pre><button class="btn secondary" data-tab="security">Já guardei os códigos</button>';}catch(err){toast(err.message);b.disabled=false;}};
    }catch(err){toast(err.message);btn.disabled=false;}};
  }catch(e){area.textContent=e.message;}
}
async function renderDeliveries(){
  const orders=db.orders.filter(o=>o.shipping?.method==="uber-manual");
  const count=st=>orders.filter(o=>o.status!=="Cancelado"&&o.shipping.stage===st).length;
  $("adminView").innerHTML=head("Central de entregas","Consulte rotas, negocie o frete e acompanhe a aprovação do cliente.")+
  '<div class="delivery-kpis">'+[["A cotar",count("awaiting_quote")+count("declined")],["Aguardando cliente",count("awaiting_customer")],["Frete aprovado",count("accepted")],["Em entrega",count("requested")]].map(([label,n])=>'<div class="kpi"><small>'+label+'</small><strong>'+n+'</strong></div>').join("")+'</div><div class="admin-card" id="deliveryArea"></div><div class="admin-card integration-card pickup-config" id="pickupArea">Carregando endereço de retirada…</div>';
  const pickupArea=$("pickupArea"),area=$("deliveryArea");
  const pages=Math.max(1,Math.ceil(orders.length/25));tablePage=Math.min(tablePage,pages);
  area.innerHTML='<div class="admin-card-head"><h2>Pedidos com entrega</h2><span>'+orders.length+' registro(s)</span></div>'+table(["Pedido / cliente","Produtos","Frete","Distância","Andamento","Ações"],orders.slice((tablePage-1)*25,tablePage*25).map(o=>'<tr><td><b>'+esc(o.name)+'</b><br><small>#'+esc(o.id.slice(0,8))+' · '+formatDate(o.created)+'</small></td><td>'+money(o.total)+'</td><td><b>'+shippingMoney(o.shipping)+'</b></td><td>'+(Number.isFinite(o.shipping.distanceKm)?o.shipping.distanceKm.toLocaleString("pt-BR")+" km":"—")+'</td><td>'+badge(o.status==="Cancelado"?"Cancelado":shippingLabel(o.shipping.stage),o.status==="Cancelado"?"off":o.shipping.stage==="awaiting_customer"||o.shipping.stage==="awaiting_quote"?"warn":"")+'</td><td><button class="small-action" data-record="orders" data-id="'+esc(o.id)+'">Gerenciar →</button></td></tr>'))+pager(tablePage,pages,orders.length);
  try{
    const config=await api("admin/delivery-settings");if(!pickupArea.isConnected)return;
    pickupArea.innerHTML='<h2>Endereço de retirada</h2><p>Cadastre o endereço completo e confirmado da loja. Durante a demonstração, não solicite entregas reais.</p><form id="pickupForm" class="form-grid"><label>Endereço<input name="pickup" maxlength="500" minlength="10" value="'+esc(config.pickup)+'" placeholder="Rua, número, bairro, cidade, UF e CEP" required></label><button class="btn primary">Salvar endereço de retirada</button></form>';
    $("pickupForm").onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;try{await api("admin/delivery-settings",Object.fromEntries(new FormData(e.target)));toast("Endereço salvo.");}catch(err){toast(err.message);}finally{b.disabled=false;}};
  }catch(e){pickupArea.textContent=e.message;}
}
function renderAdmin() {
  $("adminSection").textContent=labels[activeTab];
  $("adminIdentity").textContent=db.user?.name||"Administradora";
  document
    .querySelectorAll("#adminNav button")
    .forEach((b) =>
      b.classList.toggle("selected", b.dataset.tab === activeTab),
    );
  if (activeTab === "deliveries") {renderDeliveries();return;}
  if (activeTab === "items") { renderInventory(); return; }
  if (activeTab === "reports") { $("adminView").innerHTML=reports();
    if(overview){const counts=[["orders","Pedidos",overview.orders],["enrollments","Inscrições",overview.enrollments]];const container=document.createElement("div");container.className="admin-card integration-card";container.innerHTML='<h2>Exportações adicionais</h2><p>Até 1.000 registros por arquivo, sem e-mails, telefones ou endereços.</p>'+counts.map(([kind,label,rows])=>{const n=Math.max(1,Math.ceil(rows.reduce((sum,r)=>sum+r.count,0)/1000));return '<form class="admin-toolbar" method="get" action="/api/admin/export/'+kind+'"><label>'+label+' — página (1 a '+n+') <input type="number" name="page" min="1" max="'+n+'" value="1" required></label><button class="btn secondary">Baixar Excel</button></form>';}).join("");$("adminView").append(container);}
    return; }
  if (activeTab === "audit") { renderAudit(); return; }
  if (activeTab === "security") { renderSecurity(); return; }
  if (activeTab === "notifications") { renderNotifications(); return; }
  if (activeTab === "integrations") { $("adminView").innerHTML=integrations(); return; }
  if (activeTab === "customers") {
    $("adminView").innerHTML = head("Clientes", "Consulte os clientes cadastrados na loja.") + `<div class="admin-card"><form id="customerSearch" class="admin-toolbar"><input name="q" maxlength="100" placeholder="Nome ou e-mail" value="${esc(search)}"><button class="btn secondary">Buscar</button></form><div id="customerArea" aria-live="polite"></div></div>`;
    $("customerSearch").onsubmit = e => { e.preventDefault(); search = new FormData(e.target).get("q"); tablePage=1; loadCustomers(); };
    loadCustomers(); return;
  }
  $("adminView").innerHTML =
    activeTab === "dashboard" ? dashboard() : dataTable(activeTab);
  if ($("adminSearch"))
    $("adminSearch").oninput = (e) => {
      search = e.target.value; tablePage = 1;
      const focus = e.target.selectionStart;
      renderAdmin();
      $("adminSearch").focus();
      $("adminSearch").setSelectionRange(focus, focus);
    };
}
function field(label, name, value = "", type = "text", attrs = "") {
  return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
}
function selectField(label, name, list, value) {
  return `<label>${label}<select name="${name}" required>${list.map(([v, n]) => `<option value="${esc(v)}" ${String(v) === String(value) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;
}
function imageField(x) {
  return `<label>Imagem do cadastro</label><div class="form-img"><img id="imagePreview" src="${asset(x.img)}" alt="Prévia"><select id="imageChoice" aria-label="Imagem ilustrativa"><option value="keep">Manter imagem atual</option>${pictures.map((p) => `<option value="${p}">${p}</option>`).join("")}</select></div><label>Ou enviar imagem do computador<input id="uploadImage" type="file" accept="image/png,image/jpeg,image/webp"></label><span class="preview-hint">Fotos são reduzidas para uso nesta demonstração local.</span>`;
}
async function editor(t, id) {
  if (t === "items" && !db.cats.length)
    return toast("Cadastre uma categoria antes de criar produtos.");
  const original = t==="items" && id ? await api("admin/item/"+id) : db[t].find((x) => x.id === id),
    x = original || {
      n: "",
      desc: "",
      img: t === "courses" ? "craft" : "papelaria",
      p: 0,
      stock: 0,
      sku: "",
      cid: db.cats[0]?.id,
      date: "",
      capacity: 10,
      active: true,
    };
  let fields = field(
    t === "cats"
      ? "Nome da categoria"
      : t === "items"
        ? "Nome do produto"
        : "Título da oficina",
    "n",
    x.n,
    "text",
    'required maxlength="100"',
  );
  if (t === "items")
    fields += `<div class="form-columns">${selectField(
      "Categoria",
      "cid",
      db.cats.map((c) => [c.id, c.n]),
      x.cid,
    )}${field("Código / SKU", "sku", x.sku, "text", 'maxlength="40"')}</div><div class="form-columns">${field("Preço (R$)", "p", x.p, "number", 'required min="0" step="0.01"')}${field("Estoque", "stock", x.stock, "number", 'required min="0" step="1"')}</div>`;
  if (t === "courses")
    fields +=
      field(
        "Data, horário e duração",
        "date",
        x.date,
        "text",
        'required maxlength="100" placeholder="Ex.: 20/01, 14h · 2 horas"',
      ) +
      `<div class="form-columns">${field("Valor (R$)", "p", x.p, "number", 'required min="0" step="0.01"')}${field("Capacidade da turma", "capacity", x.capacity, "number", 'required min="1" step="1"')}</div>`;
  fields +=
    `<label>Descrição<textarea name="desc" maxlength="500" ${t === "courses" ? "required" : ""}>${esc(x.desc)}</textarea></label>` +
    imageField(x);
  if (t !== "cats")
    fields += `<label class="checkline"><input type="checkbox" name="active" ${x.active ? "checked" : ""}> Exibir na loja virtual</label>`;
  modal(
    (original ? "Editar " : "Cadastrar ") + singular[t],
    `<form id="editForm" class="form-grid">${fields}<div class="form-footer"><button type="button" class="btn secondary" data-close-admin>Cancelar</button><button class="btn primary" id="saveEdit">Salvar ${singular[t]}</button></div></form>`,
  );
  let img = x.img,
    uploading = false;
  $("imageChoice").onchange = (e) => {
    if (e.target.value !== "keep") {
      img = e.target.value;
      $("imagePreview").src = asset(img);
      $("uploadImage").value = "";
    } else {
      img = x.img;
      $("imagePreview").src = asset(img);
    }
  };
  $("uploadImage").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (
      !/^image\/(png|jpeg|webp)$/.test(file.type) ||
      file.size > 12 * 1024 * 1024
    ) {
      toast("Selecione JPG, PNG ou WebP de até 12 MB");
      e.target.value = "";
      return;
    }
    uploading = true;
    $("saveEdit").disabled = true;
    try {
      const bmp = await createImageBitmap(file),
        canvas = document.createElement("canvas"),
        scale = Math.min(1, 700 / Math.max(bmp.width, bmp.height));
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
      img = canvas.toDataURL("image/jpeg", 0.83);
      bmp.close();
      $("imagePreview").src = asset(img);
    } catch {
      toast("Não foi possível ler a imagem");
    } finally {
      uploading = false;
      $("saveEdit").disabled = false;
    }
  };
  $("editForm").onsubmit = async (e) => {
    e.preventDefault();
    if (uploading) return;
    let f = new FormData(e.target),
      record = { n: f.get("n").trim(), desc: f.get("desc").trim(), img };
    if (!record.n) return toast("Informe um nome válido");
    if (
      t === "cats" &&
      db.cats.some(
        (c) =>
          c.id !== original?.id && c.n.toLowerCase() === record.n.toLowerCase(),
      )
    )
      return toast("Já existe uma categoria com esse nome");
    if (t === "items")
      Object.assign(record, {
        cid: Number(f.get("cid")),
        sku: f.get("sku").trim(),
        p: Number(f.get("p")),
        stock: Number(f.get("stock")),
        active: f.has("active"),
      });
    if (t === "courses") {
      Object.assign(record, {
        date: f.get("date").trim(),
        p: Number(f.get("p")),
        capacity: Number(f.get("capacity")),
        active: f.has("active"),
      });
      if (original && record.capacity < original.capacity - slots(original))
        return toast(
          "A capacidade não pode ser menor que as inscrições existentes.",
        );
    }
    const submit=$("saveEdit"); if(submit.disabled)return; submit.disabled=true;
    try { await mutate({
      kind: t,
      action: original ? "edit" : "create",
      ref: original?.id,
      entry: record,
    });
    $("adminModal").close();
    nav(t);
    toast(original ? "Alterações salvas" : "Cadastro criado na loja"); } catch(e){toast(e.message);} finally{submit.disabled=false;}
  };
}
function deleteRecord(t, id) {
  const x = db[t].find((i) => i.id === id);
  if (!x) return;
  if (t === "cats" && db.items.some((i) => i.cid === id))
    return toast("Mova ou exclua os produtos desta categoria antes.");
  if (t === "courses" && db.enrollments.some((i) => i.courseId === id))
    return toast("Esta oficina possui inscrições. Desative-a em Editar.");
  modal(
    "Excluir " + singular[t],
    `<p>Deseja excluir <b>${esc(x.n)}</b> da demonstração? Esta ação remove o cadastro da vitrine.</p><div class="form-footer"><button class="btn secondary" data-close-admin>Cancelar</button><button class="btn danger-action" id="confirmDelete">Excluir cadastro</button></div>`,
  );
  $("confirmDelete").onclick = async () => {
    const btn=$("confirmDelete"); if(btn.disabled)return; btn.disabled=true;
    try { await mutate({ kind: t, action: "delete", ref: id });
    $("adminModal").close();
    renderAdmin();
    toast("Cadastro excluído"); } catch(e){toast(e.message);} finally{btn.disabled=false;}
  };
}
async function renderDeliveryDetail(o){
  const s=o.shipping, active=["Simulado","Em preparação"].includes(o.status),editable=active&&["awaiting_quote","awaiting_customer","declined"].includes(s.stage);
  const section=document.createElement("section");section.className="delivery-workspace";
  const lines=Array.isArray(o.lines)&&o.lines.length?o.lines.map(l=>'<div><span>'+esc(l.qty)+' × '+esc(l.name)+'</span><b>'+money(Math.round(l.price*100)*l.qty/100)+'</b></div>').join(""):(o.products||[]).map(l=>'<div><span>'+esc(l)+'</span></div>').join("");
  const preview=quoteMessage(o,location.origin),wa=customerWhatsApp(o,location.origin);
  section.innerHTML='<div class="delivery-title"><div><small>UBER ENVIOS</small><h3>Cotação e entrega</h3></div>'+badge(o.status==="Cancelado"?"Cancelado":shippingLabel(s.stage),s.stage.startsWith("awaiting")?"warn":"")+'</div>'+
    '<div class="route-card"><div class="route-stop"><span class="route-dot"></span><div><small>RETIRADA</small><b id="deliveryPickup">'+esc(s.pickup||"Consultando configuração…")+'</b></div></div><div class="route-stop"><span class="route-dot destination"></span><div><small>DESTINO</small><b>'+esc(shippingDestination(s.destination))+'</b></div></div><div class="route-actions"><a id="deliveryRoute" class="btn secondary" target="_blank" rel="noopener noreferrer" hidden>Consultar distância e tempo no Maps ↗</a><button class="small-action" id="copyDelivery">Copiar dados</button></div><small>O Maps abre a rota em outra aba. Confira o local indicado e o preço no aplicativo da Uber.</small></div>'+
    '<div class="quote-items"><h4>Produtos do pedido</h4>'+lines+'</div><div class="quote-totals"><div><span>Subtotal dos produtos</span><b>'+money(o.total)+'</b></div><div><span>Frete Uber</span><b id="quoteFee">'+shippingMoney(s)+'</b></div><div class="grand-total"><span>Total do pedido</span><b id="quoteTotal">'+(Number.isInteger(s.feeCents)?shippingTotal(o):"A cotar")+'</b></div></div>'+
    (editable?'<form id="quoteDelivery" class="form-grid"><div class="form-columns"><label>Distância consultada (km)<input name="distanceKm" type="number" min="0" max="1000" step="0.1" placeholder="Ex.: 5,2" value="'+(Number.isFinite(s.distanceKm)?s.distanceKm:"")+'"></label><label>Valor do frete (R$)<input name="fee" type="number" min="0" max="1000" step="0.01" required placeholder="0,00" value="'+(Number.isInteger(s.feeCents)?s.feeCents/100:"")+'"></label></div><button class="btn primary">Salvar cotação e preparar confirmação</button></form>':'')+
    (active&&preview?'<section class="whatsapp-preview"><h4>Confirmar com cliente</h4><p>Revise a mensagem e o número antes de enviar. A aprovação será registrada em Minha conta.</p><pre>'+esc(preview)+'</pre><div class="quote-confirm-actions">'+(wa?'<a class="btn whatsapp-action" href="'+esc(wa)+'" target="_blank" rel="noopener noreferrer">Confirmar com cliente no WhatsApp ↗</a><small>Destino: +'+esc(phoneForOrder(o))+'</small>':'<p>WhatsApp indisponível: o cliente ainda não informou um número válido com autorização. Use o acompanhamento do site.</p>')+'<button class="small-action" id="copyQuote">Copiar mensagem</button></div></section>':'')+
    (active&&s.stage==="accepted"&&o.status==="Em preparação"?'<button class="btn primary" id="requestDelivery">Registrar Uber solicitado (teste)</button>':'')+
    (active&&s.stage==="accepted"&&o.status==="Simulado"?'<p>Frete aprovado. Marque o pedido como Em preparação para registrar a solicitação simulada.</p>':'')+
    (active&&s.stage==="requested"?'<button class="btn primary" id="completeDelivery">Registrar entrega concluída (teste)</button>':'')+
    '<details><summary>Histórico da entrega</summary><ol class="history-timeline">'+s.history.map(h=>'<li>'+esc(shippingLabel(h.stage))+(Number.isInteger(h.feeCents)?" · "+money(h.feeCents/100):"")+(Number.isFinite(h.distanceKm)?" · "+h.distanceKm.toLocaleString("pt-BR")+" km":"")+' · '+esc(new Date(h.at).toLocaleString("pt-BR",{timeZone:"America/Recife"}))+'</li>').join("")+'</ol></details><p class="quote-note">Demonstração: sem cobrança, sem despacho real e sem envio automático pelo WhatsApp.</p>';
  $("statusForm").before(section);
  let pickup=s.pickup||"";
  if(!pickup||editable){try{const config=await api("admin/delivery-settings");if(!section.isConnected)return;pickup=config.pickup||pickup;}catch(e){if(!section.isConnected)return;}}
  if(!section.isConnected)return;
  $("deliveryPickup").textContent=pickup||"Configure o endereço em Entregas.";
  const route=directionsUrl(pickup,s.destination);if(route){$("deliveryRoute").href=route;$("deliveryRoute").hidden=false;}
  const copy=async message=>{try{await navigator.clipboard.writeText(message);toast("Copiado.");}catch{const box=document.createElement("textarea");box.readOnly=true;box.value=message;section.append(box);box.select();}};
  $("copyDelivery").onclick=()=>copy("[DEMONSTRAÇÃO] Pedido "+o.id+"\nProdutos: "+(o.products||[]).join("; ")+"\nRetirada: "+(pickup||"Não definida")+"\nDestino: "+shippingDestination(s.destination)+"\nFrete: "+shippingMoney(s));
  if($("copyQuote"))$("copyQuote").onclick=()=>copy(preview);
  const update=async(action,button,extra={})=>{
    if(button.disabled)return;button.disabled=true;
    try{await api("admin/delivery",{id:o.id,revision:s.revision,action,...extra});await loadStore(true);overview=await api("admin/overview");renderAdmin();if(action==="quote"){record("orders",o.id);const confirmation=$("adminModal").querySelector(".whatsapp-preview");confirmation?.scrollIntoView({block:"nearest"});toast("Cotação salva. Revise e confirme com o cliente.");}else{$("adminModal").close();toast("Entrega atualizada.");}}
    catch(e){toast(e.message);}finally{button.disabled=false;}
  };
  if($("quoteDelivery")){
    const form=$("quoteDelivery"),fee=form.elements.fee;
    form.addEventListener("input",()=>{const confirm=section.querySelector(".whatsapp-preview");if(confirm)confirm.hidden=true;});
    fee.oninput=()=>{const n=Number(fee.value);$("quoteFee").textContent=fee.value!==""&&Number.isFinite(n)?money(n):"A cotar";$("quoteTotal").textContent=fee.value!==""&&Number.isFinite(n)?money((Math.round(o.total*100)+Math.round(n*100))/100):"A cotar";};
    form.onsubmit=e=>{e.preventDefault();const value=Math.round(Number(fee.value)*100),raw=form.elements.distanceKm.value;
      if(fee.value===""||!Number.isSafeInteger(value)||value<0||value>100000)return toast("Valor inválido.");
      update("quote",form.querySelector("button"),{feeCents:value,...(raw!==""?{distanceKm:Number(raw)}:{})});};
  }
  if($("requestDelivery"))$("requestDelivery").onclick=e=>update("request",e.target);
  if($("completeDelivery"))$("completeDelivery").onclick=e=>update("deliver",e.target);
}
function record(t, id) {
  let x = db[t].find((i) => String(i.id) === String(id));
  if (!x) return;
  let order = t === "orders",
    opts = order
      ? ["Simulado", "Em preparação", "Concluído", "Cancelado"]
      : ["Simulada", "Confirmada", "Cancelada"];
  const transitions = order ? {"Simulado":["Em preparação","Cancelado"],"Em preparação":["Concluído","Cancelado"]} : {"Simulada":["Confirmada","Cancelada"],"Confirmada":["Cancelada"]};
  opts = transitions[x.status] || [];
  if(order&&x.shipping&&x.shipping.stage!=="delivered")opts=opts.filter(v=>v!=="Concluído");
  if(order&&["requested","delivered"].includes(x.shipping?.stage))opts=opts.filter(v=>v!=="Cancelado");
  let canceled = !opts.length;
  modal(
    order ? "Pedido #" + x.id.slice(0,8) : "Detalhes da inscrição",
    `<div class="detail-list"><div><b>${esc(x.id)}</b><br>${esc(x.name)} · ${formatDate(x.created)}</div><div><b>${order ? "Produtos" : "Oficina"}</b><br>${order ? (x.products || []).map(esc).join("<br>") : esc(x.course)}</div><div><b>Histórico de andamento</b><br>${(x.statusHistory?.length ? x.statusHistory : [{status:x.status,at:x.updated||x.created}]).map(v=>esc(v.status)+" · "+esc(new Date(v.at).toLocaleString("pt-BR",{timeZone:"America/Recife"}))).join("<br>")}</div><div><b>Avisos por e-mail</b><br>${x.notifyDemo?"Solicitados":"Não solicitados"}</div><div><b>Pagamento simulado</b><br>${esc(x.payment)} · ${money(x.total)}${order ? "<br>" + esc(x.delivery) : ""}</div>${order && x.contact ? "<div><b>Contato informado</b><br>" + esc(x.contact) + "</div>" : ""}</div><form class="form-grid" id="statusForm" style="margin-top:15px">${
      canceled
        ? "<p>"+(x.shipping&&["Simulado","Em preparação"].includes(x.status)?"Conclua a entrega antes de encerrar o pedido.":"Registro encerrado.")+"</p>"
        : selectField(
            "Status",
            "status",
            opts.map((s) => [s, s]),
            opts[0],
          )
    }<div class="form-footer"><button type="button" class="btn secondary" data-close-admin>Fechar</button>${canceled ? "" : '<button class="btn primary">Salvar status</button>'}</div></form>`,
  );
  if(order && x.shipping) renderDeliveryDetail(x);
  $("statusForm").onsubmit = async (e) => {
    e.preventDefault();
    if (canceled) return;
    let status = new FormData(e.target).get("status");
    const btn=e.target.querySelector("button.btn.primary"); if(btn.disabled)return;btn.disabled=true;
    try {await mutate({ kind: t, action: "status", ref: id, status });
    $("adminModal").close();
    renderAdmin();
    toast("Status atualizado");}catch(e){toast(e.message);}finally{btn.disabled=false;}
  };
}
document.addEventListener("click", (e) => {
  let t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.tab) nav(t.dataset.tab);
  if (t.dataset.adminPage) { tablePage=Number(t.dataset.adminPage); if(activeTab==="customers") loadCustomers(); else renderAdmin(); }
  if (t.dataset.new) editor(t.dataset.new);
  if (t.dataset.edit) editor(t.dataset.edit, Number(t.dataset.id));
  if (t.dataset.delete) deleteRecord(t.dataset.delete, Number(t.dataset.id));
  if (t.dataset.record) record(t.dataset.record, t.dataset.id);
  if (t.hasAttribute("data-close-admin")) $("adminModal").close();
});
window.addEventListener("hashchange", () => {
  let t = location.hash.slice(1);
  if (labels[t] && t !== activeTab) {
    activeTab = t;
    search = ""; tablePage=1;
    refresh();
  }
});
async function mutate(payload) {
  await api("admin", { ...payload, version: db.version });
  await loadStore(true);
  overview=await api("admin/overview");
}
refresh().catch(e=>toast(e.message));
$("logout").onclick = async () => {
  await api("logout", {});
  location.replace("/admin-login.html");
};
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});


let activity = null;
async function checkActivity() {
  if(document.hidden) return;
  try {
    const data = await api("admin/activity");
    const btn = $("activityButton");
    btn.hidden = false;
    btn.textContent = `Pendentes: ${data.orders} pedidos · ${data.enrollments} inscrições`;
    if(activity && (data.orders > activity.orders || data.enrollments > activity.enrollments)) toast("Nova atividade de teste na loja. Confira o painel.");
    activity = data;
  } catch { /* No claim of delivery when disconnected. */ }
}
$("activityButton").onclick = async () => { await refresh(); nav(activity?.orders ? "orders" : "enrollments"); };
checkActivity();
setInterval(checkActivity, 60000);
document.addEventListener("visibilitychange", checkActivity);

