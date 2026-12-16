import { isIP } from "node:net";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

type RouteContext = { params: Promise<{ path: string[] }> };
const browserHeader = "x-admin-browser";
const bodyLimit = 32 * 1024;
const noStore = { "Cache-Control": "no-store" };
const proofFormat = /^[a-f0-9]{64}$/;

const problem = (status: number, message: string) =>
  Response.json({ message }, { status, headers: noStore });

async function readBody(request: NextRequest) {
  const parts: Uint8Array[] = [];
  const reader = request.body?.getReader();
  let size = 0;
  while (reader) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > bodyLimit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return size ? Buffer.concat(parts, size) : undefined;
}

async function forward(request: NextRequest, { params }: RouteContext) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const allowedOrigin =
    process.env.ADMIN_BROWSER_ORIGIN ?? "http://127.0.0.1:3003";
  const write = request.method !== "GET";
  if (
    request.headers.get(browserHeader) !== "1" ||
    (site && site !== "same-origin") ||
    (write && origin !== allowedOrigin) ||
    (origin && origin !== allowedOrigin)
  )
    return problem(403, "Browser request origin was rejected");

  const { path } = await params;
  if (
    !path.every((segment) => /^[a-z0-9_-]+$/i.test(segment)) ||
    !(
      path[0] === "v1" &&
      (path[1] === "session" ||
        path[1] === "organizations" ||
        (path.length === 3 &&
          path[1] === "employee-invitations" &&
          path[2] === "activate"))
    )
  )
    return problem(404, "API route not found");

  const headers = new Headers({ [browserHeader]: "1" });
  if (origin) headers.set("origin", origin);
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  if (process.env.ADMIN_TRUST_EDGE_IP === "1") {
    const expected = process.env.ADMIN_EDGE_SHARED_SECRET;
    const upstreamProof = process.env.API_PROXY_SHARED_SECRET;
    if (
      !expected ||
      !proofFormat.test(expected) ||
      !upstreamProof ||
      !proofFormat.test(upstreamProof) ||
      expected === upstreamProof
    )
      return problem(503, "Trusted client address is unavailable");
    const edgeIp = request.headers.get("x-admin-edge-ip");
    const proof = request.headers.get("x-admin-edge-proof");
    if (
      !edgeIp ||
      !isIP(edgeIp) ||
      !proof ||
      !proofFormat.test(proof) ||
      !timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(proof, "hex"))
    )
      return problem(403, "Trusted client address was rejected");
    headers.set("x-forwarded-for", edgeIp);
    headers.set("x-insurance-proxy-proof", upstreamProof);
  }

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
      "/" + path.join("/") + request.nextUrl.search,
      process.env.ADMIN_API_URL ?? "http://127.0.0.1:4000",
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
    return problem(502, "Administration API is unavailable");
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT };
