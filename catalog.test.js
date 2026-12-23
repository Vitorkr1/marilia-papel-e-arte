import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { catalogQuery, registerCatalog } from "./catalog.js";
import { registerManagement } from "./management.js";

test("catálogo limita página, usa filtro literal e não libera inativos a clientes",()=>{
  const q=catalogQuery({q:".*",page:"2",category:"3",sort:"desc",status:"inactive"},false);
  assert.equal(q.pageSize,24);assert.equal(q.filter.active,true);assert.equal(q.filter.cid,3);
  assert.equal(q.filter.$or[0].n.$regex,"\\.\\*");assert.deepEqual(q.sort,{p:-1,id:1});
  assert.throws(()=>catalogQuery({scope:"admin"},false),/restrito/);
  assert.equal(catalogQuery({scope:"admin",stock:"low",status:"inactive"},true).filter.active,false);
  assert.throws(()=>catalogQuery({page:"0"},false));assert.throws(()=>catalogQuery({q:"x".repeat(101)},false));
});
test("paginação de 10 mil itens e isolamento de rotas administrativas",async t=>{
  const entries=Array.from({length:10050},(_,i)=>({id:i+1,n:"Produto "+(i+1),active:true,stock:10,p:12,img:"data:image/jpeg;base64,YQ=="}));
  const project=(x,p)=>Object.fromEntries(Object.entries(x).filter(([k])=>p[k]===1));
  const items={
    countDocuments:async()=>entries.length,
    find:(filter,{projection})=>{
      let result=filter.id?.$in?entries.filter(x=>filter.id.$in.includes(x.id)):entries.slice();
      return {sort(){return this},skip(n){result=result.slice(n);return this},limit(n){result=result.slice(0,n);return this},async toArray(){return result.map(x=>project(x,projection))}};
    },
    findOne:async (f,{projection})=>{const x=entries.find(x=>x.id===f.id&&(!f.active||x.active));return x?projection._id===0?x:project(x,projection):null;},
  };
  const app=express();
  app.use((req,res,next)=>{if(req.get("x-test-admin"))req.user={role:"admin"};next();});
  const fail=(message,http=400)=>{throw Object.assign(Error(message),{http});};
  const admin=(req,res,next)=>req.user?.role==="admin"?next():fail("Acesso restrito",403);
  const limit=()=> (req,res,next)=>next();
  registerCatalog(app,{col:()=>items,admin,limit,fail});
  registerManagement(app,{col:()=>items,admin,limit});
  app.use((e,req,res,next)=>res.status(e.http||400).json({error:e.message}));
  const server=app.listen(0,"127.0.0.1"); t.after(()=>server.close());
  await new Promise(resolve=>server.once("listening",resolve));
  const url="http://127.0.0.1:"+server.address().port;
  const get=(path,role)=>fetch(url+path,{headers:role?{"x-test-admin":"1"}:{}});
  const first=await (await get("/api/catalog?page=1")).json();
  assert.equal(first.total,10050);assert.equal(first.rows.length,24);assert.equal(first.rows[0].img,"/api/catalog/image/1");
  const last=await (await get("/api/catalog?page=99999")).json();
  assert.equal(last.page,419);assert.equal(last.rows.at(-1).id,10050);
  const cart=await (await get("/api/catalog/items?ids=1,10050")).json();assert.deepEqual(cart.rows.map(x=>x.id),[1,10050]);
  assert.equal((await get("/api/catalog?scope=admin")).status,403);
  assert.equal((await get("/api/admin/item/1")).status,403);
  assert.equal((await get("/api/admin/overview")).status,403);
  assert.equal((await get("/api/admin/audit")).status,403);
  const adminPage=await(await get("/api/catalog?scope=admin",true)).json();assert.equal(adminPage.rows.length,25);
  const image=await get("/api/catalog/image/1");assert.equal(image.headers.get("content-type"),"image/jpeg");assert.equal(await image.text(),"a");
});
