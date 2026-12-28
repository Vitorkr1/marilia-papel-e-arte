// Exercício de restauração apenas com registros fictícios em cluster de teste.
import {MongoClient} from "mongodb";
import {randomUUID} from "node:crypto";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
const uri=process.env.BACKUP_TEST_MONGO_URL;
if(!uri||process.env.BACKUP_TEST_CONFIRM!=="ISOLATED_TEST_CLUSTER")throw Error("Configure BACKUP_TEST_MONGO_URL e confirme um cluster isolado.");
for(const cli of ["mongodump","mongorestore"])if(spawnSync(cli,["--version"],{stdio:"ignore"}).status!==0)throw Error("Instale MongoDB Database Tools: "+cli);
const id=randomUUID().replaceAll("-",""),source="marilia_backup_test_"+id,target="marilia_restore_test_"+id;
const temp=await mkdtemp(join(tmpdir(),"marilia-restore-"));let client;
const config=join(temp,"mongo.yml"),archive=join(temp,"test.archive.gz");
try{
 await writeFile(config,JSON.stringify({uri}),{mode:0o600}); // URI não aparece na linha de comando.
 client=await new MongoClient(uri,{serverSelectionTimeoutMS:5000}).connect();
 const original=client.db(source).collection("products");
 const sample=[{_id:1,sku:"TEST-1",stock:10},{_id:2,sku:"TEST-2",stock:0}];
 await original.insertMany(sample);await original.createIndex({sku:1},{unique:true});
 const run=(cmd,args)=>{const r=spawnSync(cmd,args,{stdio:"ignore",timeout:120000});if(r.status!==0)throw Error(cmd+" falhou; confira acesso e ferramentas sem expor credenciais.");};
 run("mongodump",["--config",config,"--db",source,"--archive="+archive,"--gzip"]);
 run("mongorestore",["--config",config,"--archive="+archive,"--gzip","--nsInclude",source+".*","--nsFrom",source+".*","--nsTo",target+".*"]);
 const restored=client.db(target).collection("products");
 assert.deepEqual(await restored.find({}).sort({_id:1}).toArray(),sample);
 assert.ok((await restored.indexes()).some(i=>i.unique&&i.key.sku===1));
 console.log("Restauração de teste: 2 documentos e índice único validados.");
}finally{
 try{if(client){await client.db(source).dropDatabase();await client.db(target).dropDatabase();}}finally{await client?.close();await rm(temp,{recursive:true,force:true});}
}
