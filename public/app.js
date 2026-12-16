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
  sort = "default";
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
  cat = Number(c) || 0;
  query = "";
  $("search").value = "";
  render();
  $("produtos").scrollIntoView({ behavior: "smooth" });
}
function render() {
  syncCart();
  if (cat && !db.cats.some((c) => c.id === cat)) cat = 0;
  $("storeNav").innerHTML =
    '<a href="#inicio">Início</a><a href="#produtos" data-cat="0">Todos os produtos</a>' +
    db.cats
      .map((c) => `<a href="#produtos" data-cat="${c.id}">${esc(c.n)}</a>`)
      .join("") +
    '<a class="nav-course" href="#oficinas">Cursos e oficinas</a>';
  $("categories").innerHTML = db.cats
    .map(
      (c) =>
        `<button class="category" data-cat="${c.id}"><img src="${asset(c.img)}" alt=""><strong>${esc(c.n)}</strong><small>${esc(c.desc)}</small></button>`,
    )
    .join("");
  $("filters").innerHTML = [{ id: 0, n: "Todos" }, ...db.cats]
    .map(
      (c) =>
        `<button class="chip ${c.id === cat ? "active" : ""}" data-cat="${c.id}">${esc(c.n)}</button>`,
    )
    .join("");
  $("productsTitle").textContent = query
    ? "Resultados para “" + query + "”"
    : cat
      ? catName(cat)
      : "Escolhas para o seu dia a dia";
  let filtered = db.items.filter(
    (i) =>
      i.active &&
      (!cat || i.cid === cat) &&
      (!query ||
        (i.n + " " + catName(i.cid) + " " + i.desc)
          .toLowerCase()
          .includes(query.toLowerCase())),
  );
  if (sort !== "default")
    filtered.sort((a, b) => (sort === "asc" ? a.p - b.p : b.p - a.p));
  $("products").innerHTML =
    filtered
      .map(
        (i) =>
          `<article class="product"><button class="product-image" data-detail="${i.id}" aria-label="Ver detalhes de ${esc(i.n)}"><img src="${asset(i.img)}" alt="${esc(i.n)}">${i.stock === 0 ? '<span class="stock-badge">Esgotado</span>' : ""}</button><div class="product-body"><small>${esc(catName(i.cid))}</small><h3><button class="name-btn" data-detail="${i.id}">${esc(i.n)}</button></h3><span class="price">${money(i.p)}</span><small class="stock-line">${i.stock > 0 ? "Disponível em estoque" : "Indisponível no momento"}</small><button class="btn primary" data-add="${i.id}" ${i.stock ? "" : "disabled"}>Adicionar ao carrinho</button></div></article>`,
      )
      .join("") ||
    '<p class="empty">Nenhum produto encontrado. Tente outra busca.</p>';
  $("workshops").innerHTML =
    db.courses
      .filter((c) => c.active)
      .map(
        (c) =>
          `<article class="workshop"><img src="${asset(c.img)}" alt="${esc(c.n)}"><div><small>${esc(c.date)}</small><h3>${esc(c.n)}</h3><p>${esc(c.desc)}</p><span class="price">${money(c.p)}</span><div class="availability">${slots(c) > 0 ? slots(c) + " vagas disponíveis" : "Turma lotada"}</div><button class="btn primary" data-course="${c.id}" ${slots(c) ? "" : "disabled"}>Quero me inscrever</button></div></article>`,
      )
      .join("") ||
    '<p class="empty">Nenhuma oficina disponível no momento.</p>';
  renderCart();
}
function renderCart() {
  syncCart();
  const list = listCart(),
    count = qtyCount();
  $("cartCount").textContent = count;
  $("drawerSubtitle").textContent =
    count === 1 ? "1 item na sua sacola" : count + " itens na sua sacola";
  $("cartBody").innerHTML = list.length
    ? `<p class="cart-intro">Revise seus itens antes de finalizar.</p>` +
      list
        .map(
          (i) =>
            `<div class="cart-row"><img src="${asset(i.img)}" alt=""><div><small>${esc(catName(i.cid))}</small><b>${esc(i.n)}</b><small>${money(i.p)} por unidade</small><div class="qty"><button data-change="${i.id}" data-delta="-1" aria-label="Diminuir quantidade">−</button><span>${cart[i.id]}</span><button data-change="${i.id}" data-delta="1" aria-label="Aumentar quantidade" ${cart[i.id] >= i.stock ? "disabled" : ""}>+</button></div></div><div class="cart-price"><strong>${money(i.p * cart[i.id])}</strong><button class="remove-btn" data-remove="${i.id}">Remover</button></div></div>`,
        )
        .join("")
    : '<div class="cart-empty"><div class="empty-bag">♡</div><h3>Sua sacola está vazia</h3><p>Que tal descobrir algo novo na nossa loja?</p><button class="btn secondary" data-close>Continuar comprando</button></div>';
  $("cartBottom").innerHTML = list.length
    ? `<div class="summary-line"><span>Subtotal</span><span>${money(cartTotal())}</span></div><div class="summary-line"><span>Entrega</span><span>A combinar</span></div><div class="total"><span>Total dos produtos</span><span>${money(cartTotal())}</span></div><button class="btn primary" id="checkout">Finalizar compra</button><button class="btn whatsapp-btn" id="whatsapp">Pedido pelo WhatsApp</button><button class="text-btn continue" data-close>Continuar comprando</button><small class="cart-safe">Ambiente de demonstração · sem cobranças reais</small>`
    : "";
}
function openCart() {
  renderCart();
  $("overlay").hidden = false;
  $("drawer").hidden = false;
  document.body.classList.add("drawer-open");
  $("drawer").querySelector(".close").focus();
}
function closeCart() {
  $("overlay").hidden = true;
  $("drawer").hidden = true;
  document.body.classList.remove("drawer-open");
}
function add(id, amount = 1) {
  let i = db.items.find((x) => x.id === id && x.active);
  if (!i || !i.stock) {
    toast("Produto indisponível");
    return false;
  }
  let q = (cart[id] || 0) + amount;
  if (q > i.stock) {
    toast("Você atingiu o limite de estoque");
    return false;
  }
  cart[id] = q;
  renderCart();
  toast("Produto adicionado à sacola");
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
      openCart();
    }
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
      )}<div class="total"><span>Total dos produtos</span><span>${money(total)}</span></div></div><h3>Dados do cliente</h3><b>${esc(db.user.name)}</b><label>Contato (opcional)<input name="contact" placeholder="Telefone"></label><h3>Recebimento</h3><label>Modalidade<select name="delivery" id="delivery"><option>Retirar na loja</option><option>Entrega (a combinar)</option></select></label><label id="addressLabel" hidden>Endereço<input name="address" placeholder="Endereço de exemplo"></label><h3>Forma de pagamento</h3><label>Pagamento<select name="payment"><option>Pix</option><option>Cartão de crédito</option></select></label><button class="btn primary">Simular pedido · ${money(total)}</button></form>`,
  );
  $("delivery").onchange = () => {
    $("addressLabel").hidden = $("delivery").selectedIndex === 0;
    $("addressLabel").querySelector("input").required =
      !$("addressLabel").hidden;
  };
  $("orderForm").onsubmit = async (e) => {
    e.preventDefault();
    let f = new FormData(e.target);
    await pending;
    await api("orders", {
      version: db.version,
      lines: cartLines(),
      contact: f.get("contact"),
      address: f.get("address"),
      payment: f.get("payment"),
      delivery: f.get("delivery"),
    });
    cart = {};
    await loadStore();
    render();
    openModal(
      "Pedido registrado",
      '<p>Consulte o pedido em Minha conta. O pagamento é simulado.</p><button class="btn primary" data-dismiss>Continuar comprando</button>',
    );
  };
}
function register(id) {
  if (!db.user) return login();
  let c = db.courses.find((x) => x.id === id && x.active);
  if (!c || !slots(c)) return toast("Turma indisponível");
  openModal(
    "Inscrição na oficina",
    `<div class="registration-info"><img src="${asset(c.img)}" alt=""><div><h3>${esc(c.n)}</h3><p>${esc(c.date)} · ${slots(c)} vagas</p><span class="price">${money(c.p)}</span></div></div><div class="notice">Use dados fictícios. Nenhuma inscrição ou pagamento real será enviado.</div><form class="form-grid" id="registration"><b>${esc(db.user.name)} · ${esc(db.user.email)}</b><label>Forma de pagamento<select name="payment"><option>Pix</option><option>Cartão de crédito</option></select></label><button class="btn primary">Simular inscrição · ${money(c.p)}</button></form>`,
  );
  $("registration").onsubmit = async (e) => {
    e.preventDefault();
    await api("enrollments", {
      version: db.version,
      courseId: id,
      payment: new FormData(e.target).get("payment"),
    });
    await loadStore();
    render();
    openModal(
      "Inscrição registrada",
      '<p>Consulte a inscrição em Minha conta. Pagamento simulado.</p><button class="btn primary" data-dismiss>Voltar às oficinas</button>',
    );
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
  if (t.dataset.add) add(Number(t.dataset.add));
  if (t.dataset.detail) detail(Number(t.dataset.detail));
  if (t.dataset.change) {
    let id = Number(t.dataset.change),
      delta = Number(t.dataset.delta);
    if (delta > 0) add(id);
    else {
      cart[id] = Math.max(0, (cart[id] || 0) - 1);
      renderCart();
    }
  }
  if (t.dataset.remove) {
    delete cart[t.dataset.remove];
    renderCart();
    toast("Item removido");
  }
  if (t.dataset.course) register(Number(t.dataset.course));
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
$("overlay").onclick = closeCart;
$("allBtn").onclick = () => setCat(0);
$("accountBtn").onclick = () =>
  !db.user
    ? login()
    : openModal(
        "Minha conta",
        `<p>${esc(db.user.name)} · ${esc(db.user.email)}</p><p>Identificador da conta <code>${esc(db.user.accountId)}</code></p><div class="account-actions"><button data-logout class="btn secondary">Sair da conta</button>${db.user.role==="customer" && db.googleAuth && !db.user.googleLinked ? '<button type="button" class="btn secondary" id="linkGoogle">Vincular Google</button>' : db.user.googleLinked ? '<span class="account-link-status">Google vinculado</span>' : ""}<button type="button" class="text-btn" id="copyAccount">Copiar identificador</button></div><h3>Pedidos recentes</h3>${
          db.orders
            .slice(0, 3)
            .map(
              (o) =>
                `<div class="notice">${esc(o.id)} · ${money(o.total)} · ${esc(o.status)}</div>`,
            )
            .join("") || "<p>Nenhum pedido registrado.</p>"
        }<h3>Inscrições recentes</h3>${
          db.enrollments
            .slice(0, 3)
            .map(
              (o) =>
                `<div class="notice">${esc(o.course)} · ${esc(o.status)}</div>`,
            )
            .join("") || "<p>Nenhuma inscrição registrada.</p>"
        }`,
      );
$("searchForm").onsubmit = (e) => {
  e.preventDefault();
  query = $("search").value.trim();
  cat = 0;
  render();
  $("produtos").scrollIntoView({ behavior: "smooth" });
};
$("sort").onchange = (e) => {
  sort = e.target.value;
  render();
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeCart();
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
    if (input.mode === "login") writeGuestCart(cart);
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
    <button class="btn primary" type="submit">${create ? "Criar minha conta" : "Entrar"}</button>
    <button type="button" class="text-btn" data-switch="${create ? "login" : "register"}">${create ? "Já tenho conta · Entrar" : "Ainda não tem conta? Cadastre-se"}</button></form>`,
  );
  passwordToggle($("accessPassword"), $("togglePassword"));
  $("googleLogin").onclick = () => googleStart({mode:"login"}, $("googleLogin"), $("authError"));
  $("access").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    $("authError").hidden = true;
    try {
      await api(create ? "register" : "login", Object.fromEntries(new FormData(e.target)));
      await start(true);
      $("modal").close();
      if (qtyCount()) openCart();
      else toast("Você entrou na loja");
    } catch (error) {
      $("authError").textContent = error.message;
      $("authError").hidden = false;
    } finally {
      btn.disabled = false;
    }
  };
}
async function start(merge = false) {
  await loadStore();
  const guest = cart;
  cart = db.user ? Object.fromEntries((db.user.cart || []).map((l) => [l.id, l.qty])) : guest;
  if (merge && db.user)
    for (const [k, v] of Object.entries(guest)) cart[k] = (cart[k] || 0) + v;
  document
    .querySelectorAll('a[href="admin.html"]')
    .forEach((a) => (a.hidden = db.user?.role !== "admin"));
  $("accountBtn").querySelector("small").textContent = db.user
    ? "Minha conta"
    : "Entrar";
  render();
  if (!merge && location.search.includes("entrar") && !db.user) login();
}
const googleResult = new URLSearchParams(location.search).get("google");
if (googleResult) history.replaceState(null, "", location.pathname + location.hash);
start(googleResult === "success").then(() => {
  const messages = {
    invalid: "Não foi possível validar o acesso com Google. Tente novamente.",
    cancelled: "A entrada com Google foi cancelada.",
    conflict: "Já existe uma conta ou vínculo diferente para esse e-mail. Entre com sua senha e vincule em Minha conta.",
    restricted: "Para acesso administrativo, entre com e-mail e senha.",
  };
  if (googleResult === "success" && db.user) { toast("Bem-vindo à loja!"); if(qtyCount())openCart(); }
  else if (googleResult === "linked") toast("Conta Google vinculada com sucesso");
  else if (messages[googleResult]) { if(db.user) toast(messages[googleResult]); else login(false,messages[googleResult]); }
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
