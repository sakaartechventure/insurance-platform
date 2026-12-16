import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [source, output] = process.argv.slice(2);
if (!source || !output)
  throw new Error("Supply the simulator root and absolute staging directory.");
mkdirSync(output, { recursive: true });
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const id = (type, value) => "sim_" + type + "_" + hash(value).slice(0, 16);
const reviewed = {
  "THIRD_PARTY_DATA.md":
    "323297ec3dad21360c0427ebd3ce3e18d7a491283031380d4c364558e42f22bf",
  "openapi.json":
    "8380a80ef8beb1889aad37ab88ad74244b87d00f92d35632049e393e049c2d54",
  "integration/endpoints.json":
    "cd386ff6d0316ecc028bf13aaee03ceb3f4913939075d3844cb6c509cc9cecba",
  "config/rates.json":
    "b3293653f0d38ab16a6a212f31bf2dff5170621c7c761b796717c1329fbd2c06",
  "data/catalog/vehicles.json":
    "a41fe203b10b79d942cec9f48119d3effadf22828779667b9224814be8218c3a",
  "data/catalog/rto-codes.json":
    "fe93c8cc20969f4d6d3083bc7e0770d905675cc7baed257818d25c5ac0b8c28c",
  "data/catalog/products.json":
    "790fdc147e91b068f348b9436e7b25c2bfa755cfed5333398b3edad465eb7b15",
  "data/catalog/insurers.json":
    "094ccd2a836ab28266e178e6ecf505f7c05e205a95b94cf6876a6a0994dcc335",
  "data/reference/reference-manifest.json":
    "1722161474e1211881327f2d508f6d564b196486879370bb6c2d6925e3e52969",
  "data/synthetic/manifest.json":
    "c4021c40188ee1beb663031dbc85885990d3e3e3b0840c6db68a40c46c662b5f",
  "vendor/geonames/IN.zip":
    "ed4e3a19f02d3c88d2c3bc54983aebb38448719d440d196eced7de97250baaad",
};
const inputs = {};
const rejected = [];
function reportRejections() {
  writeFileSync(
    resolve(output, "rejected-rows.json"),
    JSON.stringify(rejected, null, 2) + "\n",
  );
}
function read(path, expected = reviewed[path]) {
  try {
    const bytes = readFileSync(resolve(source, path));
    if (!expected || hash(bytes) !== expected)
      throw new Error("Unreviewed checksum");
    inputs[path] = expected;
    return bytes;
  } catch (error) {
    rejected.push({
      table: "source files",
      key: path,
      reason:
        error.code === "ENOENT"
          ? "Missing reviewed file"
          : "Source cannot be verified",
    });
    reportRejections();
    throw new Error("Cannot verify source " + path, { cause: error });
  }
}
const json = (path, expected) => JSON.parse(read(path, expected));
for (const path of Object.keys(reviewed)) read(path);
const synthetic = json("data/synthetic/manifest.json");
const reference = json("data/reference/reference-manifest.json");
const referenceJson = (name) =>
  json("data/reference/" + name, reference.outputs[name].sha256);
const syntheticJson = (name) =>
  json("data/synthetic/" + name, synthetic.outputs[name].sha256);
for (const name of Object.keys(synthetic.outputs).filter((name) =>
  name.startsWith("rate-sheets/"),
))
  read("data/synthetic/" + name, synthetic.outputs[name].sha256);
const policy = JSON.parse(
  readFileSync(new URL("./simulator-003-e-policy.json", import.meta.url)),
);
const check = (table, key, condition, reason) => {
  if (!condition) rejected.push({ table, key, reason });
};
function keyed(table, rows, key) {
  const result = new Map();
  for (const row of rows) {
    const value = key(row);
    check(
      table,
      value,
      value && !result.has(value),
      "Missing or duplicate stable source ID",
    );
    result.set(value, row);
  }
  return result;
}
const clean = (value) => typeof value === "string" && value.trim().length > 0;
const tier = (value) => [1, 2, 3].includes(value);
const states = referenceJson("states-in.json").states;
const stateNames = keyed("states", states, (row) => row.name);
keyed("states", states, (row) => row.code);
const districts = referenceJson("districts-in.json").districts;
keyed("districts", districts, (row) => row.state + "/" + row.district);
for (const row of districts)
  check(
    "districts",
    row.district,
    stateNames.has(row.state),
    "Unknown parent state",
  );
const csv = read(
  "data/reference/pincodes-in.csv",
  reference.outputs["pincodes-in.csv"].sha256,
)
  .toString("utf8")
  .trim()
  .split(/\r?\n/);
check(
  "pincodes",
  "header",
  csv.shift() ===
    "pincode,state,state_code,district,district_code,place,latitude,longitude",
  "Unexpected schema",
);
const pins = csv.map((line) => {
  const columns = Array.from(
    line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,"]*))/g),
    (match) => match[1]?.replaceAll('""', '"') ?? match[2],
  );
  const [pin, state, stateCode, district, districtCode, place] = columns;
  check(
    "pincodes",
    pin,
    columns.length === 8 &&
      /^\d{6}$/.test(pin) &&
      stateNames.get(state)?.code === stateCode &&
      clean(place),
    "Invalid PIN, state or place",
  );
  return { pin, state, stateCode, district, districtCode, place };
});
const pinByCode = keyed("pincodes", pins, (row) => row.pin);
const cities = referenceJson("cities-in.json").cities;
keyed("cities", cities, (row) => row.state + "/" + row.city);
for (const row of cities)
  check(
    "cities",
    row.city,
    pinByCode.get(row.pincode)?.state === row.state &&
      tier(row.tier) &&
      row.verifiedAgainstGeonames === true,
    "Unverified city PIN or tier",
  );
const rtOs = json("data/catalog/rto-codes.json").codes;
const rtoByCode = keyed("rto", rtOs, (row) => row.code);
for (const row of rtOs)
  check(
    "rto",
    row.code,
    /^[A-Z]{2}-\d{1,2}$/.test(row.code) &&
      clean(row.state) &&
      clean(row.jurisdiction) &&
      tier(row.tier),
    "Invalid RTO jurisdiction or tier",
  );
const makes = json("data/catalog/vehicles.json").makes;
const makeById = keyed("manufacturers", makes, (row) => row.id);
const models = makes.flatMap((make) =>
  make.models.map((model) => ({ make: make.id, ...model })),
);
const modelById = keyed("models", models, (row) => row.make + "/" + row.id);
const variantSource = syntheticJson("variants.json").variants;
const variants = variantSource.map((row) => {
  const model = modelById.get(row.makeId + "/" + row.modelId);
  check(
    "variants",
    row.id,
    makeById.get(row.makeId)?.category === row.category &&
      model?.fuelTypes.includes(row.fuelType) &&
      row.priceIsSynthetic === true &&
      ["car", "two-wheeler"].includes(row.category) &&
      Number.isSafeInteger(row.exShowroomPrice) &&
      row.exShowroomPrice > 0 &&
      row.manufacturingYearFrom <= row.manufacturingYearTo,
    "Invalid vehicle crosswalk or synthetic specification",
  );
  return {
    id: row.id,
    category: row.category === "two-wheeler" ? "bike" : row.category,
    make: id("make", row.makeId),
    makeLabel: row.makeName,
    model: id("model", row.makeId + "/" + row.modelId),
    modelLabel: row.modelName,
    variant: id("variant", row.id),
    variantLabel: row.variantName,
    fuel: id("fuel", row.fuelType),
    fuelLabel: row.fuelType,
    manufactureFrom: row.manufacturingYearFrom,
    manufactureTo: row.manufacturingYearTo,
  };
});
const byVariant = keyed("variants", variants, (row) => row.id);
keyed("variant crosswalk", variants, (row) => row.variant);
const rtos = rtOs.map((row) => ({
  code: row.code,
  key: id("rto", row.code),
  label: row.code + " · " + row.jurisdiction,
  place: id("rto_state", row.state),
  placeLabel: row.state,
  tier: row.tier,
}));
const rcRows = syntheticJson("rc-fixtures.json").records;
const firstCar = rcRows.findIndex((row) => row.category === "car");
const registrations = rcRows.map((row, index) => {
  const variant = byVariant.get(row.variantId);
  const year = Number(row.registrationDate.slice(0, 4));
  check(
    "registrations",
    row.registrationNumber,
    row.isSynthetic === true &&
      /^[A-Z]{2}\d{1,2}[A-Z]{1,2}\d{4}$/.test(row.registrationNumber) &&
      !!variant &&
      rtoByCode.has(row.rtoCode) &&
      Number.isInteger(year) &&
      year >= 1990,
    "Invalid synthetic RC relation",
  );
  return {
    alias:
      index === firstCar
        ? "ZZ01AB1234"
        : "ZZ01SM" + String(index + 1).padStart(4, "0"),
    registration: row.registrationNumber,
    variant: row.variantId,
    rto: row.rtoCode,
    year,
  };
});
keyed("registrations", registrations, (row) => row.registration);
keyed("registration aliases", registrations, (row) => row.alias);
const insurers = json("data/catalog/insurers.json").insurers.map(
  ({ id, name, lines }) => ({ id, name, lines }),
);
const insurerById = keyed("insurers", insurers, (row) => row.id);
const products = json("data/catalog/products.json").products.map(
  ({
    code,
    line,
    name,
    version,
    insurerIds,
    covers,
    benefits,
    addOns,
    deductibles,
    ncbSlabs,
    sumInsuredSlabs,
    ageRange,
    maxMembers,
    relationships,
  }) => ({
    code,
    line,
    name,
    version,
    insurerIds,
    covers,
    benefits,
    addOns,
    deductibles,
    ncbSlabs,
    sumInsuredSlabs,
    ageRange,
    maxMembers,
    relationships,
  }),
);
const productByCode = keyed("products", products, (row) => row.code);
for (const row of products)
  check(
    "products",
    row.code,
    clean(row.version) &&
      row.insurerIds.every((insurer) =>
        insurerById.get(insurer)?.lines.includes(row.line),
      ) &&
      new Set(row.insurerIds).size === row.insurerIds.length,
    "Invalid insurer assignments",
  );
for (const line of ["motor", "health"]) {
  for (const [plan, code] of Object.entries(policy[line].products)) {
    const product = productByCode.get(code);
    check(
      "plan mappings",
      plan,
      product?.line === line && product.insurerIds.length >= 2,
      "Missing eligible quote product or insurer coverage",
    );
  }
}
const healthLocations = cities.map((row) => ({
  state: id("health_state", row.state),
  stateLabel: row.state,
  city: id("health_city", row.state + "/" + row.city),
  cityLabel: row.city,
  pin: id("health_pin", row.pincode),
  pinLabel: row.pincode,
  tier: row.tier,
}));
const counts = {
  manufacturers: makes.length,
  models: models.length,
  variants: variants.length,
  categories: new Set(variants.map((row) => row.category)).size,
  fuels: new Set(variants.map((row) => row.fuel)).size,
  rtos: rtos.length,
  states: states.length,
  districts: districts.length,
  cities: cities.length,
  pins: pins.length,
  insurers: insurers.length,
  products: products.length,
  planMappings:
    Object.keys(policy.motor.products).length +
    Object.keys(policy.health.products).length,
  registrations: registrations.length,
};
for (const [key, expected] of Object.entries({
  pins: reference.uniquePincodes,
  states: reference.states,
  districts: reference.districts,
  cities: reference.cities,
  variants: synthetic.counts.variants,
  registrations: synthetic.counts.rcFixtures,
}))
  check(
    "counts",
    key,
    counts[key] === expected,
    "Count differs from the reviewed source manifest",
  );
reportRejections();
if (rejected.length)
  throw new Error(`${rejected.length} rows rejected. See rejected-rows.json.`);
const manifest = {
  source: "Insurance test simulator OC-004",
  inputs,
  counts,
  dataVersion: synthetic.dataVersion,
  pricingVersion: synthetic.pricingVersion,
  licenses: {
    postal:
      "© GeoNames contributors, https://www.geonames.org/, CC BY 4.0. Canonical PINs selected by the simulator; coordinates omitted here.",
    rto: "Wikipedia contributors, https://en.wikipedia.org/wiki/List_of_Regional_Transport_Office_districts_in_India, CC BY-SA 4.0. Subset with synthetic rating tiers.",
    vehicle:
      "Factual descriptive make/model names. Trademarks belong to their respective owners. Variants and prices are synthetic.",
    synthetic:
      "Local OC-004 fictional data for the authorized Coverlane test integration. See THIRD_PARTY_DATA.md.",
  },
};
const artifact = JSON.stringify({
  manifest,
  policy,
  catalog: { states, districts, cities, pins, makes, models },
  runtime: {
    variants,
    rtos,
    registrations,
    insurers,
    products,
    healthLocations,
  },
});
const digest = hash(artifact);
try {
  writeFileSync(resolve(output, digest + ".json"), artifact, { flag: "wx" });
} catch (error) {
  if (
    error.code !== "EEXIST" ||
    hash(readFileSync(resolve(output, digest + ".json"))) !== digest
  )
    throw error;
}
writeFileSync(
  resolve(output, "staged-manifest.json"),
  JSON.stringify({ digest, ...manifest }, null, 2) + "\n",
);
console.log(
  JSON.stringify({ digest, counts, rejected: rejected.length }, null, 2),
);
