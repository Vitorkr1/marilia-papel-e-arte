import test from "node:test";
import assert from "node:assert/strict";
import { connect } from "./database.js";
import { createApp } from "./server.js";
import { randomUUID } from "node:crypto";
test("Loja com MongoDB e transações", async (t) => {
  assert.ok(
    process.env.TEST_MONGO_URL,
    "Defina TEST_MONGO_URL para uma instância de teste com replica set",
  );
  const name = "test_" + randomUUID().replaceAll("-", ""),
    d = await connect(process.env.TEST_MONGO_URL, name),
    origin = "http://127.0.0.1:3000",
    srv = createApp(d, origin).listen(0, "127.0.0.1");
  t.after(async () => {
    srv.close();
    await d.client.db(name).dropDatabase();
    await d.client.close();
  });
  await new Promise((r) => srv.once("listening", r));
  let cookie = "";
  async function call(
    path,
    data,
    code = 200,
    method = "POST",
    source = origin,
  ) {
    const r = await fetch(
      "http://127.0.0.1:" + srv.address().port + "/api/" + path,
      {
        method: data ? method : "GET",
        headers: { origin: source, cookie, "content-type": "application/json" },
        body: data ? JSON.stringify(data) : undefined,
      },
    );
    const result = await r.json();
    assert.equal(r.status, code, JSON.stringify(result).slice(0, 140));
    if (r.headers.has("set-cookie")) {
      assert.match(r.headers.get("set-cookie"), /HttpOnly/);
      cookie = r.headers.get("set-cookie").split(";")[0];
    }
    return result;
  }
  const a = {
    name: "Exemplo",
    email: "teste@example.org",
    password: randomUUID(),
  };
  await call("admin", {}, 403);
  await call("orders", {}, 401);
  await call("register", { ...a, role: "admin" }, 400);
  await call("register", a, 403, "POST", "https://example.org");
  await call("register", a);
  const user = cookie;
  await call("store?scope=admin", null, 403);
  await call("cart", [{ id: 1, qty: 2 }], 200, "PUT");
  assert.equal((await call("store")).user.cart[0].qty, 2);
  const b = {
    version: 1,
    payment: "Pix",
    delivery: "Retirar na loja",
    contact: "",
    address: "",
    lines: [{ id: 1, qty: 2 }],
  };
  await call("orders", { ...b, total: 0 }, 400);
  await call(
    "orders",
    { ...b, lines: [...b.lines, { id: 2, qty: 9999 }] },
    409,
  );
  assert.equal((await call("store")).items[0].stock, 24);
  await call("orders", b);
  await call("orders", b, 409);
  await call("enrollments", { version: 2, courseId: 101, payment: "Pix" });
  await call("enrollments", { version: 3, courseId: 101, payment: "Pix" }, 409);
  let s = await call("store");
  assert.equal(s.orders[0].total, 79.8);
  assert.equal(s.courses[0].used, 1);
  assert.equal(s.items[0].stock, 22);
  await call("register", { ...a, email: "outra@example.org" });
  assert.equal((await call("store")).orders.length, 0);
  await d
    .col("users")
    .updateOne({ email: "outra@example.org" }, { $set: { role: "admin" } });
  const admin = await call("store?scope=admin");
  assert.equal(admin.orders.length, 1);
  await call("admin", {
    version: 3,
    kind: "orders",
    action: "status",
    ref: s.orders[0].id,
    status: "Cancelado",
  });
  assert.equal((await call("store")).items[0].stock, 24);
  let version = 4;
  for (const k of ["cats", "items", "courses"]) {
    let { id, used, ...entry } = s[k][0];
    entry.n = "Exemplo";
    await call("admin", {
      version: version++,
      kind: k,
      action: "create",
      entry,
    });
    let ref = (await call("store"))[k].at(-1).id;
    await call("admin", {
      version: version++,
      kind: k,
      action: "edit",
      entry: { ...entry, n: "Alterado" },
      ref,
    });
    await call("admin", { version: version++, kind: k, action: "delete", ref });
  }
  cookie = user;
  await call("logout", {});
  cookie = user;
  assert.equal((await call("store")).user, null);
  await call("login", { email: a.email, password: a.password });
  assert.equal((await call("store")).user.name, a.name);
});
