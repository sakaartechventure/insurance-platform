module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/test/**/*.test.cjs"],
  testPathIgnorePatterns: [
    "/node_modules/",
    ...(process.env.SIMULATOR_HTTP_TEST === "1"
      ? []
      : ["<rootDir>/test/simulator-quotations.test.cjs"]),
  ],
};
