// Safe performance exercise: by default a synthetic in-memory database.
// Optional PERF_TEST_MONGO_URL must point to an isolated TEST cluster.
import {MongoClient} from "mongodb";
import express from "express";
import {randomUUID} from "node:crypto";
import {performance} from "node:perf_hooks";
import {registerCatalog} from "../catalog.js";
const rows=Array.from({length:10000},(_,i)=>({id:i+1,n:"Produto teste "+(i+1),cid:i%5+1,p:(i%2000+1)/10,sku:"TEST-"+(i+1),stock:10,active:true,desc:"Material de teste"}));
let client,db,server;
const matches=(r,q)=>Object.entries(q).every(([k,v])=>k==="$or"?v.some(x=>matches(r,x)):typeof v==="object"&&v.$regex!==undefined?new RegExp(v.$regex,v.$options).test(r[k]):r[k]===v);
const memory={countDocuments:async q=>rows.filter(r=>matches(r,q)).length,find(q){let all=rows.filter(r=>matches(r,q)),skip=0,limit=24;return {sort(s){all.sort((a,b)=>Object.entries(s).reduce((n,[k,v])=>n||((a[k]-b[k])*v),0));return this;},skip(n){skip=n;return this;},limit(n){limit=n;return this;},toArray:async()=>all.slice(skip,skip+limit)};}};
try{
 if(process.env.PERF_TEST_MONGO_URL){
   if(process.env.PERF_TEST_CONFIRM!=="ISOLATED_TEST_CLUSTER")throw Error("Use somente cluster isolado de teste.");
   client=await new MongoClient(process.env.PERF_TEST_MONGO_URL,{serverSelectionTimeoutMS:5000}).connect();
   db=client.db("marilia_perf_"+randomUUID().replaceAll("-",""));
   const c=db.collection("items");await c.insertMany(rows);await c.createIndexes([{key:{active:1,cid:1,id:1}},{key:{active:1,p:1,id:1}},{key:{active:1,cid:1,p:1,id:1}}]);
 }
 const app=express();registerCatalog(app,{col:()=>db?db.collection("items"):memory,admin:(_q,_s,n)=>n(),limit:()=>((_q,_s,n)=>n()),fail:m=>{throw Error(m);}});
 server=app.listen(0,"127.0.0.1");await new Promise(r=>server.once("listening",r));
 const base="http://127.0.0.1:"+server.address().port, times=[];
 await Promise.all(Array.from({length:8},async(_,worker)=>{for(let i=0;i<10;i++){
    const start=performance.now(),kind=(worker+i)%4;
    const q=kind===0?"page=400":kind===1?"category=2&page=5":kind===2?"sort=asc&page=21":"q=TEST-99";
    const r=await fetch(base+"/api/catalog?"+q);if(!r.ok)throw Error("HTTP "+r.status);
    const v=await r.json();if(v.rows.length>24||!v.total)throw Error("Resultado inválido");times.push(performance.now()-start);
 }}));
 times.sort((a,b)=>a-b);console.log(JSON.stringify({mode:db?"MongoDB isolado":"double em memória (não mede Atlas)",products:rows.length,requests:times.length,concurrency:8,errors:0,medianMs:Math.round(times[40]),p95Ms:Math.round(times[75]),maxMs:Math.round(times.at(-1))},null,2));
}finally{server?.close();if(db)await db.dropDatabase();await client?.close();}
