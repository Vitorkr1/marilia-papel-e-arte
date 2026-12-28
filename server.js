import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import cookieParser from "cookie-parser";
import { z } from "zod";
import {
  randomBytes,
  createHash,
  scrypt,
  timingSafeEqual,
  randomUUID,
  randomInt,
} from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { connect } from "./database.js";
import { fingerprint, previousRequest } from "./request-id.js";
import { notificationSender, queueNotice, startNotificationWorker, registerNotificationAdmin } from "./notifications.js";
import { registerRecovery } from "./recovery.js";
import { registerCatalog } from "./catalog.js";
import { UBER_DELIVERY,destinationSchema,formatDestination,initialShipping,registerDelivery,normalizeWhatsApp } from "./delivery.js";
import { registerMfa, verifyFactor } from "./mfa.js";
import { registerReports, registerSeo } from "./production-tools.js";
import { registerManagement } from "./management.js";
import { registerAccountRoutes, nextStatuses } from "./account.js";
import { privacyEvents, privacyHandler } from "./integrations/nuvemshop-privacy.mjs";
import { registerDemoOAuth, demoConfig, openDemoToken } from "./integrations/nuvemshop-demo.mjs";
import { createSyncEngine, startAutoWorker } from "./integrations/nuvemshop-full-sync.mjs";
import { googleConfig, newGoogleFlow, exchangeGoogleCode } from "./google-auth.js";
const hash = (x) => createHash("sha256").update(x).digest("hex");
let busy = 0;
async function derive(password, salt) {
  if (busy >= 1) fail("Tente novamente em instantes", 429);
  busy++;
  try {
    return await promisify(scrypt)(password, salt, 64, {
      N: 131072,
      r: 8,
      p: 1,
      maxmem: 192 * 1024 * 1024,
    });
  } finally {
    busy--;
  }
}
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { http: status });
};
const id = z.number().int().positive().safe(),
  name = z.string().trim().min(1).max(100),
  email = z.string().trim().email().max(254).toLowerCase(),
  password = z.string().min(12).max(128);
const price = z
  .number()
  .min(0)
  .max(999999)
  .refine((x) => Math.abs(x * 100 - Math.round(x * 100)) < 1e-7);
const fields = {
  n: name,
  desc: z.string().trim().max(500),
  img: z
    .string()
    .max(650000)
    .regex(/^(?:[a-z]{2,25}|data:image\/jpeg;base64,[A-Za-z0-9+/=]+)$/),
};
const schemas = {
  cats: z.strictObject(fields),
  items: z.strictObject({
    ...fields,
    cid: id,
    stock: z.number().int().min(0).max(1000000),
    sku: z.string().trim().max(40),
    p: price,
    active: z.boolean(),
  }),
  courses: z.strictObject({
    ...fields,
    date: name,
    capacity: id.max(10000),
    p: price,
    active: z.boolean(),
  }),
};
const payment = z.enum(["Pix", "Cartão de crédito"]);
const cart = z
  .array(z.strictObject({ id, qty: id.max(99999) }))
  .max(100)
  .refine((a) => new Set(a.map((x) => x.id)).size === a.length);
const clean = ({ _id, uid, requestId, requestFingerprint, ...rest }) => rest;
export function createApp({ col, tx }, origin, { notifications = Boolean(notificationSender()) } = {}) {
  const app = express(),
    secure = origin.startsWith("https://"),
    cookie = secure ? "__Host-session" : "dev-session",
    flowCookie = secure ? "__Host-google-flow" : "dev-google-flow",
    google = googleConfig(),
    flowCookieOptions = { path: "/", httpOnly: true, secure, sameSite: "lax" };
  if (
    new URL(origin).origin !== origin ||
    (!secure &&
      (process.env.NODE_ENV === "production" ||
        !["localhost", "127.0.0.1"].includes(new URL(origin).hostname)))
  )
    throw Error("APP_ORIGIN inválida");
  app.disable("x-powered-by");
  if (process.env.RENDER === "true") app.set("trust proxy", 1);
  app.get("/health", async (req, res) => {
    await col("meta").findOne({ _id: "catalog" });
    res.json({ ok: true });
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "script-src": ["'self'"],
          "frame-ancestors": ["'none'"],
          "upgrade-insecure-requests": secure ? [] : null,
        },
      },
      strictTransportSecurity: secure ? undefined : false,
    }),
    cookieParser(),
  );
  registerSeo(app,origin);
  const limit = (n) =>
    rateLimit({
      windowMs: 600000,
      limit: n,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Muitas tentativas. Aguarde alguns minutos." },
    });
  // External webhooks use their own HMAC authentication, not browser-session CSRF.
  for (const kind of Object.keys(privacyEvents))
    app.post("/integrations/nuvemshop/lgpd/" + kind, limit(120),
      express.raw({ type: "application/json", limit: "128kb", inflate: false }),
      privacyHandler(kind, { col }));
  const apiLimit = limit(600);
  app.use("/api", (req,res,next)=>req.path.startsWith("/catalog/image/") ? next() : apiLimit(req,res,next));
  app.use(["/api", "/admin.html", "/admin.js"], async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      req.method !== "GET" &&
      (req.get("origin") !== origin || !req.is("application/json"))
    )
      fail("Origem ou formato inválido", 403);
    if (typeof req.cookies[cookie]==="string" && req.cookies[cookie].length<=128) {
      req.sid = hash(req.cookies[cookie]);
      const s = await col("sessions").findOne({
        _id: req.sid,
        expires: { $gt: new Date() },
      });
      if (s)
        req.user = await col("users").findOne(
          { _id: s.uid },
          { projection: { name: 1, email: 1, role: 1, cart: 1, googleSub: 1, emailVerifiedAt:1, mfaEnabled:{$eq:[{$type:"$mfa"},"object"]}, hasPassword: { $eq: [{ $type: "$digest" }, "string"] } } },
        );
      if(req.user?.mfaEnabled && !s?.mfaVerified) req.user=null;
    }
    next();
  });
  app.use(express.json({ limit: "750kb" }));
  const auth = (req, res, next) =>
    req.user ? next() : fail("Entre para continuar", 401);
  const admin = (req, res, next) =>
    req.user?.role === "admin" ? next() : fail("Acesso restrito", 403);
  registerDemoOAuth(app, { col, admin, limit });
  registerAccountRoutes(app, { col, tx, auth, admin, limit, derive, fail });
  const recoveryEnabled = registerRecovery(app,{col,tx,derive,origin,limit,fail});
  registerCatalog(app,{col,admin,limit,fail});
  registerManagement(app,{col,admin,limit});
  registerMfa(app,{col,tx,admin,limit,derive,fail});
  registerReports(app,{col,admin,limit});

  registerNotificationAdmin(app,{col,admin,limit,enabled:notifications});
  app.use(["/admin.html", "/admin.js"], (req, res, next) =>
    req.user?.role === "admin" ? next() : res.redirect("/admin-login.html"),
  );
  const session = async (req, res, user, redirect = false) => {
    const token = randomBytes(32).toString("hex"),
      maxAge = 8 * 3600000;
    if (req.sid) await col("sessions").deleteOne({ _id: req.sid });
    await col("sessions").insertOne({
      _id: hash(token),
      uid: user._id,
      ...(user.mfa ? {mfaVerified:true}:{}),
      expires: new Date(Date.now() + maxAge),
    });
    res
      .cookie(cookie, token, {
        path: "/",
        httpOnly: true,
        secure,
        sameSite: "lax",
        maxAge,
      });
    if (redirect) return res.redirect(303, "/?google=success");
    res.json({ ok: true });
  };
  app.post("/api/register", limit(6), async (req, res) => {
    const input = z.strictObject({ name, email, password }).parse(req.body);
    const salt = randomBytes(24).toString("hex"),
      digest = (await derive(input.password, salt)).toString("hex");
    const result = await col("users").insertOne({
      name: input.name,
      email: input.email,
      salt,
      digest,
      role: "customer",
      cart: [],
    });
    await session(req, res, { _id: result.insertedId });
  });
  app.post("/api/login", limit(12), async (req, res) => {
    const input = z.strictObject({ email, password, code:z.string().trim().max(24).optional(),adminOnly:z.boolean().optional() }).parse(req.body),
      u = await col("users").findOne({ email: input.email });
    const digest = await derive(input.password, u?.salt || "invalid");
    if (!u?.digest || !/^[a-f0-9]{128}$/.test(u.digest) || !timingSafeEqual(digest, Buffer.from(u.digest, "hex")))
      fail("E-mail ou senha inválidos", 401);
    if(input.adminOnly && u.role!=="admin") fail("Acesso administrativo restrito",403);
    if(u.role==="admin" && u.mfa) await verifyFactor(col,u,input.code,fail);
    await session(req, res, u);
  });
  app.post("/api/auth/google/start", limit(12), async (req, res) => {
    if (!google) fail("Login com Google ainda não configurado", 503);
    const input = z.discriminatedUnion("mode", [
      z.strictObject({ mode: z.literal("login") }),
      z.strictObject({ mode: z.literal("link"), password }),
    ]).parse(req.body);
    if (input.mode === "link") {
      if (!req.user || req.user.role !== "customer") fail("Entre como cliente para vincular", 403);
      const u = await col("users").findOne({ _id: req.user._id });
      const digest = await derive(input.password, u?.salt || "invalid");
      if (!u?.digest || !/^[a-f0-9]{128}$/.test(u.digest) || !timingSafeEqual(digest, Buffer.from(u.digest,"hex")))
        fail("Senha inválida", 401);
      if (u.googleSub) fail("Google já vinculado", 409);
    } else if (req.user) fail("Saia da conta para entrar com outra", 409);
    const flow = newGoogleFlow(google, origin);
    if (req.cookies[flowCookie])
      await col("oauthFlows").deleteMany({ browser: hash(req.cookies[flowCookie]) });
    await col("oauthFlows").insertOne({
      _id: hash(flow.state), browser: hash(flow.browser), nonce: flow.nonce,
      verifier: flow.verifier, mode: input.mode, sid: req.sid || null,
      uid: input.mode === "link" ? req.user._id : null,
      expires: new Date(Date.now()+10*60000),
    });
    res.cookie(flowCookie, flow.browser, { ...flowCookieOptions, maxAge: 10*60000 })
      .json({ url: flow.url });
  });
  app.get("/api/auth/google/callback", limit(24), async (req,res) => {
    res.set("Referrer-Policy", "no-referrer");
    const finish = (status) => res.redirect(303, "/?google="+status);
    res.clearCookie(flowCookie, flowCookieOptions);
    try {
      if (!google || typeof req.query.state !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(req.query.state) ||
          typeof req.cookies[flowCookie] !== "string") return finish("invalid");
      const flow = await col("oauthFlows").findOneAndDelete({
        _id: hash(req.query.state), browser: hash(req.cookies[flowCookie]),
        expires: { $gt: new Date() },
      });
      if (!flow || (flow.sid || null) !== (req.sid || null)) return finish("invalid");
      if (req.query.error) return finish("cancelled");
      if (typeof req.query.code !== "string" || req.query.code.length > 4096) return finish("invalid");
      const profile = await exchangeGoogleCode(google, origin, req.query.code, flow);
      const address = email.parse(profile.email);
      let user = await col("users").findOne({ googleSub: profile.sub });
      if (flow.mode === "link") {
        if (!req.user || !flow.uid.equals(req.user._id) || req.user.role !== "customer" ||
            req.user.email !== address || (user && !user._id.equals(req.user._id))) return finish("conflict");
        const linked = await col("users").updateOne({ _id: req.user._id, googleSub: { $exists: false }, role: "customer" },
          { $set: { googleSub: profile.sub, googleLinkedAt: new Date() } });
        return finish(linked.modifiedCount ? "linked" : "conflict");
      }
      if (req.user) return finish("invalid");
      if (!user) {
        // Never attach a Google identity to an existing password account by email alone.
        if (await col("users").findOne({ email: address })) return finish("conflict");
        const display = profile.name.trim().slice(0,100) || address.split("@")[0].slice(0,100);
        const inserted = await col("users").insertOne({
          name: display, email: address, googleSub: profile.sub, googleLinkedAt: new Date(),
          role: "customer", cart: [],
        });
        user = { _id: inserted.insertedId, role: "customer" };
      }
      // Admin access remains on the separate password-based flow.
      if (user.role !== "customer") return finish("restricted");
      return await session(req,res,user,true);
    } catch (err) {
      return finish(err.code === 11000 ? "conflict" : "invalid");
    }
  });
  app.post("/api/logout", async (req, res) => {
    if (req.sid) await col("sessions").deleteOne({ _id: req.sid });
    res
      .clearCookie(cookie, {
        path: "/",
        secure,
        httpOnly: true,
        sameSite: "lax",
      })
      .json({ ok: true });
  });
  app.get("/api/store", async (req, res) => {
    const full = req.query.scope === "admin";
    const compact = req.query.compact === "1";
    if (full && req.user?.role !== "admin") fail("Acesso restrito", 403);
    const u = req.user,
      d = {
        googleAuth: Boolean(google),
        recoveryEnabled,
        notificationsEnabled:notifications,
        user: u ? { name: u.name, email: u.email, role: u.role, cart: u.cart,
          googleLinked: Boolean(u.googleSub), emailVerified:Boolean(u.googleSub||u.emailVerifiedAt), hasPassword: Boolean(u.hasPassword), accountId: String(u._id) } : null,
      };
    await tx(async (o) => {
      d.version = (await col("meta").findOne({ _id: "catalog" }, o)).version;
      for (const k of ["items", "cats", "courses", "orders", "enrollments"]) {
        const personal = ["orders", "enrollments"].includes(k);
        const filter =
          full || k === "cats"
            ? {}
            : personal
              ? { uid: u?._id }
              : { active: true };
        d[k] =
          (compact && k === "items") || (personal && !u)
            ? []
            : (
                await col(k)
                  .find(filter, k === "items" ? {...o,projection:{img:0}} : o)
                  .sort(personal ? { created: -1 } : { id: 1 })
                  .limit(k === "items" ? 100 : 0)
                  .toArray()
              ).map(clean);
      }
    });
    res.json(d);
  });
  app.put("/api/cart", auth, async (req, res) => {
    const lines = cart.parse(req.body);
    await col("users").updateOne(
      { _id: req.user._id },
      { $set: { cart: lines } },
    );
    res.json({ ok: true });
  });
  const change = (fn, kind) => async (req, res) => {
    const { version, ...payload } = req.body || {};
    const requestId = kind ? payload.requestId : undefined;
    if (kind) delete payload.requestId;
    let response = { ok:true };
    id.parse(version);
    await tx(async (o) => {
      response = { ok:true };
      if (kind && requestId !== undefined) {
        const previous = await previousRequest(col, kind, req.user._id, requestId, payload, o, fail);
        if (previous) { response = previous; return; }
      }
      const result = await col("meta").updateOne(
        { _id: "catalog", version },
        { $inc: { version: 1 } },
        o,
      );
      if (!result.modifiedCount)
        fail("Os dados mudaram. Atualize a página para conferir.", 409);
      const resultBody=await fn(payload, o, req.user, requestId ? { requestId, requestFingerprint: fingerprint(payload) } : {});
      if(resultBody) response={...response,...resultBody};
    });
    res.json(response);
  };
  const record = (u, p) => ({
    id: randomUUID(),
    uid: u._id,
    name: u.name,
    email: u.email,
    created: new Date(),
    payment: p,
  });
  const noticeConsent = (u,b) => Boolean(notifications && b.notifyDemo && u.role==="customer" && (u.googleSub||u.emailVerifiedAt));
  const notify = async (kind,record,o) => { if(notifications && record.notifyDemo) await queueNotice(col,kind,record,origin,o); };
  registerDelivery(app,{col,tx,auth,admin,limit,fail,notify});
  app.post(
    "/api/orders",
    auth, limit(12),
    change(async (body, o, u, reference) => {
      const b = z
        .strictObject({
          lines: cart,
          payment,
          delivery: z.enum(["Retirar na loja", "Entrega (a combinar)", UBER_DELIVERY]),
          destination:destinationSchema.optional(),
          contact: z.string().max(60),
          whatsappConsent:z.boolean().optional(),
          address: z.string().max(250),
          notifyDemo:z.boolean().optional(),
        })
        .parse(body);
      if (
        !b.lines.length ||
        (b.delivery.startsWith("Entrega") && !b.address.trim())
      )
        fail("Confira os itens e o endereço");
      if(b.delivery===UBER_DELIVERY && !b.destination) fail("Preencha o endereço completo para a entrega.");
      if(b.delivery!==UBER_DELIVERY && b.destination) fail("Endereço estruturado incompatível com a modalidade.");
      if(b.whatsappConsent && (b.delivery!==UBER_DELIVERY || !normalizeWhatsApp(b.contact))) fail("Informe um WhatsApp brasileiro válido com DDD.");
      const lines = [];
      for (const l of b.lines) {
        const p = await col("items").findOneAndUpdate(
          { id: l.id, active: true, stock: { $gte: l.qty } },
          { $inc: { stock: -l.qty } },
          o,
        );
        if (!p) fail("Estoque insuficiente", 409);
        lines.push({ ...l, name: p.n, price: p.p });
      }
      const total =
        lines.reduce((s, l) => s + Math.round(l.price * 100) * l.qty, 0) / 100;
      const {destination,...orderInput}=b;
      const order = {
          ...record(u, b.payment),
          ...reference,
          ...orderInput,
          whatsappConsent:Boolean(b.whatsappConsent),
          ...(b.delivery===UBER_DELIVERY?{address:formatDestination(destination),shipping:initialShipping(destination)}:{}),
          lines,
          total,
          products: lines.map((l) => l.name + " × " + l.qty),
          status: "Simulado",
          notifyDemo:noticeConsent(u,b),
          statusHistory:[{status:"Simulado",at:new Date()}],
        };
      await col("orders").insertOne(order,o);
      await notify("orders",order,o);
      await col("users").updateOne({ _id: u._id }, { $set: { cart: [] } }, o);
      return {id:order.id};
    }, "orders"),
  );
  app.post(
    "/api/enrollments",
    auth, limit(12),
    change(async (body, o, u, reference) => {
      const b = z.strictObject({ courseId: id, payment, notifyDemo:z.boolean().optional() }).parse(body);
      if (await col("enrollments").findOne({courseId:b.courseId,uid:u._id,live:true},o)) fail("Você já possui uma inscrição ativa nesta oficina.",409);
      const c = await col("courses").findOneAndUpdate(
        {
          id: b.courseId,
          active: true,
          $expr: { $lt: ["$used", "$capacity"] },
        },
        { $inc: { used: 1 } },
        o,
      );
      if (!c) fail("Não há vagas", 409);
      const enrollment = {
          ...record(u, b.payment),
          ...reference,
          ...b,
          course: c.n,
          total: c.p,
          live: true,
          status: "Simulada",
          notifyDemo:noticeConsent(u,b),
          courseDate:c.date,
          statusHistory:[{status:"Simulada",at:new Date()}],
        };
      await col("enrollments").insertOne(enrollment,o);
      await notify("enrollments",enrollment,o);
    }, "enrollments"),
  );
  app.post(
    "/api/admin",
    admin, limit(60),
    change(async (body, o, u) => {
      const {
        kind: k,
        action,
        entry,
        ref,
        status,
      } = z
        .strictObject({
          kind: z.enum(["items", "cats", "courses", "orders", "enrollments"]),
          action: z.enum(["create", "edit", "delete", "status"]),
          entry: z.unknown().optional(),
          ref: z.union([id, z.string().uuid()]).optional(),
          status: z.string().optional(),
        })
        .parse(body);
      let auditedRef=ref;
      const c = col(k),
        old = ref ? await c.findOne({ id: ref }, o) : null;
      if (action !== "create" && !old) fail("Cadastro não encontrado", 404);
      if (["orders", "enrollments"].includes(k)) {
        const order = k === "orders",
          choices = order
            ? ["Em preparação", "Concluído", "Cancelado"]
            : ["Confirmada", "Cancelada"];
        if (
          action !== "status" ||
          !choices.includes(status) ||
          !nextStatuses(k, old.status).includes(status)
        )
          fail("Status inválido");
        if(order && old.shipping && status==="Concluído" && old.shipping.stage!=="delivered") fail("Registre a entrega simulada antes de concluir o pedido.",409);
        const cancel = status === choices.at(-1);
        if(order && cancel && ["requested","delivered"].includes(old.shipping?.stage)) fail("Entrega já solicitada no teste. Não é possível cancelar pelo fluxo comum.",409);
        if (cancel && order)
          for (const l of old.lines)
            await col("items").updateOne(
              { id: l.id },
              { $inc: { stock: l.qty } },
              o,
            );
        if (cancel && !order) {
          const result=await col("courses").updateOne(
            { id: old.courseId, used:{$gt:0} },
            { $inc: { used: -1 } },
            o,
          );
          if(!result.modifiedCount) fail("Vagas inconsistentes. Revise a oficina antes de cancelar.",409);
        }
        const at=new Date();
        const history=old.statusHistory?.length ? old.statusHistory : [{status:old.status,at:old.updated||old.created}];
        await c.updateOne(
          { id: ref },
          { $set: {status,updated:at,statusHistory:[...history,{status,at}],...(!order?{live:!cancel}:{})} },
          o,
        );
        await notify(k,{...old,status},o);
      } else if (action === "delete") {
        if (
          (k === "cats" && (await col("items").findOne({ cid: ref }, o))) ||
          (k === "courses" &&
            (await col("enrollments").findOne({ courseId: ref }, o))) ||
          (k === "items" &&
            (await col("orders").findOne(
              { "lines.id": ref, status: { $ne: "Cancelado" } },
              o,
            )))
        )
          fail("Cadastro vinculado. Desative ou remova os vínculos.", 409);
        await c.deleteOne({ id: ref }, o);
      } else {
        if (!["edit", "create"].includes(action)) fail("Ação inválida");
        const x = schemas[k].parse(entry);
        if (k === "items" && !(await col("cats").findOne({ id: x.cid }, o)))
          fail("Categoria inválida");
        if (
          k === "cats" &&
          (
            await c.find({}, { ...o, projection: { id: 1, n: 1 } }).toArray()
          ).some((y) => y.id !== ref && y.n.toLowerCase() === x.n.toLowerCase())
        )
          fail("Categoria já existe");
        if (k === "courses") {
          x.used = action === "edit" ? old.used : 0;
          if (x.capacity < x.used) fail("Capacidade insuficiente");
        }
        if (action === "create") { x.id = randomInt(1000000000, 2 ** 48 - 1); auditedRef=x.id; await c.insertOne(x, o); }
        else await c.updateOne({ id: ref }, { $set: x }, o);
      }
      await col("audit").insertOne(
        { actor: u._id, kind: k, action, ref:auditedRef, at: new Date() },
        o,
      );
    }),
  );
  app.use("/api", (req, res) =>
    res.status(404).json({ error: "Rota inexistente" }),
  );
  app.use(
    express.static(fileURLToPath(new URL("./public/", import.meta.url)), {
      redirect: false,
    }),
  );
  app.use((e, req, res, next) => {
    const status =
      e.http ||
      (e.code === 11000
        ? 409
        : e instanceof z.ZodError || e.status === 400
          ? 400
          : e.status === 413
            ? 413
            : 500);
    res
      .status(status)
      .json({
        error: e.http
          ? e.message
          : status === 409
            ? "Já existe um cadastro ou inscrição equivalente."
            : status === 400
              ? "Confira os campos e a senha de 12 a 128 caracteres."
              : status === 413
                ? "Imagem muito grande."
                : "Serviço indisponível.",
      });
  });
  return app;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const database = await connect();
  startNotificationWorker(database.col);
  const config=demoConfig();
  if(config) {
    startAutoWorker(createSyncEngine({col:database.col,config,openToken:openDemoToken}),{onError:()=>console.warn("Sincronização demo: tentativa adiada.")});
    // Process termination is checkpoint-safe; the lease expires after a restart.
  }
  createApp(
    database,
    process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL,
  ).listen(
    Number(process.env.PORT || 3000),
    process.env.HOST || "127.0.0.1",
    () => console.log("Loja iniciada"),
  );
}



