import { createHash, randomBytes } from "node:crypto";
import { argon2id, hash, verify } from "argon2";

export const createSessionToken = () => randomBytes(32).toString("base64url");
export const sessionDigest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const hashPassword = (password: string) =>
  hash(password, {
    type: argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

export const verifyPassword = (digest: string, password: string) =>
  verify(digest, password);
