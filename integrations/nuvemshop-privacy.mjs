import { createHmac, createHash, timingSafeEqual } from "node:crypto";

export const privacyEvents = Object.freeze({
  "store-redact": "app/store_redact",
  "customer-redact": "customer/redact",
  "customer-data-request": "customers/data_request",
});
const validId = value =>
  (typeof value === "string" || Number.isSafeInteger(value)) &&
  /^[1-9]\d{0,19}$/.test(String(value));
const id = value => {
  if (!validId(value)) throw new Error("Identificador inválido.");
  return String(value);
};
function ids(value = []) {
  if (!Array.isArray(value) || value.length > 2000) throw new Error("Lista inválida.");
  return [...new Set(value.map(id))].sort();
}

export function verifyPrivacySignature(raw, signature, secret) {
  if (!Buffer.isBuffer(raw) || typeof secret !== "string" || !secret ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const digest = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(digest, Buffer.from(signature, "hex"));
}

export function parsePrivacyRequest(kind, raw) {
  if (!Object.hasOwn(privacyEvents, kind)) throw new Error("Evento desconhecido.");
  const body = JSON.parse(raw.toString("utf8"));
  if (!body || Array.isArray(body) || typeof body !== "object" ||
      (body.event != null && body.event !== privacyEvents[kind])) throw new Error("Evento inválido.");
  const request = { kind, storeId: id(body.store_id) };
  if (kind !== "store-redact") {
    request.customerId = id(body.customer?.id);
    if (kind === "customer-redact") {
      request.orderIds = ids(body.orders_to_redact);
    } else {
      request.requestId = id(body.data_request?.id);
      request.orderIds = ids(body.orders_requested);
      request.checkoutIds = ids(body.checkouts_requested);
      request.draftOrderIds = ids(body.drafts_orders_requested);
    }
  }
  // Persist only necessary references, not raw email, phone, CPF or signature.
  // Repeated notifications are deduplicated; never reset a completed request.
  const key = kind === "customer-data-request"
    ? [kind, request.storeId, request.requestId]
    : request;
  return { _id: createHash("sha256").update(JSON.stringify(key)).digest("hex"), ...request };
}

export function privacyHandler(kind, { col, secret = process.env.NUVEMSHOP_CLIENT_SECRET, now = () => new Date() }) {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!secret) return res.status(503).json({ error: "Integração não configurada." });
    if (!verifyPrivacySignature(req.body, req.get("x-linkedstore-hmac-sha256"), secret))
      return res.status(401).json({ error: "Assinatura inválida." });
    let record;
    try {
      record = parsePrivacyRequest(kind, req.body);
    } catch {
      return res.status(400).json({ error: "Solicitação inválida." });
    }
    try {
      // Acknowledge only after durable receipt. Fulfillment is a controlled, separate task.
      await col("nuvemshopPrivacyRequests").updateOne(
        { _id: record._id },
        { $setOnInsert: { ...record, receivedAt: now(), status: "pending" } },
        { upsert: true, writeConcern: { w: "majority" } },
      );
      return res.sendStatus(200);
    } catch {
      // Avoid logging customer identifiers or raw request bodies.
      return res.status(503).json({ error: "Não foi possível registrar a solicitação." });
    }
  };
}
