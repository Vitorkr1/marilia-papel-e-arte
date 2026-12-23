import { z } from "zod";
export function registerManagement(app,{col,admin,limit}) {
  app.get("/api/admin/overview",admin,limit(30),async(req,res)=>{
    const since=new Date(Date.now()-30*86400000);
    const [inventory,customers,low,orders,enrollments,categories,daily] = await Promise.all([
      col("items").aggregate([{$group:{_id:null,total:{$sum:1},active:{$sum:{$cond:["$active",1,0]}},units:{$sum:"$stock"},empty:{$sum:{$cond:[{$eq:["$stock",0]},1,0]}},low:{$sum:{$cond:[{$and:[{$gt:["$stock",0]},{$lte:["$stock",5]}]},1,0]}}}}]).toArray(),
      col("users").countDocuments({role:"customer"}),
      col("items").find({active:true,stock:{$lte:5}},{projection:{_id:0,id:1,n:1,stock:1}}).sort({stock:1,id:1}).limit(10).toArray(),
      col("orders").aggregate([{$group:{_id:"$status",count:{$sum:1},total:{$sum:"$total"}}}]).toArray(),
      col("enrollments").aggregate([{$group:{_id:"$status",count:{$sum:1},total:{$sum:"$total"}}}]).toArray(),
      col("items").aggregate([{$group:{_id:"$cid",count:{$sum:1},units:{$sum:"$stock"}}}]).toArray(),
      col("orders").aggregate([{$match:{created:{$gte:since},status:{$ne:"Cancelado"}}},{$group:{_id:{$dateToString:{format:"%Y-%m-%d",date:"$created",timezone:"America/Recife"}},count:{$sum:1},total:{$sum:"$total"}}},{$sort:{_id:1}}]).toArray(),
    ]);
    res.json({inventory:inventory[0]||{total:0,active:0,units:0,empty:0,low:0},customers,low,orders,enrollments,categories,daily});
  });
  app.get("/api/admin/audit",admin,limit(30),async(req,res)=>{
    const page=z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.page);
    const collection=col("audit"),total=await collection.countDocuments({});
    const pages=Math.max(1,Math.ceil(total/25)),current=Math.min(page,pages);
    const rows=await collection.aggregate([{$sort:{at:-1,_id:-1}},{$skip:(current-1)*25},{$limit:25},{$lookup:{from:"users",localField:"actor",foreignField:"_id",as:"author"}},{$project:{_id:0,at:1,kind:1,action:1,ref:1,actor:{$ifNull:[{$arrayElemAt:["$author.name",0]},"Conta removida"]}}}]).toArray();
    res.json({total,page:current,pages,rows});
  });
}
