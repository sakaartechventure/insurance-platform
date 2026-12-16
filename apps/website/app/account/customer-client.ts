import {
  motorCategory,
  healthEntry,
  type HealthEntry,
  motorEntry,
  type MotorCategory,
  type MotorEntry,
} from "@insurance/contracts";

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const journeyId = (value: unknown): value is string =>
  typeof value === "string" && uuidPattern.test(value);
export const startHref = (product: string, plan: string) =>
  "/account/start?" + new URLSearchParams({ product, plan });
export const signInHref = (next: string) =>
  "/account/sign-in?" + new URLSearchParams({ next });
export const motorStartHref = (category: MotorCategory, entry: MotorEntry) =>
  "/account/motor?" + new URLSearchParams({ category, entry });
export const healthStartHref = (entry: HealthEntry) =>
  "/account/health?" + new URLSearchParams({ entry });
export const motorHandoffKey = "coverlane-motor-registration";

export function safeReturn(next: string | undefined) {
  if (next === "/account/settings") return next;
  if (next?.startsWith("/account/motor?")) {
    const query = new URLSearchParams(next.slice("/account/motor?".length));
    const category = motorCategory.safeParse(query.get("category"));
    const entry = motorEntry.safeParse(query.get("entry"));
    if (category.success && entry.success)
      return motorStartHref(category.data, entry.data);
  }
  if (next?.startsWith("/account/health?")) {
    const entry = healthEntry.safeParse(
      new URLSearchParams(next.split("?")[1]).get("entry"),
    );
    if (entry.success) return healthStartHref(entry.data);
  }
  const draft = next?.match(/^\/account\/journeys\/([^/]+)$/)?.[1];
  if (journeyId(draft)) return "/account/journeys/" + draft.toLowerCase();
  if (next?.startsWith("/account/start?")) {
    const query = new URLSearchParams(next.slice("/account/start?".length));
    const product = query.get("product");
    const plan = query.get("plan");
    if (journeyId(product) && journeyId(plan)) return startHref(product, plan);
  }
  return "/account";
}

export class CustomerError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: { field: string; message: string }[] = [],
  ) {
    super(message);
  }
}

export async function customerRequest<T>(
  path: string,
  method = "GET",
  body?: object,
): Promise<T> {
  const response = await fetch("/api/customer/" + path, {
    method,
    cache: "no-store",
    headers: {
      "x-customer-browser": "1",
      ...(body && { "content-type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw new CustomerError(
      response.status,
      typeof result.message === "string"
        ? result.message
        : "Check the information and try again.",
      result.issues,
    );
  return result as T;
}
