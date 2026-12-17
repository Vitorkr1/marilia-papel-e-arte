import test from "node:test";
import assert from "node:assert/strict";
import { createNuvemshopClient, inspectCatalog } from "./nuvemshop.mjs";

const config = { storeId: "123", accessToken: "fake-token", userAgent: "Cria Tech (https://example.com)", pause: async () => {} };
const response = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
const product = id => ({ id, published: true, variants: [{ sku: "P-" + id }], images: [{ id }] });

test("valida credenciais antes de conectar", () => {
  assert.throws(() => createNuvemshopClient({ ...config, storeId: "../other" }), /Configure/);
  assert.throws(() => createNuvemshopClient({ ...config, accessToken: "" }), /Configure/);
});
test("varre 10.050 produtos em páginas sem escrever na API", async () => {
  let calls = 0;
  const client = createNuvemshopClient({ ...config, fetchImpl: async (url, opts) => {
    calls++;
    assert.equal(url.origin, "https://api.nuvemshop.com.br");
    assert.equal(url.pathname, "/2025-03/123/products");
    assert.equal(opts.method, "GET");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.headers.Authorization, "Bearer fake-token");
    const size = Number(url.searchParams.get("per_page"));
    const start = (Number(url.searchParams.get("page")) - 1) * size;
    return response(Array.from({ length: Math.min(size, 10050 - start) }, (_, i) => product(start + i + 1)),
      200, { "x-total-count": "10050" });
  } });
  assert.deepEqual(await inspectCatalog(client), { products: 10050, variants: 10050, withoutSku: 0, withoutImage: 0, unpublished: 0 });
  assert.equal(calls, 101);
});
test("reage a 429 e não repete erro de autorização", async () => {
  let calls = 0;
  const client = createNuvemshopClient({ ...config, fetchImpl: async () =>
    ++calls === 1 ? response({}, 429, { "retry-after": "1" }) : response([product(1)]) });
  assert.equal((await inspectCatalog(client)).products, 1);
  assert.equal(calls, 2);
  const denied = createNuvemshopClient({ ...config, fetchImpl: async () => response({ secret: "hidden" }, 403) });
  await assert.rejects(inspectCatalog(denied), { message: "Nuvemshop HTTP 403" });
});
test("interrompe duplicatas e leitura incompleta", async () => {
  const client = createNuvemshopClient({ ...config, fetchImpl: async () => response([product(1)]) });
  await assert.rejects(async () => { for await (const _ of client.products({ pageSize: 1 })) {} }, /repetidos/);
  await assert.rejects(async () => { for await (const _ of client.products({ pageSize: 1, maxPages: 1 })) {} }, /incompleta/);
});
test("conta variantes sem SKU e produtos sem imagem", async () => {
  const client = createNuvemshopClient({ ...config, fetchImpl: async () => response([
    { id: 1, published: false, variants: [{ sku: "" }, { sku: "ok" }], images: [] },
  ]) });
  assert.deepEqual(await inspectCatalog(client), { products: 1, variants: 2, withoutSku: 1, withoutImage: 1, unpublished: 1 });
});
