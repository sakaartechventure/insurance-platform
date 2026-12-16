import type { NextRequest } from "next/server";

const noStore = { "Cache-Control": "private, no-store" };
const fail = (status: number, message: string) =>
  Response.json({ message }, { status, headers: noStore });
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const routes = {
  GET: new RegExp(
    `^(account|simulator/health|drafts/${uuid}(?:/quotes(?:/${uuid})?)?)$`,
    "i",
  ),
  PATCH: new RegExp(`^(preferences|drafts/${uuid})$`, "i"),
  POST: new RegExp(
    `^(login|logout|selection|drafts|(?:motor|health)/(?:selection|drafts)|drafts/${uuid}/(?:cancel|quotes|registration))$`,
    "i",
  ),
};

async function forward(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const expected = process.env.CUSTOMER_BROWSER_ORIGIN;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const write = request.method !== "GET";
  if (!expected)
    return fail(404, "The synthetic customer preview is unavailable.");
  if (
    request.headers.get("host") !== new URL(expected).host ||
    request.headers.get("x-customer-browser") !== "1" ||
    request.headers.has("authorization") ||
    (site && site !== "same-origin") ||
    (write && origin !== expected) ||
    (origin !== null && origin !== expected)
  )
    return fail(403, "Browser request origin was rejected.");

  const path = (await context.params).path.join("/");
  if (!routes[request.method as keyof typeof routes]?.test(path))
    return fail(404, "Customer route not found.");

  const headers = new Headers({ "x-customer-browser": "1" });
  if (origin) headers.set("origin", origin);
  const prefix = expected.startsWith("https:")
    ? "__Host-insurance-customer="
    : "insurance-customer-local=";
  const cookie = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix))
    .join("; ");
  if (cookie) headers.set("cookie", cookie);

  try {
    let body: Uint8Array<ArrayBuffer> | undefined;
    if (write) {
      if (
        request.headers.get("content-type")?.split(";")[0] !==
        "application/json"
      )
        return fail(415, "JSON is required.");
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 32 * 1024) {
          await reader.cancel();
          return fail(413, "Request is too large.");
        }
        chunks.push(value);
      }
      body = new Uint8Array(Buffer.concat(chunks, size));
      headers.set("content-type", "application/json");
    }
    const target = new URL(
      "/v1/customer/" + path,
      process.env.MARKETPLACE_API_URL ?? "http://127.0.0.1:4000",
    );
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const outbound = new Headers(noStore);
    for (const key of ["content-type", "retry-after", "set-cookie"]) {
      const value = response.headers.get(key);
      if (value) outbound.set(key, value);
    }
    return new Response(response.body, {
      status: response.status,
      headers: outbound,
    });
  } catch {
    return fail(502, "Customer service is temporarily unavailable.");
  }
}

export { forward as GET, forward as PATCH, forward as POST };
