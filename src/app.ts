import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { toNodeHandler } from "better-auth/node";
import multer from "multer";
import mongoose from "mongoose";
import { auth } from "./lib/auth.js";
import { env } from "./config/env.js";
import { requireAuth, requireRole } from "./middlewares/auth.js";
import adminRouter from "./routes/admin.js";
import bookingsRouter from "./routes/bookings.js";
import customerRouter from "./routes/customer.js";
import profileRouter from "./routes/profile.js";
import servicesRouter from "./routes/services.js";
import { stripeWebhookHandler } from "./routes/stripe-webhook.js";
import vendorRouter from "./routes/vendor.js";

const app = express();

app.use(helmet());
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
app.all("/api/auth/*splat", toNodeHandler(auth));

app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

app.use(express.json());

app.get("/api/health", (_request, response) => {
  const readyState = mongoose.connection.readyState;
  const databaseStates: Record<number, string> = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };

  response.status(readyState === 1 ? 200 : 503).json({
    status: readyState === 1 ? "ok" : "degraded",
    database: {
      state: databaseStates[readyState] ?? "unknown",
      readyState,
    },
    uptime: process.uptime(),
  });
});

app.get("/api/me", requireAuth, (request, response) => {
  const user = request.user;
  if (!user) {
    response.status(401).json({ message: "Authentication required" });
    return;
  }

  response.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image,
      role: user.role,
      isBlocked: user.isBlocked,
      subscriptionPlan: user.subscriptionPlan,
    },
  });
});

app.get("/api/admin/ping", requireAuth, requireRole("admin"), (_request, response) => {
  response.json({ message: "Admin access verified" });
});

app.get("/api/vendor/ping", requireAuth, requireRole("vendor"), (_request, response) => {
  response.json({ message: "Vendor access verified" });
});

app.get("/api/customer/ping", requireAuth, requireRole("customer"), (_request, response) => {
  response.json({ message: "Customer access verified" });
});

app.use("/api/services", servicesRouter);
app.use("/api/bookings", bookingsRouter);
app.use("/api/customer", customerRouter);
app.use("/api/profile", profileRouter);
app.use("/api/vendor", vendorRouter);
app.use("/api/admin", adminRouter);

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    callback(null, ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype));
  },
});

app.post(
  "/api/uploads/image",
  requireAuth,
  (request, response, next) => {
    imageUpload.single("image")(request, response, (error: unknown) => {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        response.status(400).json({ message: "Image must be 5MB or smaller." });
        return;
      }
      if (error || !request.file) {
        response.status(400).json({ message: "Upload one JPG, PNG, or WebP image." });
        return;
      }

      const file = request.file;
      const isJpeg = file.mimetype === "image/jpeg"
        && file.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
      const isPng = file.mimetype === "image/png"
        && file.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const isWebp = file.mimetype === "image/webp"
        && file.buffer.subarray(0, 4).toString("ascii") === "RIFF"
        && file.buffer.subarray(8, 12).toString("ascii") === "WEBP";
      if (!isJpeg && !isPng && !isWebp) {
        response.status(400).json({ message: "Only valid JPG, PNG, or WebP images are allowed." });
        return;
      }

      next();
    });
  },
  async (request, response) => {
    const body = new URLSearchParams({ image: request.file!.buffer.toString("base64") });
    const uploadUrl = new URL("https://api.imgbb.com/1/upload");
    uploadUrl.searchParams.set("key", env.IMGBB_API_KEY);

    let result: Response;
    try {
      result = await fetch(uploadUrl, { method: "POST", body });
    } catch {
      response.status(502).json({ message: "Image hosting service could not process the upload." });
      return;
    }

    let payload: { success?: boolean; data?: { url?: string } };
    try {
      payload = await result.json() as { success?: boolean; data?: { url?: string } };
    } catch {
      response.status(502).json({ message: "Image hosting service returned an invalid response." });
      return;
    }

    if (!result.ok || !payload.success || !payload.data?.url) {
      response.status(502).json({ message: "Image hosting service could not process the upload." });
      return;
    }

    response.json({ url: payload.data.url });
  },
);

app.use((_request, response) => {
  response.status(404).json({ message: "Route not found" });
});

const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  const message = error instanceof Error ? error.message : "Internal server error";
  response.status(500).json({ message });
};

app.use(errorHandler);

export default app;