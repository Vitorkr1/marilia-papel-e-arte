import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const BASE = "https://api.nuvemshop.com.br/2025-03";

export function createNuvemshopClient({
  storeId, accessToken, userAgent, fetchImpl = fetch, pause = sleep,
} = {}) {
  if (!/^[1-9]\d{0,19}$/.test(String(storeId ?? "")) ||
      typeof accessToken !== "string" || !accessToken.trim() || /\s/.test(accessToken) ||
      typeof userAgent !== "string" || !userAgent.trim() || /[\r\n]/.test(userAgent))
    throw new Error("Configure NUVEMSHOP_STORE_ID, NUVEMSHOP_ACCESS_TOKEN e NUVEMSHOP_USER_AGENT.");

  async function get(path, query = {}) {
    // Only internal fixed endpoints; no forwarding arbitrary URLs or redirects.
    const url = new URL(BASE + "/" + storeId + path);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    for (let attempt = 0; attempt < 4; attempt++) {
      let response;
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: {
            Authorization: "Bearer " + accessToken,
            "User-Agent": userAgent,
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        if (attempt === 3) throw new Error("Nuvemshop indisponível (rede ou timeout).");
        await pause(1000 * 2 ** attempt);
        continue;
      }
      if (response.ok) return { data: await response.json(), headers: response.headers };
      // Never log upstream bodies or tokens; retry only safe reads.
      if (response.status !== 429 && response.status < 500 || attempt === 3)
        throw new Error("Nuvemshop HTTP " + response.status);
      const retryAfter = response.headers.get("retry-after");
      const seconds = retryAfter === null ? NaN : Number(retryAfter);
      const retryMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      if (Number.isFinite(retryMs) && retryMs > 60000)
        throw new Error("Nuvemshop solicitou pausa superior a 60 segundos; tente mais tarde.");
      await pause(Math.max(1000 * 2 ** attempt, Number.isFinite(retryMs) ? retryMs : 0));
    }
  }

  async function* products({ pageSize = 100, maxPages = 1000 } = {}) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200 ||
        !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10000)
      throw new Error("Paginação inválida.");
    const seen = new Set();
    for (let page = 1; page <= maxPages; page++) {
      // Respect the documented default 2 requests/second ceiling.
      if (page > 1) await pause(600);
      const { data, headers } = await get("/products", { page, per_page: pageSize });
      if (!Array.isArray(data) || data.length > pageSize)
        throw new Error("Resposta de catálogo inesperada.");
      for (const product of data) {
        if (!Number.isSafeInteger(product?.id) || product.id < 1)
          throw new Error("Produto sem ID válido.");
        if (seen.has(product.id))
          throw new Error("Catálogo mudou ou retornou IDs repetidos. Execute novamente.");
        seen.add(product.id);
        yield product;
      }
      const link = headers.get("link");
      const next = link && /;\s*rel\s*=\s*"?next"?/i.test(link);
      const total = headers.get("x-total-count");
      if (next) continue;
      if (link || data.length < pageSize || (total !== null && /^\d+$/.test(total) && seen.size >= Number(total))) return;
    }
    throw new Error("Limite de páginas atingido; leitura incompleta.");
  }

  return { products };
}

export async function inspectCatalog(client) {
  const report = { products: 0, variants: 0, withoutSku: 0, withoutImage: 0, unpublished: 0 };
  for await (const product of client.products()) {
    report.products++;
    const variants = Array.isArray(product.variants) ? product.variants : [];
    report.variants += variants.length;
    report.withoutSku += variants.filter(v => !String(v?.sku ?? "").trim()).length;
    if (!Array.isArray(product.images) || !product.images.length) report.withoutImage++;
    if (product.published === false) report.unpublished++;
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const client = createNuvemshopClient({
      storeId: process.env.NUVEMSHOP_STORE_ID,
      accessToken: process.env.NUVEMSHOP_ACCESS_TOKEN,
      userAgent: process.env.NUVEMSHOP_USER_AGENT,
    });
    console.log(JSON.stringify(await inspectCatalog(client), null, 2));
  } catch (error) {
    console.error("Diagnóstico interrompido:", error instanceof SyntaxError ? "JSON inválido" : error.message);
    process.exitCode = 1;
  }
}
