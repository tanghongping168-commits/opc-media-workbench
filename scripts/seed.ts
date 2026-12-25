import "dotenv/config";
import { createAuth } from "../src/server/auth";
import { db } from "../src/server/db";
const email = process.env.OPC_BOOTSTRAP_EMAIL;
const password = process.env.OPC_BOOTSTRAP_PASSWORD;
if (!email || !password || password.length < 12) throw new Error("Supply OPC_BOOTSTRAP_EMAIL and a unique OPC_BOOTSTRAP_PASSWORD of at least 12 characters; neither is logged.");
const existing = await db.user.findFirst();
if (existing && existing.email !== email) throw new Error("An owner already exists. Bootstrap cannot replace an owner.");
if (!existing) {
  const result = await createAuth(true).api.signUpEmail({ body: { email, password, name: process.env.OPC_BOOTSTRAP_NAME || "我的工作台" } });
  await db.preference.upsert({ where: { ownerId: result.user.id }, create: { ownerId: result.user.id }, update: {} });
}
console.log("Owner bootstrap complete. No sample data added.");
await db.$disconnect();

