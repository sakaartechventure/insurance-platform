import { timingSafeEqual } from "node:crypto";
import { BlockList, isIP, SocketAddress } from "node:net";
import type { Environment } from "@insurance/config";
import type { FastifyRequest } from "fastify";

const proofFormat = /^[a-f0-9]{64}$/;
const family = (address: string) => (isIP(address) === 6 ? "ipv6" : "ipv4");

export function clientAddressReader(env: Environment) {
  const peers = new BlockList();
  for (const address of env.API_TRUSTED_PROXIES)
    peers.addAddress(address, family(address));
  const secret = env.API_PROXY_SHARED_SECRET;
  const expected = secret ? Buffer.from(secret, "hex") : null;

  return (request: FastifyRequest) => {
    // Fastify's proxy trust is off. Its IP comes directly from the socket.
    const peer = request.ip;
    const supplied = request.headers["x-insurance-proxy-proof"];
    const forwarded = request.headers["x-forwarded-for"];
    if (
      !expected ||
      !isIP(peer) ||
      !peers.check(peer, family(peer)) ||
      typeof supplied !== "string" ||
      !proofFormat.test(supplied) ||
      !timingSafeEqual(expected, Buffer.from(supplied, "hex")) ||
      typeof forwarded !== "string" ||
      !isIP(forwarded)
    )
      return peer;

    return new SocketAddress({ address: forwarded, family: family(forwarded) })
      .address;
  };
}
