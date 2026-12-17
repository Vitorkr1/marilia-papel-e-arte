import { randomBytes, timingSafeEqual } from "node:crypto";

const HOST = "https://www.tiendanube.com";
const validId = value => /^[1-9]\d{0,19}$/.test(String(value ?? ""));
const validSecret = value => typeof value === "string" && value.length > 0 && value.length <= 4096 && !/\s/.test(value);

export function createAuthorization({ clientId, expectedStoreId, now = Date.now() }) {
  if (!validId(clientId) || !validId(expectedStoreId)) throw Error("Identificação do app/loja inválida.");
  const state = randomBytes(32).toString("hex");
  const url = new URL(HOST + "/apps/" + clientId + "/authorize");
  url.searchParams.set("state", state);
  // Store this flow server-side, bound to admin session; consume atomically before exchange.
  return { url: url.href, flow: { state, clientId: String(clientId), expectedStoreId: String(expectedStoreId), expiresAt: now + 10 * 60_000 } };
}

export async function exchangeAuthorization({
  clientId, clientSecret, flow, code, state, now = Date.now(), fetchImpl = fetch,
}) {
  if (!validId(clientId) || !validSecret(clientSecret) || !validSecret(code) ||
      !flow || flow.clientId !== String(clientId) || !validId(flow.expectedStoreId) ||
      !Number.isFinite(flow.expiresAt) || flow.expiresAt <= now ||
      !/^[a-f0-9]{64}$/.test(flow.state ?? "") ||
      typeof state !== "string" || !/^[a-f0-9]{64}$/.test(state) ||
      !timingSafeEqual(Buffer.from(state), Buffer.from(flow.state))) {
    throw Error("Autorização inválida ou expirada.");
  }
  let result;
  try {
    // Do not retry a one-time OAuth exchange, even after timeout.
    const response = await fetchImpl(HOST + "/apps/authorize/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: String(clientId), client_secret: clientSecret, code, grant_type: "authorization_code" }),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (!response.ok) throw Error("exchange");
    result = await response.json();
  } catch {
    throw Error("Não foi possível concluir a autorização. Inicie uma nova tentativa.");
  }
  const storeId = String(result?.user_id ?? result?.store_id ?? "");
  if (!validId(storeId) || storeId !== flow.expectedStoreId ||
      (result.user_id != null && result.store_id != null && String(result.user_id) !== String(result.store_id)) ||
      !validSecret(result.access_token) || String(result.token_type ?? "").toLowerCase() !== "bearer" ||
      typeof result.scope !== "string" || !result.scope.split(/[ ,]+/).includes("read_products")) {
    throw Error("Loja, token ou permissões incompatíveis com a instalação esperada.");
  }
  // The caller must persist the credentials securely, never expose to browser or logs.
  return { storeId, accessToken: result.access_token, scope: result.scope };
}
