import type { ServiceDocument } from "../types/business-data.js";

export const serviceCategories = [
  "Photography & Videography",
  "Wedding Venues",
  "Decoration & Florist",
  "Catering Services",
  "Makeup & Styling",
  "Wedding Fashion",
] as const;

export type ServiceInput = Pick<
  ServiceDocument,
  "serviceName" | "category" | "description" | "price" | "location" | "images"
>;

const serviceFields = ["serviceName", "category", "description", "price", "location", "images"] as const;

export function validateServiceInput(
  input: unknown,
  partial = false,
): { fields: Partial<ServiceInput>; fieldErrors: Record<string, string> } {
  const fields: Partial<ServiceInput> = {};
  const fieldErrors: Record<string, string> = {};
  const body = input && typeof input === "object" && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { fields, fieldErrors: { form: "Request body must be an object." } };
  }

  for (const key of serviceFields) {
    if (partial && !Object.hasOwn(body, key)) continue;

    const value = body[key];
    if (key === "serviceName" || key === "description" || key === "location") {
      const limits = { serviceName: 100, description: 3000, location: 120 };
      const maxLength = limits[key];
      if (typeof value !== "string" || !value.trim()) {
        fieldErrors[key] = "This field is required.";
      } else if (value.trim().length > maxLength) {
        fieldErrors[key] = `Must be ${maxLength} characters or fewer.`;
      } else {
        fields[key] = value.trim();
      }
    } else if (key === "category") {
      if (typeof value !== "string" || !serviceCategories.includes(value as (typeof serviceCategories)[number])) {
        fieldErrors.category = "Choose one of the available service categories.";
      } else {
        fields.category = value as (typeof serviceCategories)[number];
      }
    } else if (key === "price") {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        fieldErrors.price = "Enter a price greater than zero.";
      } else {
        fields.price = value;
      }
    } else if (key === "images") {
      if (!Array.isArray(value) || value.length < 1 || value.length > 5) {
        fieldErrors.images = "Add between 1 and 5 image URLs.";
        continue;
      }

      const urls = value.map((image) => {
        if (typeof image !== "string" || image.length > 2048) return null;
        try {
          const url = new URL(image);
          return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
        } catch {
          return null;
        }
      });
      if (urls.some((url) => url === null)) {
        fieldErrors.images = "Each image must be a valid HTTP or HTTPS URL.";
      } else {
        fields.images = urls as string[];
      }
    }
  }

  return { fields, fieldErrors };
}
