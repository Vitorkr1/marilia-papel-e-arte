import { MongoClient } from "mongodb";
import { seedCats, seedItems, seedCourses } from "./seed.js";
export async function connect(
  uri = process.env.MONGO_URL,
  name = process.env.DB_NAME,
) {
  if (!uri || !name || !/^[a-zA-Z0-9_-]+$/.test(name))
    throw Error("Configure MONGO_URL e DB_NAME");
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 8000,
    ...(process.env.NODE_ENV === "production"
      ? {
          tls: true,
          tlsAllowInvalidCertificates: false,
          tlsAllowInvalidHostnames: false,
        }
      : {}),
  });
  await client.connect();
  const db = client.db(name),
    col = (k) => db.collection(k);
  await col("nuvemshopRealDemoOrders").createIndex({clientId:1,storeId:1,activeSlot:1},{unique:true,partialFilterExpression:{activeSlot:true}});
  await col("users").createIndex({ email: 1 }, { unique: true });
  await col("users").createIndex({ googleSub: 1 }, { unique: true, sparse: true });
  await col("oauthFlows").createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await col("sessions").createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await col("sessions").createIndex({ uid: 1 });
  await col("passwordResets").createIndex({ tokenHash: 1 }, { unique: true });
  await col("passwordResets").createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  await col("recoveryLimits").createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
  for (const k of ["items", "cats", "courses", "orders", "enrollments"])
    await col(k).createIndex({ id: 1 }, { unique: true });
  await col("enrollments").createIndex(
    { courseId: 1, uid: 1 },
    { unique: true, partialFilterExpression: { live: true } },
  );
  await col("orders").createIndex({ uid: 1, created: -1 });
  for (const kind of ["orders", "enrollments"])
    await col(kind).createIndex({ uid: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: "string" } } });
  await col("items").createIndex({active:1,cid:1,id:1});
  await col("items").createIndex({active:1,p:1,id:1});
  await col("items").createIndex({active:1,cid:1,p:1,id:1});
  await col("mailOutbox").createIndex({status:1,nextAt:1,createdAt:1});
  await col("mailOutbox").createIndex({createdAt:-1});
  await col("mailOutbox").createIndex({uid:1,createdAt:1});
  await col("mailOutbox").createIndex({expires:1},{expireAfterSeconds:0});
  await col("audit").createIndex({at:-1,_id:-1});
  const tx = (fn) =>
    client.withSession((s) =>
      s.withTransaction(() => fn({ session: s }), {
        writeConcern: { w: "majority" },
        readConcern: { level: "snapshot" },
      }),
    );
  await tx(async (o) => {
    if (await col("meta").findOne({ _id: "catalog" }, o)) return;
    await col("meta").insertOne({ _id: "catalog", version: 1 }, o);
    for (const [k, values] of Object.entries({
      cats: seedCats,
      items: seedItems,
      courses: seedCourses,
    }))
      await col(k).insertMany(
        values.map((x) => ({ ...x, ...(k === "courses" ? { used: 0 } : {}) })),
        o,
      );
  });
  return { client, col, tx };
}


