import test from "node:test";
import assert from "node:assert/strict";
import {workbook,reportRows} from "./production-tools.js";
test("planilha Excel usa texto explícito e não avalia fórmulas",()=>{
 const file=workbook([["=1+1","<abc>",25]]);
 assert.equal(file.readUInt32LE(0),0x04034b50);
 const source=file.toString();
 assert.match(source,/<c r="A1" t="inlineStr"><is><t xml:space="preserve">=1\+1/);
 assert.match(source,/&lt;abc&gt;/);
 assert.match(source,/<c r="C1"><v>25<\/v>/);
 assert.equal(file.readUInt32LE(file.length-22),0x06054b50);
});
test("relatórios não incluem e-mail, telefone ou endereço",()=>{
 const rows=reportRows("orders",[{id:"abc",email:"private@example.com",contact:"123",address:"rua",total:42,lines:[{name:"Caderno",qty:2}]}]);
 assert.equal(rows[1][3],"Caderno × 2");
 assert.ok(!JSON.stringify(rows).includes("private@example.com"));
});
