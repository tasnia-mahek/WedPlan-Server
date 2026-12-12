import { Router } from "express";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";

const adminRouter = Router();
adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/overview", async (_request, response) => {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const users = database.collection("user");
  const services = database.collection("services");
  const transactions = database.collection("transactions");

  const [
    totalUsers,
    totalVendors,
    totalCustomers,
    totalServices,
    pendingServices,
    totalTransactions,
  ] = await Promise.all([
    users.countDocuments(),
    users.countDocuments({ role: "vendor" }),
    users.countDocuments({ role: "customer" }),
    services.countDocuments(),
    services.countDocuments({ status: "pending" }),
    transactions.countDocuments(),
  ]);

  response.json({
    totalUsers,
    totalVendors,
    totalCustomers,
    totalServices,
    pendingServices,
    totalTransactions,
  });
});

export default adminRouter;
