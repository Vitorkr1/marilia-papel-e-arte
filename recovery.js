import { createHash, randomBytes } from "node:crypto";

const digest = value => createHash("sha256").update(value).digest("hex");
const TTL = 20 * 60_000;
const COOLDOWN = 5 * 60_000;
const validEmail = value => typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const validToken = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

export function recoveryMail(env = process.env, request = fetch) {
  const key = env.RESEND_API_KEY?.trim(), from = env.RECOVERY_FROM?.trim();
  if (!key || !from) return null;
  return async (to, subject, text) => {
    const response = await request("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("Falha no serviço de e-mail");
  };
}

export function makeRecovery({ col, tx, derive, origin, send, now = Date.now, log = () => {} }) {
  async function request(address) {
    const email = address.trim().toLowerCase();
    const timestamp = now();
    const throttle = digest(email);
    try {
      await col("recoveryLimits").updateOne(
        { _id: throttle, expires: { $lte: new Date(timestamp) } },
        { $set: { expires: new Date(timestamp + COOLDOWN) } },
        { upsert: true },
      );
    } catch (e) {
      if (e.code === 11000) return;
      throw e;
    }
    const user = await col("users").findOne({ email, role: "customer", digest: { $type: "string" } });
    if (!user || !/^[a-f0-9]{128}$/.test(user.digest)) return;
    const token = randomBytes(32).toString("hex"), tokenHash = digest(token);
    await col("passwordResets").replaceOne(
      { _id: user._id },
      { _id: user._id, tokenHash, previousDigest: user.digest, expires: new Date(timestamp + TTL) },
      { upsert: true },
    );
    try {
      await send(user.email, "Redefinição de senha — Marília Papel e Arte",
        "Para criar uma nova senha, abra este link em até 20 minutos:\n" + origin + "/#redefinir=" + token +
        "\n\nSe você não solicitou isso, ignore esta mensagem. Sua senha atual continua válida.");
    } catch {
      await col("passwordResets").deleteOne({ _id: user._id, tokenHash });
      log("Falha no envio de recuperação.");
    }
  }

  async function reset(token, password) {
    if (!validToken(token) || typeof password !== "string" || password.length < 12 || password.length > 128) return false;
    const tokenHash = digest(token);
    const candidate = await col("passwordResets").findOne({ tokenHash, expires: { $gt: new Date(now()) } });
    if (!candidate) return false;
    const salt = randomBytes(24).toString("hex");
    const nextDigest = (await derive(password, salt)).toString("hex");
    let updated = false;
    await tx(async o => {
      updated = false;
      const reset = await col("passwordResets").findOneAndDelete({ _id: candidate._id, tokenHash, expires: { $gt: new Date(now()) } }, o);
      if (!reset) return;
      const result = await col("users").updateOne({ _id: reset._id, role: "customer", digest: reset.previousDigest }, { $set: { salt, digest: nextDigest, emailVerifiedAt:new Date(now()) } }, o);
      if (!result.modifiedCount) return;
      await col("sessions").deleteMany({ uid: reset._id }, o);
      await col("oauthFlows").deleteMany({ uid: reset._id }, o);
      updated = true;
    });
    return updated;
  }
  return { request, reset };
}

export function registerRecovery(app, { col, tx, derive, origin, limit, fail, send = recoveryMail(), log = console.warn }) {
  const recovery = send ? makeRecovery({ col, tx, derive, origin, send, log }) : null;
  app.post("/api/auth/recovery/request", limit(5), (req,res) => {
    if (!recovery) fail("Recuperação por e-mail indisponível. Entre em contato com a loja.", 503);
    if (!req.body || Object.keys(req.body).length !== 1 || !validEmail(req.body.email)) fail("Informe um e-mail válido.");
    // Return the same public response before looking up the account or calling the mail provider.
    res.status(202).json({ ok: true });
    void recovery.request(req.body.email).catch(() => log("Falha no processamento de recuperação."));
  });
  app.post("/api/auth/recovery/reset", limit(8), async (req,res) => {
    if (!recovery) fail("Recuperação por e-mail indisponível.", 503);
    if (!req.body || Object.keys(req.body).length !== 2 || !(await recovery.reset(req.body.token, req.body.password)))
      fail("Link inválido ou expirado. Solicite outro link.", 400);
    res.json({ ok: true });
  });
  return Boolean(recovery);
}
