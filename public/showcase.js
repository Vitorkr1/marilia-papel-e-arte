// Vitrine visual: nenhuma chamada externa ou alteração de produtos/estoque.
(() => {
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const hero = document.getElementById("heroCarousel");
  const products = document.getElementById("products");
  const controls = document.getElementById("shelfControls");
  const track = document.getElementById("shelfTrack");
  const previous = document.getElementById("shelfPrev");
  const next = document.getElementById("shelfNext");
  const heroPlay = document.getElementById("heroPlay");
  const shelfPlay = document.getElementById("shelfPlay");
  const slides = [...hero.querySelectorAll("[data-slide]")];
  const dots = [...hero.querySelectorAll("[data-slide-to]")];
  let active = 0, heroPaused = motion.matches, shelfPaused = motion.matches;
  let heroHover = false, shelfHover = false;
  let lastInteraction = 0, lastSlide = Date.now();
  const home = () => document.body.dataset.view === "inicio";
  const visible = el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  };
  const free = () => !document.hidden && !document.querySelector("dialog[open],#drawer:not([hidden])");
  function setPlay(button, paused, name) {
    button.textContent = paused ? "▷" : "Ⅱ";
    button.setAttribute("aria-pressed", String(paused));
    button.setAttribute("aria-label", (paused ? "Reproduzir " : "Pausar ") + name);
  }
  function slideTo(index) {
    active = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => { slide.hidden = i !== active; });
    dots.forEach((dot, i) => { if (i === active) dot.setAttribute("aria-current","true"); else dot.removeAttribute("aria-current"); });
    lastSlide = Date.now();
  }
  hero.addEventListener("click", event => {
    const step = event.target.closest("[data-hero-step]");
    const dot = event.target.closest("[data-slide-to]");
    if (step) slideTo(active + Number(step.dataset.heroStep));
    if (dot) slideTo(Number(dot.dataset.slideTo));
  });
  hero.addEventListener("mouseenter", () => heroHover = true);
  hero.addEventListener("mouseleave", () => heroHover = false);
  heroPlay.addEventListener("click", () => { heroPaused = !heroPaused; lastSlide = Date.now(); setPlay(heroPlay, heroPaused, "destaques"); });
  let touchStart = null;
  hero.addEventListener("touchstart", e => { touchStart = e.touches[0]?.clientX ?? null; }, {passive:true});
  hero.addEventListener("touchend", e => {
    if (touchStart === null) return;
    const delta = (e.changedTouches[0]?.clientX ?? touchStart) - touchStart;
    if (Math.abs(delta) > 65) slideTo(active + (delta < 0 ? 1 : -1));
    touchStart = null;
  }, {passive:true});
  function updateShelf() {
    const max = products.scrollWidth - products.clientWidth;
    const enabled = home() && products.querySelector(".product") && max > 3;
    controls.hidden = !enabled;
    track.hidden = !enabled;
    if (!enabled) return;
    previous.disabled = products.scrollLeft <= 3;
    next.disabled = products.scrollLeft >= max - 3;
    const marker = track.firstElementChild;
    const width = Math.min(100, products.clientWidth / products.scrollWidth * 100);
    marker.style.width = width + "%";
    marker.style.marginLeft = (Math.max(0, products.scrollLeft) / max * (100-width)) + "%";
  }
  function move(direction, automatic = false) {
    if (!home()) return;
    const cards = products.querySelectorAll(".product");
    if (cards.length < 2) return;
    const gap = parseFloat(getComputedStyle(products).columnGap) || 0;
    const distance = cards[0].getBoundingClientRect().width + gap;
    const max = products.scrollWidth - products.clientWidth;
    const left = automatic && products.scrollLeft >= max - 3 ? 0 : products.scrollLeft + direction * distance;
    products.scrollTo({left: Math.max(0, Math.min(max,left)), behavior: motion.matches ? "instant" : "smooth"});
    lastInteraction = Date.now();
  }
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  shelfPlay.addEventListener("click", () => { shelfPaused = !shelfPaused; lastInteraction = Date.now(); setPlay(shelfPlay, shelfPaused, "carrossel de produtos"); });
  const shelf = document.getElementById("produtos");
  shelf.addEventListener("mouseenter", () => shelfHover = true);
  shelf.addEventListener("mouseleave", () => shelfHover = false);
  products.addEventListener("pointerdown", () => lastInteraction = Date.now(), {passive:true});
  products.addEventListener("scroll", () => { lastInteraction = Date.now(); updateShelf(); }, {passive:true});
  new MutationObserver(updateShelf).observe(products,{childList:true});
  new MutationObserver(() => { products.scrollLeft = 0; requestAnimationFrame(updateShelf); }).observe(document.body,{attributes:true,attributeFilter:["data-view"]});
  window.addEventListener("resize", updateShelf);
  if (window.ResizeObserver) new ResizeObserver(updateShelf).observe(products);
  motion.addEventListener("change", e => {
    if (e.matches) { heroPaused = shelfPaused = true; setPlay(heroPlay,true,"destaques"); setPlay(shelfPlay,true,"carrossel de produtos"); }
  });
  setPlay(heroPlay, heroPaused, "destaques");
  setPlay(shelfPlay, shelfPaused, "carrossel de produtos");
  updateShelf();
  window.setInterval(() => {
    if (!home() || !free()) return;
    if (!heroPaused && !heroHover && !hero.contains(document.activeElement) && visible(hero) && Date.now()-lastSlide >= 6500) slideTo(active+1);
    if (!shelfPaused && !shelfHover && !shelf.contains(document.activeElement) && !controls.hidden && visible(products) && Date.now()-lastInteraction >= 6500) move(1,true);
  }, 1000);
})();
