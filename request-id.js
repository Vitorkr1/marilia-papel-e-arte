import { createHash } from "node:crypto";
export const validRequestId = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]));
  return value;
}
export const fingerprint = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
export async function previousRequest(col, kind, uid, requestId, payload, options, fail) {
  if (!validRequestId(requestId)) fail("Referência de pedido inválida.");
  const record = await col(kind).findOne({ uid, requestId }, options);
  if (record && record.requestFingerprint !== fingerprint(payload))
    fail("Esta referência já foi utilizada com dados diferentes. Confira seus pedidos.",409);
  return record ? { ok:true, reused:true, id:record.id } : null;
}
