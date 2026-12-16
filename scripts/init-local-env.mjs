import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const template = new URL("../.env.example", import.meta.url);
const target = new URL("../.env", import.meta.url);
const postgres = randomBytes(24).toString("hex");
const redis = randomBytes(24).toString("hex");
const storageAccess = randomBytes(12).toString("hex");
const storageSecret = randomBytes(24).toString("hex");
const mfaKey = randomBytes(32).toString("hex");
const env = (await readFile(template, "utf8"))
  .replace("MFA_ENCRYPTION_KEY=", `MFA_ENCRYPTION_KEY=${mfaKey}`)
  .replace("POSTGRES_PASSWORD=", `POSTGRES_PASSWORD=${postgres}`)
  .replace("REPLACE_WITH_LOCAL_POSTGRES_PASSWORD", postgres)
  .replace("REDIS_PASSWORD=", `REDIS_PASSWORD=${redis}`)
  .replace("REPLACE_WITH_LOCAL_REDIS_PASSWORD", redis)
  .replace("S3_ACCESS_KEY=", `S3_ACCESS_KEY=${storageAccess}`)
  .replace("S3_SECRET_KEY=", `S3_SECRET_KEY=${storageSecret}`);

try {
  await writeFile(target, env, { flag: "wx", mode: 0o600 });
  console.log("Created .env with local development secrets.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Using the existing .env.");
}
