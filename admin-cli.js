import { ObjectId } from "mongodb";
import { connect } from "./database.js";
const email = process.argv[2]?.trim().toLowerCase();
if (!email || !ObjectId.isValid(process.argv[3] || ""))
  throw Error("Use npm run admin -- email identificador");
const { client, col, tx } = await connect();
try {
  await tx(async (o) => {
    const user = await col("users").findOne(
      { email, _id: new ObjectId(process.argv[3]) },
      o,
    );
    if (!user) throw Error("Crie a conta primeiro");
    if (!user.digest) throw Error("Crie uma conta administrativa com e-mail e senha (não somente Google)");
    await col("users").updateOne(
      { _id: user._id },
      { $set: { role: "admin" } },
      o,
    );
    await col("sessions").deleteMany({ uid: user._id }, o);
  });
  console.log("Acesso administrativo liberado. Entre novamente.");
} finally {
  await client.close();
}
