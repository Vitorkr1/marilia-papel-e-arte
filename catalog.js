import { z } from "zod";
const numberId = z.coerce.number().int().positive().safe();
const requestSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  q: z.string().trim().max(100).default(""),
  category: z.coerce.number().int().min(0).safe().default(0),
  sort: z.enum(["default","asc","desc"]).default("default"),
  scope: z.enum(["public","admin"]).default("public"),
  stock: z.enum(["all","low","empty"]).default("all"),
  status: z.enum(["all","active","inactive"]).default("all"),
});
const projection = { _id:0, id:1, n:1, cid:1, p:1, sku:1, stock:1, active:1, desc:1 };
const imageRef = x => ({...x,img:"/api/catalog/image/"+x.id});
export function catalogQuery(query, admin) {
  const input = requestSchema.parse(query);
  if (input.scope === "admin" && !admin) throw Object.assign(Error("Acesso restrito"),{http:403});
  const full = input.scope === "admin";
  const filter = full ? {} : {active:true};
  if(input.category) filter.cid = input.category;
  if(input.q) {
    const regex = input.q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    filter.$or = ["n","sku","desc"].map(k=>({[k]:{$regex:regex,$options:"i"}}));
  }
  if(full && input.status !== "all") filter.active=input.status==="active";
  if(full && input.stock==="low") filter.stock={$gt:0,$lte:5};
  if(full && input.stock==="empty") filter.stock=0;
  const sort = input.sort==="default"?{id:1}:{p:input.sort==="asc"?1:-1,id:1};
  return {input,filter,sort,pageSize:full?25:24};
}
export function registerCatalog(app,{col,admin,limit,fail}) {
  app.get("/api/catalog",limit(120),async(req,res)=>{
    const {input,filter,sort,pageSize}=catalogQuery(req.query,req.user?.role==="admin");
    const collection=col("items");
    const total=await collection.countDocuments(filter);
    const pages=Math.max(1,Math.ceil(total/pageSize)),page=Math.min(input.page,pages);
    const rows=await collection.find(filter,{projection}).sort(sort).skip((page-1)*pageSize).limit(pageSize).toArray();
    res.json({total,pages,page,rows:rows.map(imageRef)});
  });
  app.get("/api/catalog/items",limit(120),async(req,res)=>{
    const ids=z.string().max(1800).default("").parse(req.query.ids).split(",").filter(Boolean).map(v=>numberId.parse(v));
    if(ids.length>100) fail("Limite de produtos excedido");
    const rows=await col("items").find({active:true,id:{$in:ids}},{projection}).toArray();
    res.json({rows:rows.map(imageRef)});
  });
  app.get("/api/catalog/image/:id",limit(2400),async(req,res)=>{
    const filter={id:numberId.parse(req.params.id)};
    if(req.user?.role!=="admin") filter.active=true;
    const item=await col("items").findOne(filter,{projection:{img:1}});
    if(!item) return res.sendStatus(404);
    res.set("Cache-Control","private, max-age=60");
    const match= /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(item.img||"");
    if(match) return res.type("image/"+match[1]).send(Buffer.from(match[2],"base64"));
    const name=/^(papelaria|bomboniere|confeitaria|descartaveis|utilidades|cupcake|craft|kit|confeitos)$/.test(item.img)?item.img:"papelaria";
    res.redirect(302,"/assets/"+name+".jpg");
  });
  app.get("/api/admin/item/:id",admin,limit(60),async(req,res)=>{
    const row=await col("items").findOne({id:numberId.parse(req.params.id)},{projection:{_id:0}});
    if(!row) fail("Produto não encontrado",404);
    res.json(row);
  });
}
