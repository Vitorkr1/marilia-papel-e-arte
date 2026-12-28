import test from "node:test";
import assert from "node:assert/strict";
import {base32,totp,matchStep,seal,open,mfaKey,verifyFactor} from "./mfa.js";
test("TOTP RFC 6238 e bloqueio de repetição",()=>{
 const secret=Buffer.from("12345678901234567890");
 assert.equal(base32(Buffer.from("foo")),"MZXW6");
 assert.equal(totp(secret,1),"287082");
 assert.equal(matchStep(secret,"287082",59000),1);
 assert.equal(matchStep(secret,"287082",59000,1),null);
});
test("segredo cifrado vinculado ao usuário",()=>{
 const k=mfaKey("ab".repeat(32)),secret=Buffer.from("secret"),cipher=seal(secret,k,"u1");
 assert.deepEqual(open(cipher,k,"u1"),secret);
 assert.throws(()=>open(cipher,k,"u2"));
 assert.equal(mfaKey("wrong"),null);
});
test("uma segunda tentativa concorrente do mesmo código é rejeitada",async()=>{
 const k=mfaKey("ab".repeat(32)),secret=Buffer.from("12345678901234567890"),step=Math.floor(Date.now()/30000);
 const user={_id:"u",mfa:{secret:seal(secret,k,"u"),lastStep:step-1}};
 let count=0;
 const col=()=>({updateOne:async()=>({modifiedCount:count++===0?1:0})});
 const fail=m=>{throw Error(m)};
 await verifyFactor(col,user,totp(secret,step),fail,k);
 await assert.rejects(verifyFactor(col,user,totp(secret,step),fail,k),/utilizado/);
});
test("sessão administrativa anterior à ativação não acessa APIs nem exportação", async t=>{
 const {createApp}=await import("./server.js");
 const col=k=>k==="sessions"?{findOne:async()=>({uid:"admin"})}:k==="users"?{findOne:async()=>({_id:"admin",role:"admin",mfaEnabled:true})}:{};
 const app=createApp({col,tx:f=>f({})},"http://127.0.0.1:3000",{notifications:false});
 const server=app.listen(0,"127.0.0.1");t.after(()=>server.close());await new Promise(r=>server.once("listening",r));
 const base="http://127.0.0.1:"+server.address().port, headers={cookie:"dev-session=old"};
 for(const path of ["/api/store?scope=admin","/api/admin/security","/api/admin/export/orders"])assert.equal((await fetch(base+path,{headers})).status,403);
});
