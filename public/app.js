const guestCartKey = "marilia.guestCart";
function readGuestCart() {
  try {
    const value = JSON.parse(sessionStorage.getItem(guestCartKey) || "{}");
    return Object.fromEntries(Object.entries(value).filter(([id,qty]) => /^\d+$/.test(id) && Number.isSafeInteger(qty) && qty>0));
  } catch { return {}; }
}
function writeGuestCart(value) {
  try { sessionStorage.setItem(guestCartKey, JSON.stringify(value)); } catch {}
}
function clearGuestCart() { try { sessionStorage.removeItem(guestCartKey); } catch {} }
let cart = readGuestCart(),
  cat = 0,
  query = "",
  sort = "default", page = 1;
const pageSize = 24;
let cartFeedbackTimer, drawerReturnFocus;
const motionAllowed = () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function updateFloatingCart(count) {
  const floating = $("floatingCart");
  const wasHidden = floating.hidden;
  floating.hidden = count === 0;
  $("floatingCount").textContent = count;
  $("floatingSubtotal").textContent = money(cartTotal());
  floating.setAttribute("aria-label", "Abrir carrinho: " + count + (count === 1 ? " item, " : " itens, ") + money(cartTotal()));
  document.body.classList.toggle("has-floating-cart", count > 0);
  if (wasHidden && count && motionAllowed()) {
    floating.animate([{opacity:0,transform:"translateY(14px) scale(.96)"},{opacity:1,transform:"translateY(0) scale(1)"}],{duration:230,easing:"ease-out"});
  }
  if (!count) {
    clearTimeout(cartFeedbackTimer);
    $("floatingLabel").textContent = "Meu carrinho";
    floating.classList.remove("just-added");
  }
}
function cartFeedback(item, amount) {
  $("cartAnnouncement").textContent = amount + " × " + item.n + " adicionado. " + qtyCount() + " itens no carrinho.";
  if (!$("drawer").hidden) return;
  const floating = $("floatingCart");
  $("floatingLabel").textContent = "Adicionado!";
  floating.classList.add("just-added");
  if (motionAllowed()) {
    floating.getAnimations().forEach(a=>a.cancel());
    floating.animate([{transform:"scale(1)"},{transform:"scale(1.055)"},{transform:"scale(1)"}],{duration:360,easing:"ease-out"});
    $("floatingCount").animate([{transform:"scale(.72)"},{transform:"scale(1.3)"},{transform:"scale(1)"}],{duration:320,easing:"ease-out"});
  }
  clearTimeout(cartFeedbackTimer);
  cartFeedbackTimer = setTimeout(()=> {
    $("floatingLabel").textContent = "Meu carrinho";
    floating.classList.remove("just-added");
  },1800);
}
const listCart = () =>
  db.items.filter((i) => i.active && i.stock > 0 && cart[i.id] > 0);
function syncCart() {
  for (const id of Object.keys(cart)) {
    const i = db.items.find((x) => x.id == id && x.active);
    if (!i || i.stock <= 0) delete cart[id];
    else cart[id] = Math.min(i.stock, Math.max(0, parseInt(cart[id]) || 0));
  }
  persist();
}
const cartTotal = () => listCart().reduce((s, i) => s + i.p * cart[i.id], 0);
const qtyCount = () => listCart().reduce((s, i) => s + cart[i.id], 0);
function setCat(c) {
  page = 1;
  cat = Number(c) || 0;
  query = "";
  $("search").value = "";
  render();
  showView("produtos");
}
let catalogGeneration=0, catalogReady=false;
async function render() {
  if (cat && !db.cats.some(c=>c.id===cat)) cat=0;
  const generation=++catalogGeneration;
  const ids=Object.keys(cart).filter(k=>Number(cart[k])>0).slice(0,100);
  const params=new URLSearchParams({page,category:cat,q:query.slice(0,100),sort});
  let result, selected;
  try { [result,selected]=await Promise.all([api("catalog?"+params),ids.length?api("catalog/items?"+new URLSearchParams({ids:ids.join(",")})):Promise.resolve({rows:[]})]); } catch(e) { if(generation===catalogGeneration) {toast(e.message); if(!catalogReady) $("products").textContent="Não foi possível carregar os produtos. Atualize a página para tentar novamente.";} return; }
  if(generation!==catalogGeneration) return;
  const rows=result.rows;
  db.items=[...new Map([...db.items.filter(i=>cart[i.id]>0),...selected.rows,...rows].map(i=>[i.id,i])).values()];
  // Remove unavailable cart references only after the authoritative lookup.
  const known=new Set([...selected.rows,...rows].map(i=>i.id));
  for(const k of ids) if(!known.has(Number(k))) {delete cart[k];db.items=db.items.filter(i=>i.id!==Number(k));}
  catalogReady=true;
  syncCart();
  if (cat && !db.cats.some((c) => c.id === cat)) cat = 0;
  $("navCategories").innerHTML = db.cats.map(c=>`<a href="#produtos" data-cat="${c.id}">${esc(c.n)} <span aria-hidden="true">→</span></a>`).join("");
  updateNavigation(document.body.dataset.view==="conta"?activeAccountTab:(document.body.dataset.view || "inicio"));
  $("categories").innerHTML = db.cats
    .map(
      (c) =>
        `<button class="category" data-cat="${c.id}"><img loading="lazy" decoding="async" src="${asset(c.img)}" alt=""><strong>${esc(c.n)} <span aria-hidden="true">→</span></strong></button>`,
    )
    .join("");
  $("filters").innerHTML = [{ id: 0, n: "Todos" }, ...db.cats]
    .map(
      (c) =>
        `<button class="chip ${c.id === cat ? "active" : ""}" data-cat="${c.id}" aria-pressed="${c.id === cat}">${esc(c.n)}</button>`,
    )
    .join("");
  $("productsTitle").textContent = query
    ? "Resultados para “" + query + "”"
    : cat
      ? catName(cat)
      : document.body.dataset.view === "inicio" ? "Produtos da loja" : "Todos os produtos";
  const pages=result.pages;
  page=result.page;
  $("catalogCount").textContent = result.total + (result.total === 1 ? " produto encontrado" : " produtos encontrados");
  $("products").innerHTML =
    rows
      .map(
        (i) =>
          `<article class="product"><button class="product-image" data-detail="${i.id}" aria-label="Ver detalhes de ${esc(i.n)}"><img loading="lazy" decoding="async" src="${asset(i.img)}" alt="${esc(i.n)}">${i.stock === 0 ? '<span class="stock-badge">Esgotado</span>' : ""}</button><div class="product-body"><small>${esc(catName(i.cid))}</small><h3><button class="name-btn" data-detail="${i.id}">${esc(i.n)}</button></h3><span class="price">${money(i.p)}</span><small class="stock-line">${i.stock > 0 ? "Disponível em estoque" : "Indisponível no momento"}</small><button class="btn primary" data-add="${i.id}" ${i.stock ? "" : "disabled"}>Adicionar ao carrinho</button></div></article>`,
      )
      .join("") ||
    '<p class="empty">Nenhum produto encontrado. Tente outra busca.</p>';
  $("catalogPager").innerHTML = result.total ? `<span>${result.total} produtos · Página ${page} de ${pages}</span><button class="btn secondary" data-page="${page-1}" ${page===1?"disabled":""}>Anterior</button><button class="btn secondary" data-page="${page+1}" ${page===pages?"disabled":""}>Próxima</button>` : "";
  $("workshops").innerHTML =
    db.courses
      .filter((c) => c.active)
      .map(
        (c) =>
          `<article class="workshop"><img src="${asset(c.img)}" alt="${esc(c.n)}"><div><small>${esc(c.date)}</small><h3>${esc(c.n)}</h3><p>${esc(c.desc)}</p><span class="price">${money(c.p)}</span><div class="availability">${slots(c) > 0 ? slots(c) + " vagas disponíveis" : "Turma lotada"}</div>${activeEnrollment(c.id) ? '<a class="btn secondary" href="#inscricoes">Ver minha inscrição</a>' : `<button class="btn primary" data-course="${c.id}" ${slots(c) ? "" : "disabled"}>Quero me inscrever</button>`}<button class="text-btn" data-share-course="${c.id}">Copiar link da oficina</button></div></article>`,
      )
      .join("") ||
    '<p class="empty">Nenhuma oficina disponível no momento.</p>';
  renderCart();
}
function renderCart() {
  if (!catalogReady) return;
  syncCart();
  const list = listCart(),
    count = qtyCount();
  $("cartCount").textContent = count;
  updateFloatingCart(count);
  $("drawerSubtitle").textContent =
    count === 1 ? "1 item na sua sacola" : count + " itens na sua sacola";
  $("cartBody").innerHTML = list.length
    ? `<p class="cart-intro">Revise os produtos e as quantidades.</p>` +
      list
        .map(
          (i) =>
            `<div class="cart-row"><img src="${asset(i.img)}" alt=""><div><small>${esc(catName(i.cid))}</small><b>${esc(i.n)}</b><small>${money(i.p)} por unidade</small><div class="qty"><button data-change="${i.id}" data-delta="-1" aria-label="Diminuir quantidade">−</button><span>${cart[i.id]}</span><button data-change="${i.id}" data-delta="1" aria-label="Aumentar quantidade" ${cart[i.id] >= i.stock ? "disabled" : ""}>+</button></div></div><div class="cart-price"><strong>${money(i.p * cart[i.id])}</strong><button class="remove-btn" data-remove="${i.id}">Remover</button></div></div>`,
        )
        .join("")
    : '<div class="cart-empty"><div class="empty-bag" aria-hidden="true"><span class="outline-icon bag-icon"></span></div><h3>Sua sacola está vazia</h3><p>Que tal descobrir algo novo na nossa loja?</p><button class="btn secondary" data-close>Continuar comprando</button></div>';
  $("cartBottom").innerHTML = list.length
    ? `<div class="summary-line"><span>Subtotal</span><span>${money(cartTotal())}</span></div><div class="summary-line"><span>Entrega</span><span>A combinar com a loja</span></div><div class="total"><span>Total dos produtos</span><span>${money(cartTotal())}</span></div><button class="btn primary" id="checkout">Finalizar compra</button><button class="btn whatsapp-btn" id="whatsapp">Pedido pelo WhatsApp</button><button class="text-btn continue" data-close>Continuar comprando</button><small class="cart-safe">Ambiente de demonstração · sem cobranças reais</small>`
    : "";
}
function openCart() {
  closeDepartments();
  if (!$("drawer").hidden) return;
  if (!catalogReady) return toast("Aguarde o carregamento dos produtos.");
  drawerReturnFocus = document.activeElement;
  renderCart();
  $("overlay").hidden = false;
  $("drawer").hidden = false;
  document.body.classList.add("drawer-open");
  $("cartBtn").setAttribute("aria-expanded","true");
  $("floatingCart").setAttribute("aria-expanded","true");
  for (const el of document.querySelectorAll("header,main,footer,.announcement,#floatingCart,.mobile-nav")) el.inert = true;
  if (motionAllowed()) $("drawer").animate([{transform:"translateX(100%)"},{transform:"translateX(0)"}],{duration:260,easing:"cubic-bezier(.2,.8,.2,1)"});
  $("drawer").querySelector(".close").focus();
}
function closeCart() {
  if ($("drawer").hidden) return;
  $("overlay").hidden = true;
  $("drawer").hidden = true;
  document.body.classList.remove("drawer-open");
  $("cartBtn").setAttribute("aria-expanded","false");
  $("floatingCart").setAttribute("aria-expanded","false");
  for (const el of document.querySelectorAll("header,main,footer,.announcement,#floatingCart,.mobile-nav")) el.inert = false;
  const target = drawerReturnFocus?.isConnected && !drawerReturnFocus.hidden ? drawerReturnFocus : $("cartBtn");
  target.focus({preventScroll:true});
  drawerReturnFocus = null;
}
function add(id, amount = 1) {
  let i = db.items.find((x) => x.id === id && x.active);
  if (!i || !i.stock) {
    toast("Produto indisponível");
    return false;
  }
  if (!cart[id] && Object.values(cart).filter(n=>n>0).length >=100) {toast("Limite de 100 produtos diferentes no carrinho.");return false;}
  let q = (cart[id] || 0) + amount;
  if (q > i.stock) {
    toast("Você atingiu o limite de estoque");
    return false;
  }
  cart[id] = q;
  renderCart();
  cartFeedback(i, amount);
  return true;
}
function openModal(title, content) {
  $("modalContent").innerHTML =
    `<div class="modal-body"><div class="modal-head"><h2>${esc(title)}</h2><button class="close" data-dismiss aria-label="Fechar">×</button></div>${content}</div>`;
  if (!$("modal").open) $("modal").showModal();
}
function detail(id) {
  let i = db.items.find((x) => x.id === id);
  if (!i) return;
  openModal(
    "Detalhes do produto",
    `<div class="detail"><img src="${asset(i.img)}" alt=""><div><small>${esc(catName(i.cid))}</small><h3>${esc(i.n)}</h3><p>${esc(i.desc)}</p><span class="price">${money(i.p)}</span><p>${i.stock ? "Em estoque" : "Esgotado"}</p><label>Quantidade <input id="detailQty" type="number" min="1" max="${i.stock}" value="1" ${i.stock ? "" : "disabled"}></label><button class="btn primary" id="detailAdd" ${i.stock ? "" : "disabled"}>Adicionar à sacola</button></div></div>`,
  );
  $("detailAdd").onclick = () => {
    let q = Number($("detailQty").value);
    if (!Number.isInteger(q) || q < 1 || q > i.stock)
      return toast("Informe uma quantidade válida");
    if (add(id, q)) {
      $("modal").close();
      $("floatingCart").focus({preventScroll:true});
    }
  };
}
function activeEnrollment(id) { return db.enrollments.some(e=>e.courseId===id && (e.live===true || ["Simulada","Confirmada"].includes(e.status))); }
function noticeChoice(){
  if(!db.notificationsEnabled || db.user?.role!=="customer")return "";
  if(!db.user.emailVerified)return '<small class="muted">Para receber e-mails de teste, vincule sua conta Google ou redefina a senha pelo e-mail cadastrado.</small>';
  return '<label class="notice-option"><input type="checkbox" name="notifyDemo" value="yes"> Quero receber avisos deste registro de demonstração no meu e-mail.</label>';
}
function requestReference() {
  let previous, reference;
  return payload => {
    const key = JSON.stringify(payload);
    if (key !== previous) { previous = key; reference = crypto.randomUUID(); }
    return { ...payload, version: db.version, requestId: reference };
  };
}
function checkout() {
  if (!db.user) {
    closeCart();
    return login();
  }
  if (!listCart().length) return;
  closeCart();
  const total = cartTotal();
  openModal(
    "Finalizar compra",
    `<div class="notice">Pedido de teste. Nenhum pagamento será processado.</div><form class="form-grid" id="orderForm"><div class="checkout-summary"><h3>Resumo do pedido</h3>${listCart()
      .map(
        (i) =>
          `<div class="summary-line"><span>${cart[i.id]} × ${esc(i.n)}</span><b>${money(i.p * cart[i.id])}</b></div>`,
      )
      .join(
        "",
      )}<div class="total"><span>Total dos produtos</span><span>${money(total)}</span></div></div><h3>Dados do cliente</h3><b>${esc(db.user.name)}</b><label>WhatsApp (opcional)<input name="contact" type="tel" autocomplete="tel" placeholder="(81) 99999-9999" maxlength="60"></label><h3>Recebimento</h3><label>Modalidade<select name="delivery" id="delivery"><option>Retirar na loja</option><option value="Uber Envios (a combinar)">Entrega via Uber Envios</option></select></label><fieldset id="addressLabel" class="delivery-address" hidden disabled><legend>Endereço de entrega (dados fictícios)</legend><p class="muted">A loja consultará o preço e você poderá aceitar ou recusar o frete. Não ocorre cobrança nem solicitação de Uber nesta demonstração.</p><div class="delivery-fields"><label>CEP<input name="cep" autocomplete="postal-code" inputmode="numeric" pattern="[0-9]{5}-?[0-9]{3}" placeholder="00000-000" required maxlength="9"></label><label>Número<input name="number" autocomplete="address-line2" required maxlength="20"></label></div><label>Rua / avenida<input name="street" autocomplete="address-line1" required maxlength="120"></label><label>Complemento (opcional)<input name="complement" maxlength="120"></label><label>Bairro<input name="district" autocomplete="address-level3" required maxlength="80"></label><div class="delivery-fields"><label>Cidade<input name="city" autocomplete="address-level2" required maxlength="80"></label><label>UF<select name="state" required><option value="">Selecione</option>${"AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ").map(uf=>'<option>'+uf+'</option>').join("")}</select></label></div><label>Referência (opcional)<input name="reference" maxlength="120"></label><label class="notice-option"><input type="checkbox" name="whatsappConsent" value="yes"> Autorizo a loja a enviar a cotação deste pedido pelo WhatsApp informado. Em teste, use apenas seu próprio número.</label><small>O endereço fica disponível à loja para cotação. A lojista poderá consultar a rota no Google Maps; nada é enviado automaticamente à Uber.</small></fieldset><h3>Forma de pagamento</h3><label>Pagamento<select name="payment"><option>Pix</option><option>Cartão de crédito</option></select></label>${noticeChoice()}<button class="btn primary">Simular pedido · ${money(total)}</button></form>`,
  );
  $("delivery").onchange = () => {
    $("addressLabel").hidden = $("delivery").selectedIndex === 0;
    $("addressLabel").disabled = $("addressLabel").hidden;
  };
  const orderReference = requestReference();
  $("orderForm").onsubmit = async (e) => {
    e.preventDefault();
    const submit = e.target.querySelector("button[type=submit],button:not([type])");
    if (submit.disabled) return; submit.disabled = true;
    try {
    let f = new FormData(e.target);
    await pending;
    const delivery=f.get("delivery");
    const destination=delivery.startsWith("Uber")?Object.fromEntries(["cep","street","number","district","city","state","complement","reference"].map(key=>[key,String(f.get(key)||"")])):null;
    const result=await api("orders", orderReference({
      lines: cartLines(),
      contact: f.get("contact"),
      whatsappConsent:f.get("whatsappConsent")==="yes",
      address: "",
      ...(destination?{destination}:{}),
      payment: f.get("payment"),
      delivery,
      notifyDemo:f.get("notifyDemo")==="yes",
    }));
    cart = {};
    openModal(
      "Pedido registrado",
      destination&&result.id ? '<div class="notice">Pedido de teste registrado. A loja poderá consultar o frete; acompanhe e aceite a cotação em Minha conta. Nenhuma cobrança ou Uber solicitado.</div><a class="btn primary" href="'+deliveryWhatsApp(result.id)+'" target="_blank" rel="noopener noreferrer">Avisar a loja pelo WhatsApp (opcional)</a><p><small>A mensagem contém apenas a referência. Você decide se deseja enviá-la.</small></p><button class="btn secondary" id="viewDeliveryOrder">Acompanhar pedido</button>' : '<p>Consulte o pedido em Minha conta. O pagamento é simulado.</p><button class="btn primary" data-dismiss>Continuar comprando</button>',
    );
    if($("viewDeliveryOrder"))$("viewDeliveryOrder").onclick=()=>{$("modal").close();showView("pedidos");};
    try { await loadStore(); await render(); } catch { toast("Pedido registrado. Atualize a página para conferir."); }
    } catch(err) { toast(err.message); } finally { submit.disabled=false; }
  };
}
function register(id) {
  if (!db.user) return login();
  if(activeEnrollment(id)){showView("inscricoes");return toast("Você já possui uma inscrição ativa nesta oficina.");}
  let c = db.courses.find((x) => x.id === id && x.active);
  if (!c || !slots(c)) return toast("Turma indisponível");
  openModal(
    "Inscrição na oficina",
    `<div class="registration-info"><img src="${asset(c.img)}" alt=""><div><h3>${esc(c.n)}</h3><p>${esc(c.date)} · ${slots(c)} vagas</p><span class="price">${money(c.p)}</span></div></div><div class="notice">Use dados fictícios. Nenhuma inscrição ou pagamento real será enviado.</div><form class="form-grid" id="registration"><b>${esc(db.user.name)} · ${esc(db.user.email)}</b><label>Forma de pagamento<select name="payment"><option>Pix</option><option>Cartão de crédito</option></select></label>${noticeChoice()}<button class="btn primary">Simular inscrição · ${money(c.p)}</button></form>`,
  );
  const enrollmentReference = requestReference();
  $("registration").onsubmit = async (e) => {
    e.preventDefault();
    const submit = e.target.querySelector("button[type=submit],button:not([type])");
    if (submit.disabled) return; submit.disabled = true;
    try {
    await api("enrollments", enrollmentReference({
      courseId: id,
      payment: new FormData(e.target).get("payment"),
      notifyDemo:new FormData(e.target).get("notifyDemo")==="yes",
    }));
    openModal(
      "Inscrição registrada",
      '<p>Consulte a inscrição em Minha conta. Pagamento simulado.</p><button class="btn primary" data-dismiss>Voltar às oficinas</button>',
    );
    try { await loadStore(); await render(); } catch { toast("Inscrição registrada. Atualize a página para conferir."); }
    } catch(err) { toast(err.message); } finally { submit.disabled=false; }
  };
}
function whatsapp() {
  closeCart();
  const msg =
    "Olá! Gostaria de fazer um pedido:\n" +
    listCart()
      .map((i) => cart[i.id] + " × " + i.n + " — " + money(i.p * cart[i.id]))
      .join("\n") +
    "\nTotal dos produtos: " +
    money(cartTotal());
  openModal(
    "Pedido pelo WhatsApp",
    `<p>Prévia demonstrativa. Copie o texto para conferir o pedido; para evitar pedidos fictícios, a demonstração não envia automaticamente.</p><div class="notice" style="white-space:pre-line">${esc(msg)}</div><button class="btn primary" id="copyOrder">Copiar mensagem</button>`,
  );
  $("copyOrder").onclick = async () => {
    try {
      await navigator.clipboard.writeText(msg);
      toast("Mensagem copiada");
    } catch {
      toast("Não foi possível copiar automaticamente");
    }
  };
}
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-logout]")) {
    await pending.catch(()=>{});
    await api("logout", {});
    clearGuestCart();
    location.replace("/");
    return;
  }
  if (e.target.closest("[data-switch]"))
    return login(
      e.target.closest("[data-switch]").dataset.switch === "register",
    );
  const t = e.target.closest("button,a");
  if (!t) return;
  if (t.hasAttribute("data-cat")) {
    e.preventDefault();
    setCat(t.dataset.cat);
  }
  if (t.tagName === "A" && t.hash && t.pathname === location.pathname && ["#inicio","#produtos","#oficinas","#conta","#pedidos","#inscricoes","#seguranca"].includes(t.hash) && !t.hasAttribute("data-cat")) { e.preventDefault(); showView(t.hash.slice(1)); }
  if (t.dataset.add && add(Number(t.dataset.add))) {
    t.classList.add("added-product");
    t.textContent = "Adicionado ✓";
    setTimeout(()=>{if(t.isConnected){t.classList.remove("added-product");t.textContent="Adicionar ao carrinho";}},1100);
  }
  if (t.dataset.detail) detail(Number(t.dataset.detail));
  if (t.dataset.change) {
    let id = Number(t.dataset.change),
      delta = Number(t.dataset.delta);
    if (delta > 0) add(id);
    else {
      cart[id] = Math.max(0, (cart[id] || 0) - 1);
      renderCart();
    }
    const button = $("drawer").querySelector(`[data-change="${id}"][data-delta="${delta}"]`);
    (button && !button.disabled ? button : $("drawer").querySelector(".close")).focus({preventScroll:true});
  }
  if (t.dataset.remove) {
    delete cart[t.dataset.remove];
    renderCart();
    toast("Item removido");
    $("drawer").querySelector(".close").focus({preventScroll:true});
  }
  if (t.dataset.page) { page = Number(t.dataset.page); render(); $("produtos").scrollIntoView({behavior:"smooth"}); }
  if (t.dataset.course) {
    const url = new URL(location.href);
    url.searchParams.set("oficina", t.dataset.course);
    url.hash = "oficinas";
    history.replaceState(null, "", url);
    register(Number(t.dataset.course));
  }
  if (t.dataset.shareCourse) {
    const link = new URL("/", location.origin);
    link.searchParams.set("oficina", t.dataset.shareCourse);
    link.hash = "oficinas";
    try { await navigator.clipboard.writeText(link.href); toast("Link copiado"); }
    catch { openModal("Link da oficina", `<label>Copie o endereço<input readonly value="${esc(link.href)}"></label>`); }
  }
  if (t.hasAttribute("data-close")) closeCart();
  if (t.hasAttribute("data-dismiss")) $("modal").close();
  if (t.id === "linkGoogle") linkGoogle();
  if (t.id === "copyAccount") {
    try { await navigator.clipboard.writeText(db.user.accountId); toast("Identificador copiado"); }
    catch { toast("Selecione e copie o identificador acima"); }
  }
  if (t.id === "checkout") checkout();
  if (t.id === "whatsapp") whatsapp();
});
$("cartBtn").onclick = openCart;
$("floatingCart").onclick = openCart;
$("overlay").onclick = closeCart;
$("allBtn").onclick = () => setCat(0);
let activeAccountTab = "conta";
const accountTabs = ["conta", "pedidos", "inscricoes", "seguranca"];
function closeDepartments(){ $("departmentMenu").open=false; }
function updateNavigation(view){
  const account=accountTabs.includes(view);
  document.querySelectorAll("#storeNav a,.mobile-nav a").forEach(a=>{
    const target=a.hash.slice(1), category=a.hasAttribute("data-cat");
    const mobile=a.closest(".mobile-nav");
    const current=(target===view||(mobile&&target==="conta"&&account))&&(!category||mobile||Number(a.dataset.cat)===cat);
    if(current)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");
  });
  $("departmentMenu").classList.toggle("selected",view==="produtos"&&cat!==0);
}
document.addEventListener("click", e=>{if(!$("departmentMenu").contains(e.target))closeDepartments();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("departmentMenu").open){closeDepartments();$("departmentMenu").querySelector("summary").focus();}});
function showView(view, push = true) {
  if (!["inicio","produtos","oficinas",...accountTabs].includes(view)) view = "inicio";
  if (push && location.hash !== "#" + view) history.pushState(null, "", "#" + view);
  const account = accountTabs.includes(view);
  const previousView=document.body.dataset.view;
  document.body.dataset.view = account ? "conta" : view;
  if(view==="inicio"&&previousView&&previousView!=="inicio"&&(cat||query||page!==1||sort!=="default")){cat=0;query="";page=1;sort="default";$("search").value="";$("sort").value="default";render();}
  $("inicio").hidden = view !== "inicio";
  $("departamentos").hidden = view !== "inicio";
  $("produtos").hidden = !["inicio","produtos"].includes(view);
  $("oficinas").hidden = !["inicio","oficinas"].includes(view);
  $("conta").hidden = !account;
  $("atendimento").hidden = account;
  closeDepartments();
  updateNavigation(view);
  if(view==="inicio") $("productsTitle").textContent="Produtos da loja";
  else if(view==="produtos" && !cat && !query) $("productsTitle").textContent="Todos os produtos";
  if (account) { activeAccountTab = view; accountView(); }
  window.scrollTo({top:0,behavior:"instant"});
}
window.addEventListener("hashchange",()=>showView(location.hash.slice(1)||"inicio",false));
window.addEventListener("popstate",()=>showView(location.hash.slice(1)||"inicio",false));
async function accountView() {
  const panel = $("accountPanel");
  const selected = activeAccountTab;
  if (!db.user) {
    panel.innerHTML = '<div class="account-welcome"><div><h1>Minha conta</h1><p>Entre para acompanhar seus pedidos, suas inscrições e salvar seu carrinho.</p></div><button class="btn primary" id="accountLogin">Entrar ou criar conta</button></div>';
    $("accountLogin").onclick = ()=>login();
    return;
  }
  try { await loadStore(); } catch(e) { toast(e.message); return; }
  if (selected !== activeAccountTab || $("conta").hidden) return;
  if (!db.user) { return accountView(); }
  const timeline = o => (o.statusHistory?.length ? o.statusHistory : [{status:o.status,at:o.updated||o.created}]).map(x=>'<li><strong>'+esc(x.status)+'</strong> · '+esc(new Date(x.at).toLocaleString("pt-BR",{timeZone:"America/Recife"}))+'</li>').join("");
  const deliveryDetail=o=>o.shipping?'<div class="delivery-summary"><b>Entrega via Uber Envios · demonstração</b><p>'+esc(o.status==="Cancelado"?"Pedido cancelado":shippingLabel(o.shipping.stage))+'</p><p>Destino: '+esc(shippingDestination(o.shipping.destination))+'</p><p>Frete: <strong>'+shippingMoney(o.shipping)+'</strong>'+(Number.isInteger(o.shipping.feeCents)?' · Produtos + frete: '+shippingTotal(o):'')+'</p>'+ (o.shipping.stage==="awaiting_customer"&&o.status!=="Cancelado"?'<div class="delivery-actions"><button class="btn primary" data-delivery-action="accept" data-id="'+esc(o.id)+'">Aceitar frete de teste</button><button class="btn secondary" data-delivery-action="decline" data-id="'+esc(o.id)+'">Recusar frete</button></div>':'')+'<p><small>Nenhuma entrega real solicitada pelo sistema.</small></p></div>':'';
  const historyRows = (rows, isOrder) => rows.map(o => `<details class="history-card"><summary><span><strong>${esc(isOrder ? "Pedido " + o.id.slice(0,8) : o.course)}</strong><small>${formatDate(o.created)}</small></span><span><strong>${money(o.total)}</strong><small class="history-status">${esc(o.status)}</small></span></summary><p>Registrado em ${formatDate(o.created)}${o.updated ? " · Atualizado em " + formatDate(o.updated) : ""}</p>${isOrder ? "<p>" + (o.products || []).map(esc).join(" · ") + "</p>" : ""}${isOrder?deliveryDetail(o):""}${!isOrder&&o.courseDate ? "<p>Turma: "+esc(o.courseDate)+"</p>" : ""}<h4>Histórico de andamento</h4><ol class="history-timeline">${timeline(o)}</ol><p>${o.notifyDemo?"Avisos por e-mail solicitados · sujeitos ao envio":"Sem avisos por e-mail"}</p><p>Pagamento simulado · nenhuma cobrança real</p></details>`).join("") || '<div class="account-empty"><h3>Nenhum registro por enquanto</h3><p>Seus registros aparecerão aqui.</p><a href="'+(isOrder?'#produtos':'#oficinas')+'" class="btn secondary">'+(isOrder?'Explorar produtos':'Conhecer oficinas')+'</a></div>';
  const tabs = [["conta","Visão geral"],["pedidos","Meus pedidos"],["inscricoes","Minhas inscrições"],["seguranca","Dados e segurança"]];
  const security = `<h2>Dados e segurança</h2><div class="account-data"><b>Nome completo</b><span>${esc(db.user.name)}</span><b>E-mail</b><span>${esc(db.user.email)} · ${db.user.emailVerified?"Verificado":"Não verificado"}</span></div><div class="account-actions"><button id="editProfile" class="btn secondary">Editar nome</button><button id="revokeSessions" class="btn secondary">Encerrar outras sessões</button>${db.user.hasPassword ? '<button id="changePassword" class="btn secondary">Alterar senha</button>' : ""}${db.user.role==="customer" && db.googleAuth && !db.user.googleLinked ? '<button class="btn secondary" id="linkGoogle">Vincular Google</button>' : db.user.googleLinked ? '<span>Google vinculado</span>' : ""}</div><details><summary>Identificador da conta</summary><code>${esc(db.user.accountId)}</code><button class="text-btn" id="copyAccount">Copiar identificador</button></details>`;
  const content = selected === "pedidos" ? '<h2>Meus pedidos</h2>'+historyRows(db.orders,true) : selected === "inscricoes" ? '<h2>Minhas inscrições</h2>'+historyRows(db.enrollments,false) : selected === "seguranca" ? security : `<h2>Olá, ${esc(db.user.name.split(" ")[0])}!</h2><div class="account-stats"><a href="#pedidos"><strong>${db.orders.length}</strong><span>Meus pedidos →</span></a><a href="#inscricoes"><strong>${db.enrollments.length}</strong><span>Minhas inscrições →</span></a><a href="#seguranca"><strong>Perfil</strong><span>Dados e segurança →</span></a></div><h3>Pedidos recentes</h3>${historyRows(db.orders.slice(0,3),true)}`;
  panel.innerHTML = `<h1>Minha conta</h1><div class="account-layout"><aside class="account-sidebar"><div class="account-identity"><span class="account-avatar">${esc(db.user.name.slice(0,1).toUpperCase())}</span><div><strong>${esc(db.user.name)}</strong><small>${esc(db.user.email)}</small></div></div><div class="account-tabs">${tabs.map(([id,label])=>`<a href="#${id}" ${id===selected?'aria-current="page"':''}>${label}<span>›</span></a>`).join("")}</div>${db.user.role==="admin"?'<a class="btn secondary" href="admin.html">Painel administrativo</a>':""}<button data-logout class="text-btn logout-btn">Sair da conta</button></aside><div class="account-content">${content}<button class="text-btn" id="refreshAccount">Atualizar informações</button></div></div>`;
  $("refreshAccount").onclick = accountView;
  panel.querySelectorAll("[data-delivery-action]").forEach(button=>button.onclick=async()=>{
    const order=db.orders.find(o=>o.id===button.dataset.id);if(!order?.shipping)return;
    const group=button.closest(".delivery-actions");group.querySelectorAll("button").forEach(b=>b.disabled=true);
    try{await api("orders/delivery",{id:order.id,revision:order.shipping.revision,action:button.dataset.deliveryAction});await accountView();toast("Frete atualizado.");}
    catch(e){toast(e.message);group.querySelectorAll("button").forEach(b=>b.disabled=false);}
  });
  if ($("editProfile")) $("editProfile").onclick = () => {
    openModal("Editar nome", `<form id="profileForm" class="form-grid"><label>Nome completo<input name="name" required maxlength="100" value="${esc(db.user.name)}"></label><button class="btn primary">Salvar</button></form>`);
    $("profileForm").onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector("button"); btn.disabled = true;
      try { await api("account", Object.fromEntries(new FormData(e.target)), "PATCH"); $("modal").close(); await accountView(); toast("Nome atualizado"); }
      catch(err) { toast(err.message); } finally { btn.disabled = false; }
    };
  };
  if ($("revokeSessions")) $("revokeSessions").onclick=()=>{
    openModal("Encerrar outras sessões",'<p>Outros dispositivos serão desconectados. Este dispositivo permanecerá conectado.</p><button class="btn primary" id="confirmRevoke">Encerrar sessões</button>');
    $("confirmRevoke").onclick=async()=>{const b=$("confirmRevoke");b.disabled=true;try{const r=await api("account/sessions/revoke",{});$("modal").close();toast(r.revoked+" sessões encerradas");}catch(e){toast(e.message);}finally{b.disabled=false;}};
  };
  if ($("changePassword")) $("changePassword").onclick = () => {
    openModal("Alterar senha", '<form class="form-grid" id="passwordForm"><p>Ao alterar sua senha, todas as sessões serão encerradas.</p><label>Senha atual<input name="current" type="password" autocomplete="current-password" required minlength="12" maxlength="128"></label><label>Nova senha<input name="next" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><label>Confirme a nova senha<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><button class="btn primary">Alterar senha e sair</button></form>');
    $("passwordForm").onsubmit = async e => {
      e.preventDefault();
      const {current,next,confirm} = Object.fromEntries(new FormData(e.target));
      if (next !== confirm) return toast("As senhas não conferem");
      const btn = e.target.querySelector("button"); btn.disabled = true;
      try { await pending.catch(()=>{}); await api("account/password",{current,next}); clearGuestCart(); location.replace("/?entrar=1"); }
      catch(err) { toast(err.message); } finally { btn.disabled = false; }
    };
  };
}
$("accountBtn").onclick = () => showView("conta");
$("searchForm").onsubmit = (e) => {
  e.preventDefault();
  page = 1;
  query = $("search").value.trim().slice(0,100);
  cat = 0;
  render();
  showView("produtos");
};
$("sort").onchange = (e) => {
  page = 1;
  sort = e.target.value;
  render();
};
document.addEventListener("keydown", (e) => {
  if ($("drawer").hidden) return;
  if (e.key === "Escape") { e.preventDefault(); closeCart(); }
  if (e.key === "Tab") {
    const controls = [...$("drawer").querySelectorAll("button:not(:disabled), a[href], input:not(:disabled)")];
    const first=controls[0], last=controls.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  }
});
let pending = Promise.resolve(),
  lastCart = "";
function cartLines() {
  return listCart().map((i) => ({ id: i.id, qty: cart[i.id] }));
}
function persist() {
  if (!db.user) { writeGuestCart(cart); return; }
  clearGuestCart();
  const lines = cartLines(),
    key = JSON.stringify(lines);
  if (key === lastCart) return;
  lastCart = key;
  pending = pending
    .catch(() => {})
    .then(() => api("cart", lines, "PUT"))
    .catch((e) => {
      lastCart = "";
      toast("Falha ao sincronizar a sacola. Atualize a página.");
      throw e;
    });
}
async function googleStart(input, button, errorEl) {
  button.disabled = true;
  try {
    if (input.mode === "login") { writeGuestCart(cart); try { sessionStorage.setItem("marilia.course", new URLSearchParams(location.search).get("oficina") || ""); sessionStorage.setItem("marilia.returnView", location.hash.slice(1)); } catch {} }
    const result = await api("auth/google/start", input);
    const url = new URL(result.url);
    if (url.origin !== "https://accounts.google.com") throw Error("Endereço de login inválido");
    location.assign(url.href);
  } catch (e) {
    errorEl.textContent = e.message;
    errorEl.hidden = false;
    button.disabled = false;
  }
}
function passwordToggle(input, button) {
  button.onclick = () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? "Ocultar" : "Mostrar";
    button.setAttribute("aria-pressed", String(show));
  };
}
function linkGoogle() {
  openModal("Vincular sua conta Google", `<p class="auth-intro">Confirme a senha da loja e escolha a conta Google com o mesmo e-mail.</p><form id="googleLinkForm" class="form-grid"><label>Senha atual<input name="password" type="password" autocomplete="current-password" required minlength="12" maxlength="128"></label><p class="auth-error" id="linkError" role="alert" hidden></p><button class="btn primary">Vincular conta Google</button></form>`);
  $("googleLinkForm").onsubmit = (e) => {
    e.preventDefault();
    googleStart({mode:"link",password:new FormData(e.target).get("password")},e.target.querySelector("button"),$("linkError"));
  };
}
function recoveryRequest() {
  openModal("Recuperar senha", '<form id="recoveryForm" class="form-grid"><p>Informe o e-mail cadastrado. Caso seja elegível, você receberá um link válido por 20 minutos.</p><label>E-mail<input name="email" type="email" autocomplete="email" required maxlength="254"></label><button class="btn primary">Enviar link</button><button type="button" id="backLogin" class="text-btn">Voltar ao login</button></form>');
  $("backLogin").onclick = () => login();
  $("recoveryForm").onsubmit = async e => {
    e.preventDefault(); const b=e.target.querySelector("button"); if(b.disabled)return; b.disabled=true;
    try {
      await api("auth/recovery/request", {email:new FormData(e.target).get("email")});
      openModal("Confira seu e-mail", '<p>Se houver uma conta elegível, enviaremos as instruções. Confira a caixa de spam. Contas Google e administrativas usam seus próprios meios de acesso.</p><button class="btn primary" id="backLogin">Voltar ao login</button>');
      $("backLogin").onclick=()=>login();
    } catch(err){toast(err.message);} finally{b.disabled=false;}
  };
}
function recoveryReset(token) {
  openModal("Criar nova senha", '<form id="resetForm" class="form-grid"><label>Nova senha<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><label>Confirme a senha<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><button class="btn primary">Redefinir senha</button></form>');
  $("resetForm").onsubmit=async e=>{
    e.preventDefault();const b=e.target.querySelector("button"); if(b.disabled)return;
    const {password,confirm}=Object.fromEntries(new FormData(e.target));
    if(password!==confirm)return toast("As senhas não conferem");
    b.disabled=true;
    try{
      await api("auth/recovery/reset",{token,password});
      location.replace("/?entrar=1");
    }catch(err){toast(err.message);}finally{b.disabled=false;}
  };
}
function login(create = false, message = "") {
  openModal(
    create ? "Crie sua conta" : "Bem-vindo à loja",
    `<div class="auth-intro"><p>${create ? "Cadastre-se para salvar sua sacola e acompanhar suas compras." : "Entre para acompanhar seus pedidos, inscrições e sua sacola."}</p></div>
    <button class="google-btn" id="googleLogin" type="button" ${db.googleAuth ? "" : "disabled"}><span class="google-letter" aria-hidden="true">G</span><span>Continuar com Google</span></button>
    ${db.googleAuth ? "" : '<small class="auth-hint">Google será ativado após a configuração da loja.</small>'}
    <div class="auth-divider"><span>ou continue com e-mail</span></div>
    <form id="access" class="form-grid">${create ? '<label>Nome completo<input name="name" autocomplete="name" required maxlength="100"></label>' : ""}
    <label>E-mail<input name="email" type="email" required maxlength="254" autocomplete="email" placeholder="Seu e-mail"></label>
    <label>Senha<div class="password-field"><input id="accessPassword" name="password" autocomplete="${create ? "new-password" : "current-password"}" type="password" required minlength="12" maxlength="128" placeholder="Mínimo de 12 caracteres"><button id="togglePassword" type="button" class="text-btn" aria-pressed="false">Mostrar</button></div></label>
    <p class="auth-error" id="authError" role="alert" ${message ? "" : "hidden"}>${esc(message)}</p>
    <a id="adminAccessLink" class="btn secondary" href="/admin-login.html" hidden>Acessar painel administrativo</a>
    <button class="btn primary" type="submit">${create ? "Criar minha conta" : "Entrar"}</button>
    ${!create && db.recoveryEnabled ? '<button type="button" class="text-btn" id="forgotPassword">Esqueci minha senha</button>' : ""}
    <button type="button" class="text-btn" data-switch="${create ? "login" : "register"}">${create ? "Já tenho conta · Entrar" : "Ainda não tem conta? Cadastre-se"}</button></form>`,
  );
  passwordToggle($("accessPassword"), $("togglePassword"));
  if ($("forgotPassword")) $("forgotPassword").onclick = recoveryRequest;
  $("googleLogin").onclick = () => googleStart({mode:"login"}, $("googleLogin"), $("authError"));
  $("access").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    $("authError").hidden = true;
    $("adminAccessLink").hidden = true;
    try {
      await api(create ? "register" : "login", Object.fromEntries(new FormData(e.target)));
      await start(true);
      $("modal").close();
      if (!openLinkedCourse()) { if (!$("conta").hidden) { await accountView(); toast("Você entrou na loja"); } else if (qtyCount()) openCart(); else toast("Você entrou na loja"); }
    } catch (error) {
      const needsAdminVerification = !create && error.message === "Informe o código do autenticador ou de recuperação.";
      $("adminAccessLink").hidden = !needsAdminVerification;
      $("authError").textContent = needsAdminVerification ? "Use o painel administrativo para concluir o acesso com segurança." : error.message;
      $("authError").hidden = false;
    } finally {
      btn.disabled = false;
    }
  };
}
async function start(merge = false) {
  catalogReady=false;
  await loadStore();
  const guest = cart;
  cart = db.user ? Object.fromEntries((db.user.cart || []).map((l) => [l.id, l.qty])) : guest;
  if (merge && db.user)
    for (const [k, v] of Object.entries(guest)) cart[k] = (cart[k] || 0) + v;
  cart=Object.fromEntries(Object.entries(cart).slice(0,100));
  document
    .querySelectorAll('a[href="admin.html"]')
    .forEach((a) => (a.hidden = db.user?.role !== "admin"));
  $("accountGreeting").textContent = db.user ? "Olá, " + db.user.name.split(" ")[0] : "Entrar ou cadastrar";
  await render();
  if (!merge && location.search.includes("entrar") && !db.user) login();
}
function openLinkedCourse() {
  const url = new URL(location.href);
  let selected = url.searchParams.get("oficina");
  try { selected ||= sessionStorage.getItem("marilia.course"); sessionStorage.removeItem("marilia.course"); } catch {}
  if (!selected) return false;
  if (!db.courses.some(c=>c.id===Number(selected) && c.active)) { toast("Oficina indisponível"); return false; }
  url.searchParams.set("oficina", selected);
  url.hash = "oficinas"; history.replaceState(null,"",url);
  showView("oficinas");
  register(Number(selected)); return true;
}
const recoveryToken = /^#redefinir=([a-f0-9]{64})$/.exec(location.hash)?.[1];
if (recoveryToken) history.replaceState(null,"",location.pathname+location.search);
const googleResult = new URLSearchParams(location.search).get("google");
if (googleResult) history.replaceState(null, "", location.pathname + location.hash);
start(googleResult === "success").then(() => {
  let initialView = location.hash.slice(1)||"inicio";
  if (googleResult === "success") { try { const previous = sessionStorage.getItem("marilia.returnView"); if (accountTabs.includes(previous)) initialView=previous; sessionStorage.removeItem("marilia.returnView"); } catch {} }
  showView(initialView, initialView !== (location.hash.slice(1)||"inicio"));
  if(recoveryToken) { if(db.recoveryEnabled) recoveryReset(recoveryToken); else toast("Recuperação indisponível. Fale com a loja."); return; }
  const messages = {
    invalid: "Não foi possível validar o acesso com Google. Tente novamente.",
    cancelled: "A entrada com Google foi cancelada.",
    conflict: "Já existe uma conta ou vínculo diferente para esse e-mail. Entre com sua senha e vincule em Minha conta.",
    restricted: "Para acesso administrativo, entre com e-mail e senha.",
  };
  if (googleResult === "success" && db.user) { toast("Bem-vindo à loja!"); if(!openLinkedCourse() && qtyCount() && $("conta").hidden)openCart(); }
  else if (googleResult === "linked") toast("Conta Google vinculada com sucesso");
  else if (messages[googleResult]) { if(db.user) toast(messages[googleResult]); else login(false,messages[googleResult]); }
  else if (!googleResult && new URLSearchParams(location.search).has("oficina")) openLinkedCourse();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});



