import {createHmac, randomBytes, createCipheriv, createDecipheriv, createHash, timingSafeEqual} from "node:crypto";
import {z} from "zod";
const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(buf){let bits=0,v=0,out="";for(const b of buf){v=(v<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(v>>>(bits-5))&31];bits-=5;}}if(bits)out+=alphabet[(v<<(5-bits))&31];return out;}
export function totp(secret,step){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(step));const mac=createHmac("sha1",secret).update(b).digest();return String((mac.readUInt32BE(mac.at(-1)&15)&0x7fffffff)%1000000).padStart(6,"0");}
export function matchStep(secret,code,now=Date.now(),last=-1){if(!/^\d{6}$/.test(code))return null;const step=Math.floor(now/30000);for(const s of [step,step-1,step+1])if(s>last&&timingSafeEqual(Buffer.from(totp(secret,s)),Buffer.from(code)))return s;return null;}
export function mfaKey(value=process.env.ADMIN_MFA_KEY){return typeof value==="string"&&/^[a-f0-9]{64}$/i.test(value)?Buffer.from(value,"hex"):null;}
export function seal(secret,key,uid){const iv=randomBytes(12),c=createCipheriv("aes-256-gcm",key,iv);c.setAAD(Buffer.from(String(uid)));const data=Buffer.concat([c.update(secret),c.final()]);return [iv,c.getAuthTag(),data].map(b=>b.toString("hex")).join(".");}
export function open(value,key,uid){const [iv,tag,data]=value.split(".").map(x=>Buffer.from(x,"hex"));const c=createDecipheriv("aes-256-gcm",key,iv);c.setAAD(Buffer.from(String(uid)));c.setAuthTag(tag);return Buffer.concat([c.update(data),c.final()]);}
const recoveryHash=(s)=>createHash("sha256").update(s).digest("hex");
export async function verifyFactor(col,user,code,fail,key=mfaKey()){
  if(!key)fail("Autenticação administrativa indisponível. Contate o responsável.",503);
  if(!code)fail("Informe o código do autenticador ou de recuperação.",401);
  if(/^[a-f0-9]{24}$/i.test(code)){
    const digest=recoveryHash(code.toLowerCase());
    const r=await col("users").updateOne({_id:user._id,role:"admin","mfa.secret":user.mfa.secret,"mfa.recovery":digest},{$pull:{"mfa.recovery":digest}});
    if(!r.modifiedCount)fail("Código inválido ou já utilizado.",401);
    return;
  }
  const step=matchStep(open(user.mfa.secret,key,user._id),code,Date.now(),user.mfa.lastStep);
  if(step===null)fail("Código inválido ou já utilizado.",401);
  const r=await col("users").updateOne({_id:user._id,role:"admin","mfa.secret":user.mfa.secret,"mfa.lastStep":{$lt:step}},{$set:{"mfa.lastStep":step}});
  if(!r.modifiedCount)fail("Código inválido ou já utilizado.",401);
}
export function registerMfa(app,{col,tx,admin,limit,derive,fail}){
  app.get("/api/admin/security",admin,limit(30),async(req,res)=>{
    const u=await col("users").findOne({_id:req.user._id},{projection:{mfa:1}});
    res.json({enabled:!!u?.mfa,configured:!!mfaKey(),remaining:u?.mfa?.recovery?.length??0});
  });
  app.post("/api/admin/security/setup",admin,limit(5),async(req,res)=>{
    const {password}=z.strictObject({password:z.string().min(12).max(128)}).parse(req.body);
    const key=mfaKey();if(!key)fail("Configure ADMIN_MFA_KEY no servidor.",503);
    const u=await col("users").findOne({_id:req.user._id,role:"admin"});
    if(u?.mfa)fail("Segundo fator já ativo.",409);
    if(!u?.digest||! /^[a-f0-9]{128}$/.test(u.digest)||!timingSafeEqual(await derive(password,u.salt),Buffer.from(u.digest,"hex")))fail("Senha inválida.",401);
    const secret=randomBytes(20),cipher=seal(secret,key,u._id);
    const r=await col("users").updateOne({_id:u._id,role:"admin",digest:u.digest,mfa:{$exists:false}},{$set:{mfaPending:{secret:cipher,expires:new Date(Date.now()+10*60000)}}});
    if(!r.modifiedCount)fail("Conta alterada. Tente novamente.",409);
    res.json({secret:base32(secret)});
  });
  app.post("/api/admin/security/confirm",admin,limit(8),async(req,res)=>{
    const {code}=z.strictObject({code:z.string().regex(/^\d{6}$/)}).parse(req.body);
    const key=mfaKey();if(!key)fail("Segundo fator indisponível.",503);
    if(!req.sid)fail("Sessão inválida.",401);
    const u=await col("users").findOne({_id:req.user._id,role:"admin"});
    if(u?.mfa||!u?.mfaPending||u.mfaPending.expires<=new Date())fail("Inicie a configuração novamente.",409);
    const step=matchStep(open(u.mfaPending.secret,key,u._id),code);
    if(step===null)fail("Código inválido.",401);
    const codes=Array.from({length:8},()=>randomBytes(12).toString("hex"));
    await tx(async o=>{
      const r=await col("users").updateOne({_id:u._id,role:"admin",mfa:{$exists:false},"mfaPending.secret":u.mfaPending.secret,"mfaPending.expires":{$gt:new Date()}},{$set:{mfa:{secret:u.mfaPending.secret,lastStep:step,recovery:codes.map(recoveryHash)}},$unset:{mfaPending:""}},o);
      if(!r.modifiedCount)fail("Configuração expirou.",409);
      const s=await col("sessions").updateOne({_id:req.sid,uid:u._id},{$set:{mfaVerified:true}},o);
      if(!s.matchedCount)fail("Sessão não encontrada.",401);
      await col("sessions").deleteMany({uid:u._id,_id:{$ne:req.sid}},o);
    });
    res.json({codes});
  });
}
