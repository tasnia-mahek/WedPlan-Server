import mongoose from "mongoose";
import { env } from "./config/env.js";
import { authMongoClient } from "./lib/auth.js";
import app from "./app.js";

async function startServer() {
  await Promise.all([
    mongoose.connect(env.MONGODB_URI),
    authMongoClient.connect(),
  ]);

  app.listen(env.PORT, () => {
    console.log(`WedPlan server listening on port ${env.PORT}`);
  });
}

startServer().catch((error: unknown) => {
  console.error("Failed to start WedPlan server:", error);
  process.exitCode = 1;
});