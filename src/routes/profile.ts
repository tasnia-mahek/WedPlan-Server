import { Router, type Request, type Response } from "express";
import { ObjectId, type Filter } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { requireAuth } from "../middlewares/auth.js";

type ProfileUserDocument = {
  _id: ObjectId;
  id?: string;
  name?: string;
  email?: string;
  image?: string | null;
  role?: string;
  businessName?: string;
};

const profileRouter = Router();
profileRouter.use(requireAuth);

profileRouter.patch("/", async (request, response) => {
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    response.status(400).json({ message: "Request body must be an object." });
    return;
  }

  const allowedFields = new Set(["name", "image", "businessName"]);
  const unsupportedField = Object.keys(body).find((key) => !allowedFields.has(key));
  if (unsupportedField) {
    response.status(400).json({ message: `${unsupportedField} cannot be changed through profile settings.` });
    return;
  }
  if (Object.keys(body).length === 0) {
    response.status(400).json({ message: "Provide at least one profile field to update." });
    return;
  }

  const updates: Record<string, string> = {};
  const fieldErrors: Record<string, string> = {};
  if (Object.hasOwn(body, "name")) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100) {
      fieldErrors.name = "Name is required and must be 100 characters or fewer.";
    } else {
      updates.name = body.name.trim();
    }
  }
  if (Object.hasOwn(body, "image")) {
    if (typeof body.image !== "string" || body.image.length > 2048) {
      fieldErrors.image = "Choose a valid profile image.";
    } else {
      try {
        const image = new URL(body.image);
        if (image.protocol !== "http:" && image.protocol !== "https:") {
          fieldErrors.image = "Choose a valid profile image URL.";
        } else {
          updates.image = image.toString();
        }
      } catch {
        fieldErrors.image = "Choose a valid profile image URL.";
      }
    }
  }
  if (Object.hasOwn(body, "businessName")) {
    if (request.user!.role !== "vendor") {
      fieldErrors.businessName = "Only vendors can update a business name.";
    } else if (typeof body.businessName !== "string" || body.businessName.trim().length > 120) {
      fieldErrors.businessName = "Business name must be 120 characters or fewer.";
    } else {
      updates.businessName = body.businessName.trim();
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    response.status(400).json({ message: "Please correct your profile details.", fieldErrors });
    return;
  }

  const filter: Filter<ProfileUserDocument> = ObjectId.isValid(request.user!.id)
    ? { $or: [{ _id: new ObjectId(request.user!.id) }, { id: request.user!.id }] }
    : { id: request.user!.id };
  const users = authMongoClient.db(env.MONGODB_DB_NAME).collection<ProfileUserDocument>("user");
  const result = await users.updateOne(filter, { $set: updates });
  if (result.matchedCount === 0) {
    response.status(404).json({ message: "User not found." });
    return;
  }

  const user = await users.findOne(filter, {
    projection: { name: 1, email: 1, image: 1, role: 1, businessName: 1 },
  });
  if (!user) {
    response.status(404).json({ message: "User not found." });
    return;
  }
  response.json({
    message: "Profile updated.",
    user: {
      id: user._id.toHexString(),
      name: user.name ?? "",
      email: user.email ?? "",
      image: typeof user.image === "string" ? user.image : null,
      role: user.role ?? request.user!.role,
      businessName: user.businessName ?? null,
    },
  });
});

export default profileRouter;
