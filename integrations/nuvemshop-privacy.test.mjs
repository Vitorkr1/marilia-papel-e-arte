import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyPrivacySignature, parsePrivacyRequest, privacyHandler } from "./nuvemshop-privacy.mjs";
const secret = "test-only-secret";
const raw = o => Buffer.from(JSON.stringify(o));
const sig = b => createHmac("sha256", secret).update(b).digest("hex");

test("valida HMAC do corpo original, rejeita modificações e segredo ausente", () => {
  const b = raw({store_id: 123});
  assert.equal(verifyPrivacySignature(b, sig(b), secret), true);
  assert.equal(verifyPrivacySignature(Buffer.concat([b,Buffer.from(" ")]), sig(b), secret), false);
  assert.equal(verifyPrivacySignature(b, sig(b), ""), false);
  assert.equal(verifyPrivacySignature(b, "a", secret), false);
});
test("deduplica referência de exclusão e descarta dados pessoais desnecessários", () => {
  const first = parsePrivacyRequest("customer-redact",raw({store_id:1,customer:{id:2,email:"p@example.test"},orders_to_redact:[3,2,3]}));
  const second = parsePrivacyRequest("customer-redact",raw({store_id:1,customer:{id:2,phone:"123"},orders_to_redact:[2,3]}));
  assert.deepEqual(first,second);
  assert.deepEqual(first.orderIds,["2","3"]);
  assert.equal(JSON.stringify(first).includes("example"),false);
  assert.notEqual(first._id, parsePrivacyRequest("customer-redact",raw({store_id:9,customer:{id:2},orders_to_redact:[2,3]}))._id);
});
test("usa ID do pedido de dados e valida payload", () => {
  const b = {store_id:1,customer:{id:2},data_request:{id:3}};
  const a = parsePrivacyRequest("customer-data-request",raw(b));
  assert.equal(a._id,parsePrivacyRequest("customer-data-request",raw({...b,orders_requested:[7]}))._id);
  assert.throws(()=>parsePrivacyRequest("store-redact",raw({store_id:1,event:"order/paid"})));
  assert.throws(()=>parsePrivacyRequest("customer-redact",raw({store_id:1,customer:{id:0}})));
});
function mockResponse() {
  return {code:200,set(){return this;},status(n){this.code=n;return this;},json(){return this;},sendStatus(n){this.code=n;return this;}};
}
test("somente requisição assinada gera registro durável e idempotente", async () => {
  const writes = [];
  const handler = privacyHandler("store-redact",{secret,col:n=>({updateOne:async(...args)=>{writes.push({n,args});}})});
  const b = raw({store_id:123});
  const bad = mockResponse();
  await handler({body:b,get:()=> "f".repeat(64)},bad);
  assert.equal(bad.code,401);
  assert.equal(writes.length,0);
  const good = mockResponse();
  await handler({body:b,get:()=>sig(b)},good);
  assert.equal(good.code,200);
  assert.equal(writes[0].n,"nuvemshopPrivacyRequests");
  assert.equal(writes[0].args[1].$setOnInsert.status,"pending");
  assert.equal(writes[0].args[2].upsert,true);
});
test("falha fechada sem segredo ou banco indisponível", async () => {
  const b=raw({store_id:123}),req={body:b,get:()=>sig(b)};
  for (const s of ["",secret]) {
    const res=mockResponse();
    await privacyHandler("store-redact",{secret:s,col:()=>({updateOne:async()=>{throw Error("db unavailable");}})})(req,res);
    assert.equal(res.code,503);
  }
});
