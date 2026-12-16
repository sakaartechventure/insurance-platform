import { readFileSync } from "node:fs";
import { basename } from "node:path";

const reportPath = process.argv[2];
if (!reportPath) throw new Error("A Jest JSON report is required");
const report = JSON.parse(readFileSync(reportPath, "utf8"));
const actual = new Set(
  report.testResults
    .filter((suite) => suite.status === "passed")
    .map((suite) => basename(suite.name)),
);
const missing = [
  "configuration.test.cjs",
  "crm.test.cjs",
  "dynamic-forms.test.cjs",
  "database.test.cjs",
  "foundation.test.cjs",
  "privacy-documents.test.cjs",
  "security.test.cjs",
].filter((name) => !actual.has(name));
if (
  !report.success ||
  report.numPendingTests ||
  report.numTodoTests ||
  missing.length
) {
  throw new Error(
    `Required API checks failed: skipped=${report.numPendingTests}, todo=${report.numTodoTests}, missing=${missing.join(",")}`,
  );
}
console.log(
  `Verified required API tests with zero skipped tests (${report.numPassedTests} passed)`,
);
