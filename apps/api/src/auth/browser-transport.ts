import { ForbiddenException } from "@nestjs/common";
import type { Environment } from "@insurance/config";
import type { FastifyReply, FastifyRequest } from "fastify";

export const browserHeader = "x-admin-browser";
const crmHeader = "x-crm-browser";
export const crmBrowser = (request: FastifyRequest) =>
  request.headers[crmHeader] === "1";
const browserOrigin = (request: FastifyRequest, env: Environment) =>
  crmBrowser(request) ? env.CRM_BROWSER_ORIGIN : env.ADMIN_BROWSER_ORIGIN;
export const cookieName = (env: Environment, request?: FastifyRequest) => {
  const crm = request && crmBrowser(request);
  const app = crm ? "crm" : "admin";
  return (crm ? env.CRM_BROWSER_ORIGIN : env.ADMIN_BROWSER_ORIGIN).startsWith(
    "https:",
  )
    ? "__Host-insurance-" + app
    : "insurance-" + app + "-local";
};

export function browserCall(request: FastifyRequest) {
  return request.headers[browserHeader] === "1" || crmBrowser(request);
}

export function browserToken(request: FastifyRequest, env: Environment) {
  const prefix = cookieName(env, request) + "=";
  const matches = request.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));
  return matches?.length === 1 ? matches[0]?.slice(prefix.length) : undefined;
}

export function validateBrowserRequest(
  request: FastifyRequest,
  env: Environment,
) {
  const origin = request.headers.origin;
  const expected = browserOrigin(request, env);
  const read = request.method === "GET" || request.method === "HEAD";
  const crm = crmBrowser(request);
  if (
    request.headers.authorization ||
    (!read && origin !== expected) ||
    (origin !== undefined && origin !== expected) ||
    (crm &&
      (request.headers[browserHeader] !== undefined ||
        env.NODE_ENV === "production" ||
        env.PROVIDER_ENVIRONMENT !== "MOCK" ||
        !/^\/v1\/(?:session(?:\/(?:logout|mfa\/(?:challenge|verify)))?|crm(?:\/[a-z0-9_-]+)*)(?:\?|$)/i.test(
          request.url,
        )))
  )
    throw new ForbiddenException("Browser request origin was rejected");
}

export function setSessionCookie(
  reply: FastifyReply,
  env: Environment,
  token = "",
  expiresAt?: string,
  request?: FastifyRequest,
) {
  const name = cookieName(env, request);
  const maxAge = expiresAt
    ? Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000))
    : 0;
  reply.header(
    "Set-Cookie",
    [
      `${name}=${token}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Strict",
      `Max-Age=${maxAge}`,
      ...(name.startsWith("__Host-") ? ["Secure"] : []),
    ].join("; "),
  );
}
