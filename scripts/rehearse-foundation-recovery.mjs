import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseEnv } from "node:util";

const require = createRequire(
  new URL("../apps/api/package.json", import.meta.url),
);
const {
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} = require("@aws-sdk/client-s3");
const settings = { ...parseEnv(readFileSync(".env", "utf8")), ...process.env };
const database = new URL(settings.DATABASE_URL);
const endpoint = new URL(
  settings.S3_ENDPOINT ?? new URL(settings.S3_HEALTH_URL).origin,
);
if (
  settings.NODE_ENV !== "development" ||
  settings.PROVIDER_ENVIRONMENT !== "MOCK" ||
  !["127.0.0.1", "localhost"].includes(database.hostname) ||
  !["127.0.0.1", "localhost"].includes(endpoint.hostname)
)
  throw new Error("The recovery rehearsal requires local MOCK services");

const suffix = randomBytes(4).toString("hex");
const source = "insurance_test";
const target = "insurance_h4_restore_" + suffix;
const sourceBucket = settings.S3_DOCUMENT_BUCKET ?? "insurance-foundation-dev";
const targetBucket = "insurance-h4-restore-" + suffix;
const dump = `/tmp/insurance-h4-${suffix}.dump`;
const directory = join("test-results", "h4-recovery", suffix);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function postgres(...args) {
  const result = spawnSync(
    "docker",
    ["compose", "exec", "-T", "postgres", ...args],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 60_000,
    },
  );
  if (result.status !== 0)
    throw new Error(`Rehearsal PostgreSQL command failed (${args[0]})`);
  return result.stdout.trim();
}
function query(name, sql) {
  return postgres(
    "psql",
    "-X",
    "-qAt",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    settings.POSTGRES_USER,
    "-d",
    name,
    "-c",
    sql,
  );
}
const manifestSql = `SELECT COALESCE(json_agg(row_to_json(v) ORDER BY v.id), '[]'::json)
  FROM (SELECT id, "organizationId", "documentId", number, size, checksum, status
        FROM "FoundationDocumentVersion") v;`;
const summarySql = `SELECT json_build_object(
  'users', (SELECT count(*) FROM "User"),
  'consentEvents', (SELECT count(*) FROM "FoundationConsent"),
  'documents', (SELECT count(*) FROM "FoundationDocument"),
  'holds', (SELECT count(*) FROM "FoundationDocument" WHERE held),
  'auditEvents', (SELECT count(*) FROM "AuditEvent"),
  'configurationVersions', (SELECT count(*) FROM "ConfigurationVersion"),
  'migrations', (SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL)
);`;
const disk = query(source, `SELECT pg_database_size(current_database());`);
if (
  Number(disk) > 64 * 1024 * 1024 ||
  query(
    source,
    `SELECT count(*) FROM "User" WHERE email NOT LIKE '%@example.invalid';`,
  ) !== "0"
)
  throw new Error("The source must be a small synthetic test database");
if (
  query(
    source,
    `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid();`,
  ) !== "0"
)
  throw new Error(
    "Stop test database clients before taking the rehearsal snapshot",
  );
const sourceManifest = query(source, manifestSql);
const manifest = JSON.parse(sourceManifest);
const sourceSummary = query(source, summarySql);
if (!manifest.some((entry) => entry.status === "QUARANTINED"))
  throw new Error(
    "Run the H4 document integration tests to create synthetic objects",
  );
mkdirSync(directory, { recursive: true, mode: 0o700 });

const client = new S3Client({
  endpoint: endpoint.origin,
  forcePathStyle: true,
  region: settings.S3_REGION ?? "us-east-1",
  credentials: {
    accessKeyId: settings.S3_ACCESS_KEY,
    secretAccessKey: settings.S3_SECRET_KEY,
  },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
  maxAttempts: 1,
});
const send = (command) =>
  client.send(command, { abortSignal: AbortSignal.timeout(5000) });

try {
  postgres(
    "sh",
    "-ec",
    'umask 077; pg_dump -Fc -U "$1" -d "$2" -f "$3"',
    "backup",
    settings.POSTGRES_USER,
    source,
    dump,
  );
  const stored = [];
  for (const entry of manifest) {
    const key = `foundation/${entry.organizationId}/${entry.id}`;
    let bytes;
    try {
      const object = await send(
        new GetObjectCommand({ Bucket: sourceBucket, Key: key }),
      );
      if (object.ContentLength !== entry.size || entry.size > 16 * 1024) {
        object.Body?.destroy();
        throw new Error(
          "Source object size differs from the database manifest",
        );
      }
      bytes = await object.Body.transformToByteArray();
    } catch (error) {
      if (
        entry.status === "UPLOAD_MISSING" &&
        error instanceof S3ServiceException &&
        error.name === "NoSuchKey"
      )
        continue;
      throw error;
    }
    if (bytes.length !== entry.size || digest(bytes) !== entry.checksum)
      throw new Error(
        "Source object integrity differs from the database manifest",
      );
    const path = join(directory, entry.id + ".bin");
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    stored.push({ key, path, checksum: entry.checksum });
  }
  if (
    query(source, manifestSql) !== sourceManifest ||
    query(source, summarySql) !== sourceSummary
  )
    throw new Error("Source changed during the backup window");

  postgres("createdb", "-U", settings.POSTGRES_USER, target);
  postgres(
    "pg_restore",
    "--exit-on-error",
    "--no-owner",
    "--no-privileges",
    "-U",
    settings.POSTGRES_USER,
    "-d",
    target,
    dump,
  );
  if (
    query(target, manifestSql) !== sourceManifest ||
    query(target, summarySql) !== sourceSummary
  )
    throw new Error("Restored PostgreSQL metadata differs from the backup");

  await send(new CreateBucketCommand({ Bucket: targetBucket }));
  for (const entry of stored) {
    await send(
      new PutObjectCommand({
        Bucket: targetBucket,
        Key: entry.key,
        Body: readFileSync(entry.path),
        IfNoneMatch: "*",
        ContentType: "application/octet-stream",
      }),
    );
    const restored = await send(
      new GetObjectCommand({ Bucket: targetBucket, Key: entry.key }),
    );
    if (digest(await restored.Body.transformToByteArray()) !== entry.checksum)
      throw new Error(
        "Restored private object checksum differs from the backup",
      );
  }
  const denied = await fetch(
    `${endpoint.origin}/${targetBucket}/${stored[0].key}`,
    {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    },
  );
  await denied.body?.cancel();
  if (denied.status !== 403)
    throw new Error("The restored private object allows anonymous access");
  const evidence = {
    source,
    target,
    targetBucket,
    databaseBytes: Number(disk),
    database: JSON.parse(sourceSummary),
    versionRecords: manifest.length,
    objectsVerified: stored.length,
    anonymousStatus: denied.status,
  };
  writeFileSync(
    join(directory, "result.json"),
    JSON.stringify(evidence, null, 2) + "\n",
    { flag: "wx" },
  );
  console.log(JSON.stringify(evidence));
} finally {
  client.destroy();
}
