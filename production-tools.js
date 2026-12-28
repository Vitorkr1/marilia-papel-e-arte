import {z} from "zod";
const xml=s=>String(s??"").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/gu,"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
const table=Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(data){let c=0xffffffff;for(const v of data)c=table[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(files){const parts=[],directory=[];let offset=0,dirSize=0;for(const [name,value] of Object.entries(files)){
 const path=Buffer.from(name),data=Buffer.from(value),crc=crc32(data),local=Buffer.alloc(30),entry=Buffer.alloc(46);
 local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(path.length,26);
 entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(data.length,20);entry.writeUInt32LE(data.length,24);entry.writeUInt16LE(path.length,28);entry.writeUInt32LE(offset,42);
 parts.push(local,path,data);directory.push(entry,path);offset+=local.length+path.length+data.length;dirSize+=entry.length+path.length;
 }const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(directory.length/2,8);end.writeUInt16LE(directory.length/2,10);end.writeUInt32LE(dirSize,12);end.writeUInt32LE(offset,16);return Buffer.concat([...parts,...directory,end]);}
export function workbook(rows){const namespace="http://schemas.openxmlformats.org",rel=namespace+"/package/2006/relationships",office=namespace+"/officeDocument/2006/relationships",sheet=namespace+"/spreadsheetml/2006/main";const begin='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const body=rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>typeof v==="number"&&Number.isFinite(v)?'<c r="'+String.fromCharCode(65+j)+(i+1)+'"><v>'+v+'</v></c>':'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>').join("")+'</row>').join("");
 return zip({
 "[Content_Types].xml":begin+'<Types xmlns="'+namespace+'/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 "_rels/.rels":begin+'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+office+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 "xl/workbook.xml":begin+'<workbook xmlns="'+sheet+'" xmlns:r="'+office+'"><sheets><sheet name="Demonstracao" sheetId="1" r:id="rId1"/></sheets></workbook>',
 "xl/_rels/workbook.xml.rels":begin+'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+office+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
 "xl/worksheets/sheet1.xml":begin+'<worksheet xmlns="'+sheet+'"><cols><col min="1" max="7" width="24" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>'
 });
}
export function reportRows(kind,records){return [["Referência","Data (Recife)","Status","Itens / oficina","Total simulado (R$)","Forma de pagamento"],...records.map(r=>[r.id,r.created?new Date(r.created).toLocaleString("pt-BR",{timeZone:"America/Recife"}):"",r.status,kind==="orders"?(r.lines||[]).map(x=>x.name+" × "+x.qty).join("; ").slice(0,1800):r.course,Number(r.total||0),r.payment])];}
export function registerReports(app,{col,admin,limit}){
 app.get("/api/admin/export/:kind",admin,limit(5),async(req,res)=>{
 const kind=z.enum(["orders","enrollments"]).parse(req.params.kind);
 const q=z.strictObject({page:z.coerce.number().int().min(1).max(100000).default(1)}).parse(req.query);
 const projection={_id:0,id:1,created:1,status:1,total:1,payment:1,course:1,"lines.name":1,"lines.qty":1};
 const records=await col(kind).find({}, {projection}).sort({created:-1,id:1}).skip((q.page-1)*1000).limit(1000).toArray();
 res.set("Content-Disposition",'attachment; filename="marilia-'+kind+'-demo-'+q.page+'.xlsx"').type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(workbook(reportRows(kind,records)));
 });
}
export function registerSeo(app,origin){
 const indexing=process.env.PUBLIC_INDEXING==="true";
 app.get("/robots.txt",(req,res)=>res.type("text/plain").send("User-agent: *\nDisallow: /api/\nDisallow: /admin.html\n"+(indexing?"Sitemap: "+origin+"/sitemap.xml\n":"")));
 app.get("/sitemap.xml",(req,res)=>indexing?res.type("application/xml").send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>'+xml(origin)+'/</loc></url></urlset>'):res.status(404).end());
 app.use((req,res,next)=>{if(!indexing||req.path==="/admin.html"||req.path.startsWith("/api/"))res.set("X-Robots-Tag","noindex, nofollow");next();});
}
