import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { googleConfig, newGoogleFlow, validateGoogleIdToken } from "./google-auth.js";
const config = { clientId:"example.apps.googleusercontent.com", clientSecret:"fixture" };
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength:2048 });
const key = { ...publicKey.export({format:"jwk"}), kid:"key", use:"sig", alg:"RS256" };
const now = 1750000000;
const claims = {iss:"https://accounts.google.com",aud:config.clientId,sub:"stable-user",email:"test@example.com",email_verified:true,nonce:"expected",iat:now-10,exp:now+600,name:"Test"};
const encode = o=>Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(payload=claims, header={alg:"RS256",kid:"key"}) {
  const part=encode(header)+"."+encode(payload);
  return part+"."+sign("RSA-SHA256",Buffer.from(part),privateKey).toString("base64url");
}
const validate = (value, keys=[key]) => validateGoogleIdToken(value, keys, config, "expected", now);
test("Google disabled unless both credentials exist",()=>{
  assert.equal(googleConfig({}),null);
  assert.deepEqual(googleConfig({GOOGLE_CLIENT_ID:config.clientId,GOOGLE_CLIENT_SECRET:config.clientSecret}),config);
});
test("authorization uses fixed destination, nonce and unique state + PKCE",()=>{
  const a=newGoogleFlow(config,"https://example.com"), b=newGoogleFlow(config,"https://example.com"),u=new URL(a.url);
  assert.equal(u.origin,"https://accounts.google.com");
  assert.equal(u.searchParams.get("redirect_uri"),"https://example.com/api/auth/google/callback");
  assert.equal(u.searchParams.get("state"),a.state);
  assert.equal(u.searchParams.get("nonce"),a.nonce);
  assert.equal(u.searchParams.get("code_challenge"),createHash("sha256").update(a.verifier).digest("base64url"));
  assert.equal(u.searchParams.get("code_challenge_method"),"S256");
  assert.notEqual(a.state,b.state); assert.notEqual(a.browser,b.browser);
  assert.ok(!a.url.includes(config.clientSecret));
});
test("valid signed Google identity",()=>assert.deepEqual(validate(jwt()),{sub:"stable-user",email:"test@example.com",name:"Test"}));
for(const [label,change] of Object.entries({issuer:{iss:"https://evil.example"},audience:{aud:"other"},presenter:{azp:"other"},expired:{exp:now},future:{iat:now+120},replayed:{nonce:"other"},unverified:{email_verified:false},missingSub:{sub:null}})){
  test("reject "+label,()=>assert.throws(()=>validate(jwt({...claims,...change}))));
}
test("reject unsupported alg, unknown key, forged signature",()=>{
  assert.throws(()=>validate(jwt(claims,{alg:"none",kid:"key"})));
  assert.throws(()=>validate(jwt(),[]));
  const [h,b,s]=jwt().split(".");
  assert.throws(()=>validate(h+"."+encode({...claims,sub:"attacker"})+"."+s));
});

test("OAuth routes enforce origin, browser binding, single use, and no automatic account linking", async (t) => {
  const { createApp } = await import("./server.js");
  const { ObjectId } = await import("mongodb");
  const before = {id:process.env.GOOGLE_CLIENT_ID, secret:process.env.GOOGLE_CLIENT_SECRET};
  process.env.GOOGLE_CLIENT_ID=config.clientId; process.env.GOOGLE_CLIENT_SECRET=config.clientSecret;
  const records={users:[{_id:new ObjectId(),email:"existing@example.com",role:"customer"}],sessions:[],oauthFlows:[]};
  function matches(o, q) {
    return Object.entries(q).every(([k,v])=>v && "$gt" in Object(v) ? o[k]>v.$gt : String(o[k])===String(v));
  }
  const col=(k)=>{
    const rows=records[k]??(records[k]=[]);
    return {
      findOne:async q=>rows.find(o=>matches(o,q))??null,
      insertOne:async o=>{ const row={_id:new ObjectId(),...o}; rows.push(row);return {insertedId:row._id}; },
      findOneAndDelete:async q=>{const i=rows.findIndex(o=>matches(o,q));return i<0?null:rows.splice(i,1)[0];},
      deleteMany:async q=>{for(let i=rows.length-1;i>=0;i--)if(matches(rows[i],q))rows.splice(i,1);},
      deleteOne:async q=>{const i=rows.findIndex(o=>matches(o,q));if(i>=0)rows.splice(i,1);},
    };
  };
  const origin="http://127.0.0.1:3000";
  const srv=createApp({col,tx:async f=>f({})},origin).listen(0,"127.0.0.1");
  const originalFetch=globalThis.fetch;
  t.after(async()=>{globalThis.fetch=originalFetch; srv.close(); for(const [k,v] of [["GOOGLE_CLIENT_ID",before.id],["GOOGLE_CLIENT_SECRET",before.secret]]) if(v===undefined)delete process.env[k];else process.env[k]=v;});
  await new Promise(r=>srv.once("listening",r));
  const base="http://127.0.0.1:"+srv.address().port;
  let responseEmail="new@example.com", responseSub="new-google-user", responseNonce;
  globalThis.fetch=async (url,opt)=>{
    if(url==="https://oauth2.googleapis.com/token") {
      const n=Math.floor(Date.now()/1000);
      return Response.json({id_token:jwt({...claims,sub:responseSub,email:responseEmail,nonce:responseNonce,iat:n-1,exp:n+600})});
    }
    if(url==="https://www.googleapis.com/oauth2/v3/certs")return Response.json({keys:[key]});
    return originalFetch(url,opt);
  };
  const start=async (source=origin)=>originalFetch(base+"/api/auth/google/start",{method:"POST",headers:{origin:source,"content-type":"application/json"},body:JSON.stringify({mode:"login"})});
  const begin=async()=>{
    const r=await start();assert.equal(r.status,200);
    const cookie=r.headers.get("set-cookie").split(";")[0];assert.match(r.headers.get("set-cookie"),/HttpOnly/);
    const url=new URL((await r.json()).url), state=url.searchParams.get("state");
    responseNonce=url.searchParams.get("nonce");
    return {cookie,path:base+"/api/auth/google/callback?code=test&state="+state};
  };
  assert.equal((await start("https://evil.example")).status,403);
  const a=await begin();
  assert.match((await originalFetch(a.path,{redirect:"manual"})).headers.get("location"),/invalid/);
  const success=await originalFetch(a.path,{headers:{cookie:a.cookie},redirect:"manual"});
  assert.match(success.headers.get("location"),/success/);
  assert.equal(records.users.length,2);
  assert.equal(records.users[1].role,"customer");
  assert.equal(records.users[1].googleSub,"new-google-user");
  assert.ok(!records.users[1].digest);
  assert.match((await originalFetch(a.path,{headers:{cookie:a.cookie},redirect:"manual"})).headers.get("location"),/invalid/);
  responseEmail="existing@example.com";responseSub="other-google-user";
  const b=await begin();
  assert.match((await originalFetch(b.path,{headers:{cookie:b.cookie},redirect:"manual"})).headers.get("location"),/conflict/);
  assert.equal(records.users.length,2);assert.equal(records.users[0].googleSub,undefined);
});
