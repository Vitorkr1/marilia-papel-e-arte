import test from "node:test";
import assert from "node:assert/strict";
import { createAuthorization, exchangeAuthorization } from "./nuvemshop-oauth.mjs";

function setup() {
  const { url, flow } = createAuthorization({ clientId: "123", expectedStoreId: "456", now: 100 });
  return { url, flow, clientId: "123", clientSecret: "test-secret", code: "once-code", state: flow.state, now: 200 };
}
const success = { user_id: "456", access_token: "test-token", token_type: "bearer", scope: "read_products" };
test("gera URL oficial e estado aleatório", () => {
  const one = setup(), two = setup();
  assert.equal(new URL(one.url).origin, "https://www.tiendanube.com");
  assert.equal(new URL(one.url).searchParams.get("state"), one.flow.state);
  assert.notEqual(one.state, two.state);
});
test("aceita apenas instalação da loja esperada e permissão necessária", async () => {
  const s = setup();
  const result = await exchangeAuthorization({ ...s, fetchImpl: async (url, options) => {
    assert.equal(url, "https://www.tiendanube.com/apps/authorize/token");
    assert.equal(options.redirect, "error");
    assert.equal(options.method, "POST");
    assert.equal(JSON.parse(options.body).grant_type, "authorization_code");
    return Response.json(success);
  } });
  assert.equal(result.storeId, "456");
  assert.equal(result.accessToken, "test-token");
});
test("rejeita state falso e expiração sem chamar rede", async () => {
  const s = setup();
  for (const patch of [{state: "a".repeat(64)}, {now: s.flow.expiresAt}]) {
    await assert.rejects(exchangeAuthorization({ ...s, ...patch, fetchImpl: () => assert.fail("network call") }), /inválida/);
  }
});
test("rejeita token de outra loja ou sem permissão", async () => {
  for (const patch of [{user_id:"999"}, {scope:"read_orders"}, {store_id:"999"}])
    await assert.rejects(exchangeAuthorization({ ...setup(), fetchImpl: async () => Response.json({...success, ...patch}) }), /incompatíveis/);
});
test("não revela resposta do fornecedor nem repete troca de código", async () => {
  let calls = 0;
  await assert.rejects(exchangeAuthorization({ ...setup(), fetchImpl: async () => {
    calls++; return new Response("private-details", {status:500});
  } }), {message:"Não foi possível concluir a autorização. Inicie uma nova tentativa."});
  assert.equal(calls, 1);
});
