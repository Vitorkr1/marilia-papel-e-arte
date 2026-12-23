import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createHash } from "node:crypto";
import { registerAccountRoutes, nextStatuses } from "./account.js";

test("status de pedidos e inscrições não permite reabrir registros encerrados", () => {
  assert.deepEqual(nextStatuses("orders", "Concluído"), []);
  assert.deepEqual(nextStatuses("orders", "Cancelado"), []);
  assert.deepEqual(nextStatuses("orders", "Simulado"), ["Em preparação","Cancelado"]);
  assert.deepEqual(nextStatuses("enrollments","Confirmada"), ["Cancelada"]);
  assert.deepEqual(nextStatuses("enrollments","Cancelada"), []);
});

test("perfil, senha e consulta de clientes exigem autorização e não expõem credenciais", async t => {
  const derive = async (p,s) => createHash("sha512").update(p+s).digest();
  const user = {_id:"u",name:"Cliente",email:"cliente@example.test",salt:"salt",role:"customer"};
  user.digest=(await derive("senha-antiga-123",user.salt)).toString("hex");
  let revoked=0, writes=0, filterSeen, projectionSeen;
  const users = {
    findOne: async()=>({...user}),
    updateOne: async (filter,update)=> {
      if (filter.digest && filter.digest!==user.digest) return {modifiedCount:0};
      writes++; Object.assign(user,update.$set); return {modifiedCount:1};
    },
    countDocuments: async (filter)=>{filterSeen=filter;return 1;},
    find: (filter, opts)=>{projectionSeen=opts.projection;return {
      sort(){return this},skip(){return this},limit(){return this},async toArray(){return [{name:user.name,email:user.email}]}
    }}
  };
  const app=express(); app.use(express.json());
  app.use((req,res,next)=>{ if(req.get("x-test-role")) req.user={_id:"u",role:req.get("x-test-role")}; next();});
  const fail=(message,http=400)=>{throw Object.assign(Error(message),{http})};
  registerAccountRoutes(app,{
    col:k=>k==="users"?users:{deleteMany:async f=>{assert.equal(f.uid,"u");revoked++;}},
    tx:fn=>fn({}), derive, fail, limit:()=> (req,res,next)=>next(),
    auth:(req,res,next)=>req.user?next():fail("Entre",401),
    admin:(req,res,next)=>req.user?.role==="admin"?next():fail("Restrito",403)
  });
  app.use((e,req,res,next)=>res.status(e.http||400).json({error:e.message}));
  const server=app.listen(0,"127.0.0.1"); t.after(()=>server.close());
  await new Promise(resolve=>server.once("listening",resolve));
  const url="http://127.0.0.1:"+server.address().port;
  const request=(path,role,body,method="POST")=>fetch(url+path,{method:body?method:"GET",headers:{"content-type":"application/json",...(role?{"x-test-role":role}:{})},body:body?JSON.stringify(body):undefined});
  assert.equal((await request("/api/account",null,{name:"Novo"},"PATCH")).status,401);
  assert.equal((await request("/api/account","customer",{name:"Novo",role:"admin"},"PATCH")).status,400);
  assert.equal((await request("/api/account","customer",{name:"Novo"},"PATCH")).status,200);
  assert.equal(user.name,"Novo");
  assert.equal((await request("/api/account/password","customer",{current:"incorreta-123",next:"senha-nova-123"})).status,401);
  assert.equal(revoked,0);
  assert.equal((await request("/api/account/password","customer",{current:"senha-antiga-123",next:"senha-nova-123"})).status,200);
  assert.equal(revoked,1);
  assert.equal(user.digest,(await derive("senha-nova-123",user.salt)).toString("hex"));
  assert.equal(writes,2);
  assert.equal((await request("/api/admin/customers","customer")).status,403);
  const response=await request("/api/admin/customers?q=.*","admin");
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{total:1,page:1,rows:[{name:"Novo",email:user.email}]});
  assert.equal(filterSeen.$or[0].name.$regex,"\\.\\*");
  assert.deepEqual(projectionSeen,{_id:0,name:1,email:1});
});
