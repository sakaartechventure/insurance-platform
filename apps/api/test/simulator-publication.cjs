const { createHash, randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { simulatorDatasetSubject } = require("@insurance/contracts");
const { simulatorBundle } = require("@insurance/validation");
const { createApi } = require("../dist/application");
const { ConfigurationService } = require("../dist/configuration-service");
const { Database } = require("../dist/infrastructure");
const {
  fixedKey,
  loadLocal,
  publicationActors,
  retirePublicationActors,
  settingsFor,
} = require("./marketplace-fixture.cjs");

async function publishSimulatorDataset(
  db,
  config,
  org,
  directory,
  digest,
  fixtureActors = [],
) {
  if (!/^[a-f0-9]{64}$/.test(digest ?? ""))
    throw new Error(
      "Supply the reviewer-approved SHA-256 digest from the staged manifest.",
    );
  const artifact = readFileSync(resolve(directory, digest + ".json"));
  if (createHash("sha256").update(artifact).digest("hex") !== digest)
    throw new Error("Staged bundle failed its checksum.");
  const { policy, manifest } = simulatorBundle.parse(JSON.parse(artifact));
  const current = await config.simulatorDatasetPublication(
    db,
    org.id,
    simulatorDatasetSubject,
    new Date(),
  );
  if (current?.digest === digest) return current.id;
  const actors = [];
  try {
    const { publish } = await publicationActors(
      db,
      config,
      org,
      randomUUID().slice(0, 8),
      actors,
    );
    const result = await publish(
      "ORGANIZATION",
      "master-data",
      simulatorDatasetSubject,
      {
        label: "Insurance simulator reference data",
        description:
          "OC-004 reviewed local reference and quote mappings. See the staged manifest for source checksums and attribution.",
        items: [
          {
            id: "bundle",
            code: "BUNDLE",
            label: policy.version,
            description:
              "Simulator dataset " +
              manifest.dataVersion +
              ", pricing " +
              manifest.pricingVersion,
            parentId: null,
            order: 0,
            retired: false,
            effectiveFrom: null,
            expiresAt: null,
            references: [{ provider: "sha256", reference: digest }],
          },
        ],
      },
      current?.id,
    );
    return result.id;
  } finally {
    fixtureActors.push(...actors);
    await retirePublicationActors(db, actors);
  }
}

async function main() {
  const [directory, digest] = process.argv.slice(2);
  loadLocal();
  const { app } = await createApi();
  try {
    const db = app.get(Database);
    const org = await db.organization.findUniqueOrThrow({
      where: { code: settingsFor(fixedKey).MARKETPLACE_ORGANIZATION_CODE },
    });
    const id = await publishSimulatorDataset(
      db,
      app.get(ConfigurationService),
      org,
      directory,
      digest,
    );
    console.log(JSON.stringify({ id, digest }));
  } finally {
    await app.close();
  }
}

module.exports = { publishSimulatorDataset };
if (require.main === module)
  main().catch((error) => {
    console.error(error.response ?? error.message);
    process.exitCode = 1;
  });
