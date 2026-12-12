import { auth, authMongoClient } from "../src/lib/auth.js";
import { env } from "../src/config/env.js";

async function seedAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;

  if (!email) throw new Error("Missing required environment variable: ADMIN_EMAIL");
  if (!password) throw new Error("Missing required environment variable: ADMIN_PASSWORD");

  await authMongoClient.connect();
  const users = authMongoClient.db(env.MONGODB_DB_NAME).collection("user");
  const existingUser = await users.findOne({ email });
  if (existingUser) {
    console.log(`Admin seed skipped; a user with ${email} already exists.`);
    return;
  }

  const created = await auth.api.signUpEmail({
    body: {
      name: "WedPlan Admin",
      email,
      password,
      role: "customer",
    },
  });

  const result = await users.updateOne(
    { id: created.user.id },
    { $set: { role: "admin", isBlocked: false, subscriptionPlan: "free" } },
  );
  if (result.matchedCount !== 1) {
    throw new Error("Admin user was created but could not be assigned the admin role.");
  }

  console.log(`Admin account created for ${email}.`);
}

seedAdmin()
  .catch((error: unknown) => {
    console.error("Failed to seed admin:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await authMongoClient.close();
  });