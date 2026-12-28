import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { makeRecovery, recoveryMail } from "./recovery.js";

const derive = async (p,s)=>createHash("sha512").update(p+s).digest();
function fixture(role="customer") {
  let clock=1_700_000_000_000, record, throttle=0, revoked=0;
  const user={_id:"u1", email:"client@example.test", role, digest:"a".repeat(128)};
  const emails=[];
  const expired = query=>record.expires <= query.expires.$gt;
  const cols={
    recoveryLimits:{async updateOne(q,u){if(throttle>q.expires.$lte)throw Object.assign(Error(),{code:11000});throttle=u.$set.expires;}},
    users:{async findOne(q){return q.email===user.email && q.role===user.role?{...user}:null;},async updateOne(q,u){if(q._id!==user._id||q.role!==user.role||q.digest!==user.digest)return {modifiedCount:0}; Object.assign(user,u.$set);return {modifiedCount:1};}},
    passwordResets:{
      async replaceOne(q,r){record={...r};},
      async findOne(q){return record && record.tokenHash===q.tokenHash && !expired(q)?{...record}:null;},
      async findOneAndDelete(q){const r=await this.findOne(q);if(r&&q._id===r._id){record=undefined;return r;}return null;},
      async deleteOne(q){if(record?.tokenHash===q.tokenHash)record=undefined;}
    },
    sessions:{async deleteMany(q){assert.equal(q.uid,user._id);revoked++;}},
    oauthFlows:{async deleteMany(){}}
  };
  const recovery=makeRecovery({col:k=>cols[k],tx:fn=>fn({}),derive,origin:"https://example.test",send:async(...args)=>emails.push(args),now:()=>clock});
  return {recovery,user,emails,get record(){return record},get revoked(){return revoked},advance:ms=>clock+=ms};
}
function token(f){return f.emails[0][2].match(/#redefinir=([a-f0-9]{64})/)[1];}
test("recuperação: token não é armazenado em claro, uso único, revoga sessões",async()=>{
  const f=fixture();
  await f.recovery.request(f.user.email);
  assert.equal(f.emails.length,1);
  const t=token(f);assert.equal(f.record.tokenHash,createHash("sha256").update(t).digest("hex"));
  assert.ok(!JSON.stringify(f.record).includes(t));
  await f.recovery.request(f.user.email);assert.equal(f.emails.length,1);
  assert.equal(await f.recovery.reset(t,"senha-nova-segura"),true);
  assert.equal(f.revoked,1);
  assert.equal(await f.recovery.reset(t,"outra-senha-123"),false);
});
test("recuperação: expiração, alteração de senha e conta administrativa",async()=>{
  const f=fixture();await f.recovery.request(f.user.email);f.advance(20*60_000+1);
  assert.equal(await f.recovery.reset(token(f),"senha-nova-segura"),false);
  assert.equal(f.revoked,0);
  const g=fixture();await g.recovery.request(g.user.email);g.user.digest="b".repeat(128);
  assert.equal(await g.recovery.reset(token(g),"senha-nova-segura"),false);
  const a=fixture("admin");await a.recovery.request(a.user.email);assert.equal(a.emails.length,0);
});
test("remetente opcional e requisição de e-mail no destino esperado",async()=>{
  assert.equal(recoveryMail({}),null);
  let call;
  const send=recoveryMail({RESEND_API_KEY:"test_key",RECOVERY_FROM:"Store <store@example.test>"},async(...args)=>{call=args;return {ok:true};});
  await send("client@example.test","Assunto","texto");
  assert.equal(call[0],"https://api.resend.com/emails");
  assert.deepEqual(JSON.parse(call[1].body).to,["client@example.test"]);
});
