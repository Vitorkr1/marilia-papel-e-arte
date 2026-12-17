import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createApp } from "../server.js";

test("rotas LGPD reais validam assinatura sem liberar CSRF da loja", async t => {
  const previous = process.env.NUVEMSHOP_CLIENT_SECRET;
  process.env.NUVEMSHOP_CLIENT_SECRET = "test-only";
  t.after(() => {
    if (previous === undefined) delete process.env.NUVEMSHOP_CLIENT_SECRET;
    else process.env.NUVEMSHOP_CLIENT_SECRET = previous;
  });
  const writes = [];
  const app = createApp({ col: name => ({
    updateOne: async (...args) => writes.push({ name, args }),
    findOne: async () => ({ version: 1 }),
  }) }, "http://127.0.0.1:3000");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  for (const [kind, data] of [
    ["store-redact", {store_id:1}],
    ["customer-redact", {store_id:1,customer:{id:2}}],
    ["customer-data-request", {store_id:1,customer:{id:2},data_request:{id:3}}],
  ]) {
    const body = JSON.stringify(data);
    const signature = createHmac("sha256", "test-only").update(body).digest("hex");
    const endpoint = url + "/integrations/nuvemshop/lgpd/" + kind;
    const request = sig => fetch(endpoint, {method:"POST",headers:{"content-type":"application/json","x-linkedstore-hmac-sha256":sig},body});
    assert.equal((await request("bad")).status,401);
    assert.equal((await request(signature)).status,200);
  }
  assert.equal(writes.length,3);
  const csrf = await fetch(url+"/api/register",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
  assert.equal(csrf.status,403);
});
