# Testing strategy

Jest covers credentials, provider environment separation and HTTP status and access boundaries. Fastify injection tests run without binding a port. Database-backed tests can be enabled explicitly against a disposable migrated development database. They exercise login, expiry, revocation, scoped organization access and audit persistence. Playwright covers the four production-built frontend shells and customer account navigation.

Before merging, run frozen dependency install, Prisma generation and schema validation, lint, formatting, type checks, builds, Jest and Playwright. Apply migrations to a new PostgreSQL database and validate health with dependencies both present and absent. Later phases add concurrent assignment and financial tests, sandbox contract tests with authorized credentials, recovery and retry scenarios, and accessibility checks for real forms and data displays.

Fixtures are synthetic. Keep integration credentials in the environment and exclude secrets, real identity material and production data from test runs and artifacts.
