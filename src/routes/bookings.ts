import { Router } from "express";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import type { BookingDocument, ServiceDocument } from "../types/business-data.js";

const bookingsRouter = Router();

bookingsRouter.post("/", requireAuth, requireRole("customer"), async (request, response) => {
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    response.status(400).json({ message: "Request body must be an object." });
    return;
  }

  const serviceId = typeof body.serviceId === "string" ? body.serviceId : "";
  const eventDateValue = body.eventDate;
  const eventLocation = typeof body.eventLocation === "string" ? body.eventLocation.trim() : "";
  const message = body.message === undefined ? "" : body.message;
  const fieldErrors: Record<string, string> = {};

  if (!/^[a-f\d]{24}$/i.test(serviceId)) {
    fieldErrors.serviceId = "This service link is invalid.";
  }
  if (typeof eventDateValue !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(eventDateValue)) {
    fieldErrors.eventDate = "Enter a valid event date.";
  } else {
    const parsedDate = new Date(`${eventDateValue}T00:00:00.000Z`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== eventDateValue) {
      fieldErrors.eventDate = "Enter a valid event date.";
    }
  }
  if (typeof body.eventLocation !== "string" || !eventLocation || eventLocation.length > 200) {
    fieldErrors.eventLocation = "Enter an event location of 200 characters or fewer.";
  }
  if (typeof message !== "string" || message.length > 2000) {
    fieldErrors.message = "Message must be 2000 characters or fewer.";
  }
  if (Object.keys(fieldErrors).length > 0) {
    response.status(400).json({ message: "Please correct the booking details.", fieldErrors });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const service = await database.collection<ServiceDocument>("services").findOne({
    _id: new ObjectId(serviceId),
    status: "approved",
    isActive: true,
  });
  if (!service) {
    response.status(404).json({ message: "This service is unavailable for booking." });
    return;
  }
  if (service.vendorId === request.user!.id) {
    response.status(403).json({ message: "You cannot book your own service." });
    return;
  }

  const parsedEventDate = new Date(`${eventDateValue as string}T00:00:00.000Z`);
  const bookings = database.collection<BookingDocument>("bookings");
  const duplicate = await bookings.findOne({
    customerId: request.user!.id,
    serviceId,
    eventDate: parsedEventDate,
    status: { $in: ["pending", "accepted"] },
  });
  if (duplicate) {
    response.status(409).json({ message: "You already have an active booking request for this service and event date." });
    return;
  }

  const booking: BookingDocument = {
    serviceId,
    vendorId: service.vendorId,
    customerId: request.user!.id,
    eventDate: parsedEventDate,
    eventLocation,
    message: message as string,
    status: "pending",
    createdAt: new Date(),
  };
  const result = await bookings.insertOne(booking);
  response.status(201).json({
    message: "Your booking request has been sent.",
    booking: { ...booking, id: result.insertedId.toHexString() },
  });
});

export default bookingsRouter;
