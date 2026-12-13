import { Router } from "express";
import { ObjectId, type Filter } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import type { BookingDocument, ServiceDocument } from "../types/business-data.js";

type CustomerUserDocument = {
  _id: ObjectId;
  id?: string;
  name?: string;
  email?: string;
  image?: string | null;
  businessName?: string;
};

const customerRouter = Router();
customerRouter.use(requireAuth, requireRole("customer"));

customerRouter.get("/overview", async (request, response) => {
  const bookings = authMongoClient.db(env.MONGODB_DB_NAME).collection<BookingDocument>("bookings");
  const customerId = request.user!.id;
  const [totalBookingRequests, pendingBookings, acceptedBookings, rejectedBookings] = await Promise.all([
    bookings.countDocuments({ customerId }),
    bookings.countDocuments({ customerId, status: "pending" }),
    bookings.countDocuments({ customerId, status: "accepted" }),
    bookings.countDocuments({ customerId, status: "rejected" }),
  ]);
  response.json({ totalBookingRequests, pendingBookings, acceptedBookings, rejectedBookings });
});

customerRouter.get("/bookings", async (request, response) => {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const bookings = await database.collection<BookingDocument>("bookings")
    .find({ customerId: request.user!.id })
    .sort({ createdAt: -1 })
    .toArray();
  const serviceIds = [...new Set(bookings.map((booking) => String(booking.serviceId)))];
  const vendorIds = [...new Set(bookings.map((booking) => String(booking.vendorId)))];
  const serviceObjectIds = serviceIds.filter((id) => /^[a-f\d]{24}$/i.test(id)).map((id) => new ObjectId(id));
  const vendorObjectIds = vendorIds.filter((id) => /^[a-f\d]{24}$/i.test(id)).map((id) => new ObjectId(id));
  const serviceClauses: Filter<ServiceDocument>[] = [
    ...(serviceObjectIds.length ? [{ _id: { $in: serviceObjectIds } }] : []),
  ];
  const vendorClauses: Filter<CustomerUserDocument>[] = [
    ...(vendorObjectIds.length ? [{ _id: { $in: vendorObjectIds } }] : []),
    ...(vendorIds.length ? [{ id: { $in: vendorIds } }] : []),
  ];
  const [services, vendors] = await Promise.all([
    serviceClauses.length
      ? database.collection<ServiceDocument>("services").find({ $or: serviceClauses }).toArray()
      : [],
    vendorClauses.length
      ? database.collection<CustomerUserDocument>("user").find(
        { $or: vendorClauses },
        { projection: { name: 1, email: 1, image: 1, businessName: 1 } },
      ).toArray()
      : [],
  ]);
  const serviceMap = new Map(services.map((service) => [service._id.toHexString(), service]));
  const vendorMap = new Map<string, CustomerUserDocument>();
  for (const vendor of vendors) {
    vendorMap.set(vendor._id.toHexString(), vendor);
    if (typeof vendor.id === "string") vendorMap.set(vendor.id, vendor);
  }

  response.json({
    bookings: bookings.map((booking) => {
      const service = serviceMap.get(String(booking.serviceId));
      const vendor = vendorMap.get(String(booking.vendorId));
      const businessName = typeof vendor?.businessName === "string" && vendor.businessName.trim()
        ? vendor.businessName.trim()
        : vendor?.name ?? "";
      return {
        id: booking._id.toHexString(),
        service: {
          id: service?._id.toHexString() ?? String(booking.serviceId),
          name: service?.serviceName ?? "Service unavailable",
          image: service?.images[0] ?? null,
        },
        vendor: {
          id: vendor?._id.toHexString() ?? String(booking.vendorId),
          name: vendor?.name ?? "Vendor unavailable",
          businessName: businessName || null,
          email: vendor?.email ?? "",
          image: typeof vendor?.image === "string" ? vendor.image : null,
        },
        eventDate: booking.eventDate,
        eventLocation: booking.eventLocation,
        message: booking.message,
        status: booking.status,
        createdAt: booking.createdAt,
      };
    }),
  });
});

customerRouter.patch("/bookings/:id/cancel", async (request, response) => {
  if (typeof request.params.id !== "string" || !/^[a-f\d]{24}$/i.test(request.params.id)) {
    response.status(400).json({ message: "Invalid booking ID." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const bookings = database.collection<BookingDocument>("bookings");
  const id = new ObjectId(request.params.id);
  const booking = await bookings.findOne({ _id: id });
  if (!booking) {
    response.status(404).json({ message: "Booking request not found." });
    return;
  }
  if (booking.customerId !== request.user!.id) {
    response.status(403).json({ message: "You do not own this booking request." });
    return;
  }
  if (booking.status !== "pending") {
    response.status(409).json({ message: "Only pending booking requests can be cancelled." });
    return;
  }

  const result = await bookings.updateOne(
    { _id: id, customerId: request.user!.id, status: "pending" },
    { $set: { status: "cancelled" } },
  );
  if (result.matchedCount !== 1) {
    const current = await bookings.findOne({ _id: id });
    if (!current) {
      response.status(404).json({ message: "Booking request not found." });
      return;
    }
    if (current.customerId !== request.user!.id) {
      response.status(403).json({ message: "You do not own this booking request." });
      return;
    }
    response.status(409).json({ message: "Only pending booking requests can be cancelled." });
    return;
  }

  response.json({
    message: "Booking request cancelled.",
    booking: { ...booking, status: "cancelled", id: booking._id.toHexString() },
  });
});

export default customerRouter;
