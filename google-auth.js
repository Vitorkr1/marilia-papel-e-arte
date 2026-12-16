// Google OpenID Connect: fixed HTTPS endpoints, authorization code + PKCE.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
const authEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenEndpoint = "https://oauth2.googleapis.com/token";
const keysEndpoint = "https://www.googleapis.com/oauth2/v3/certs";
const token = () => randomBytes(32).toString("base64url");
const invalid = () => { throw new Error("Identidade Google inválida"); };
export function googleConfig(env = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim(), clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  return clientId && clientSecret && clientId.endsWith(".apps.googleusercontent.com")
    ? { clientId, clientSecret } : null;
}
export function newGoogleFlow(config, origin) {
  const state = token(), browser = token(), nonce = token(), verifier = token();
  const url = new URL(authEndpoint);
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: origin + "/api/auth/google/callback",
    response_type: "code", scope: "openid email profile", state, nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256", prompt: "select_account",
  });
  return { state, browser, nonce, verifier, url: url.href };
}
const jsonPart = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
export function validateGoogleIdToken(jwt, keys, config, nonce, now = Math.floor(Date.now()/1000)) {
  if (typeof jwt !== "string" || jwt.length > 16384) invalid();
  const parts = jwt.split(".");
  if (parts.length !== 3 || parts.some(p => !/^[A-Za-z0-9_-]+$/.test(p))) invalid();
  const [head, body, sig] = parts;
  const header = jsonPart(head), payload = jsonPart(body);
  if (header.alg !== "RS256" || typeof header.kid !== "string") invalid();
  const key = keys.find(k => k.kid === header.kid && k.kty === "RSA" && (!k.use || k.use === "sig") && (!k.alg || k.alg === "RS256"));
  if (!key || !verify("RSA-SHA256", Buffer.from(head+"."+body), createPublicKey({ key, format:"jwk" }), Buffer.from(sig,"base64url"))) invalid();
  if (!["https://accounts.google.com","accounts.google.com"].includes(payload.iss) ||
      payload.aud !== config.clientId || (payload.azp && payload.azp !== config.clientId) ||
      !Number.isInteger(payload.exp) || payload.exp <= now ||
      !Number.isInteger(payload.iat) || payload.iat > now+60 || payload.iat < now-3600 ||
      payload.nonce !== nonce || typeof payload.sub !== "string" ||
      !/^[\x21-\x7e]{1,255}$/.test(payload.sub) || payload.email_verified !== true ||
      typeof payload.email !== "string") invalid();
  return { sub:payload.sub, email:payload.email, name:typeof payload.name==="string" ? payload.name : "" };
}
export async function exchangeGoogleCode(config, origin, code, flow) {
  const r = await fetch(tokenEndpoint, {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({
      code, client_id:config.clientId, client_secret:config.clientSecret,
      redirect_uri:origin+"/api/auth/google/callback", grant_type:"authorization_code",
      code_verifier:flow.verifier,
    }),
  });
  if (!r.ok) invalid();
  const { id_token } = await r.json();
  const k = await fetch(keysEndpoint, { redirect:"error", signal:AbortSignal.timeout(10000) });
  if (!k.ok) invalid();
  const { keys } = await k.json();
  if (!Array.isArray(keys)) invalid();
  return validateGoogleIdToken(id_token, keys, config, flow.nonce);
}
