import { z } from "zod";
import { randomBytes, timingSafeEqual } from "node:crypto";

const profile = z.strictObject({ name: z.string().trim().min(1).max(100) });
const credentials = z.strictObject({
  current: z.string().min(12).max(128),
  next: z.string().min(12).max(128),
});
export function registerAccountRoutes(app, { col, tx, auth, admin, limit, derive, fail }) {
  app.patch("/api/account", auth, limit(15), async (req, res) => {
    const { name } = profile.parse(req.body);
    await col("users").updateOne({ _id: req.user._id }, { $set: { name } });
    res.json({ ok: true });
  });
  app.post("/api/account/password", auth, limit(5), async (req, res) => {
    const { current, next } = credentials.parse(req.body);
    if (current === next) fail("Escolha uma senha diferente.");
    const u = await col("users").findOne({ _id: req.user._id });
    if (!u?.digest || !/^[a-f0-9]{128}$/.test(u.digest)) fail("Esta conta usa o login Google.", 409);
    const check = await derive(current, u.salt);
    if (!timingSafeEqual(check, Buffer.from(u.digest, "hex"))) fail("Senha atual incorreta.", 401);
    const salt = randomBytes(24).toString("hex");
    const digest = (await derive(next, salt)).toString("hex");
    await tx(async (o) => {
      const result = await col("users").updateOne({ _id: u._id, digest: u.digest }, { $set: { salt, digest } }, o);
      if (!result.modifiedCount) fail("Senha alterada em outra sessão. Entre novamente.", 409);
      await col("sessions").deleteMany({ uid: u._id }, o);
    });
    res.json({ ok: true });
  });
  app.post("/api/account/sessions/revoke", auth, limit(5), async(req,res)=>{
    z.strictObject({}).parse(req.body);
    if(!req.sid) fail("Sessão inválida",401);
    const result=await col("sessions").deleteMany({uid:req.user._id,_id:{$ne:req.sid}});
    res.json({revoked:result.deletedCount});
  });
  app.get("/api/admin/activity", admin, limit(30), async (req, res) => {
    const [orders, enrollments] = await Promise.all([
      col("orders").countDocuments({ status: "Simulado" }),
      col("enrollments").countDocuments({ status: "Simulada" }),
    ]);
    res.json({ orders, enrollments });
  });
  app.get("/api/admin/customers", admin, limit(30), async (req, res) => {
    const q = z.strictObject({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      q: z.string().trim().max(100).default(""),
    }).parse(req.query);
    const filter = { role: "customer" };
    if (q.q) {
      const escaped = q.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [{ name: { $regex: escaped, $options: "i" } }, { email: { $regex: escaped, $options: "i" } }];
    }
    const users = col("users");
    const [total, rows] = await Promise.all([
      users.countDocuments(filter),
      users.find(filter, { projection: { _id: 0, name: 1, email: 1 } }).sort({ _id: -1 }).skip((q.page - 1) * 25).limit(25).toArray(),
    ]);
    res.json({ total, page: q.page, rows });
  });
}

const transitions = {
  orders: { "Simulado": ["Em preparação", "Cancelado"], "Em preparação": ["Concluído", "Cancelado"] },
  enrollments: { "Simulada": ["Confirmada", "Cancelada"], "Confirmada": ["Cancelada"] },
};
export function nextStatuses(kind, status) {
  return transitions[kind]?.[status] || [];
}
