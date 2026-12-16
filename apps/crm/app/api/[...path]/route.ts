import type { NextRequest } from "next/server";

type RouteContext = { params: Promise<{ path: string[] }> };
const browserHeader = "x-crm-browser";
const noStore = { "Cache-Control": "no-store" };
const bodyLimit = 32 * 1024;
const problem = (status: number, message: string) =>
  Response.json({ message }, { status, headers: noStore });

async function readBody(request: NextRequest) {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (reader) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > bodyLimit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return total ? Buffer.concat(chunks, total) : undefined;
}

async function forward(request: NextRequest, { params }: RouteContext) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const expected = process.env.CRM_BROWSER_ORIGIN ?? "http://127.0.0.1:3002";
  const write = request.method !== "GET";
  if (
    request.headers.get(browserHeader) !== "1" ||
    (site && site !== "same-origin") ||
    (write && origin !== expected) ||
    (origin && origin !== expected)
  )
    return problem(403, "Browser request origin was rejected");
  const { path } = await params;
  const route = path.join("/");
  if (
    !path.every((part) => /^[a-z0-9_-]+$/i.test(part)) ||
    !(
      /^v1\/crm(?:\/[a-z0-9_-]+)+$/i.test(route) ||
      /^v1\/session(?:\/(?:logout|mfa\/(?:challenge|verify)))?$/.test(route)
    )
  )
    return problem(404, "API route not found");
  const headers = new Headers({ [browserHeader]: "1" });
  if (origin) headers.set("origin", origin);
  const cookieName =
    new URL(expected).protocol === "https:"
      ? "__Host-insurance-crm"
      : "insurance-crm-local";
  const cookies = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + "="));
  if (cookies?.length === 1) headers.set("cookie", cookies[0]!);

  try {
    const body = write ? await readBody(request) : undefined;
    if (body === null) return problem(413, "Request is too large");
    if (body) {
      if (
        request.headers.get("content-type")?.split(";")[0] !==
        "application/json"
      )
        return problem(415, "JSON is required");
      headers.set("content-type", "application/json");
    }
    const target = new URL(
      "/" + route + request.nextUrl.search,
      process.env.CRM_API_URL ?? "http://127.0.0.1:4000",
    );
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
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
    return problem(502, "Employee CRM API is unavailable");
  }
}

export { forward as GET, forward as POST, forward as PATCH };
