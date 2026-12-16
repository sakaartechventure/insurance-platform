# Insurance Distribution Platform

Phase 01 is the foundation of an API-first Indian insurance distribution platform. Four Next.js applications share one NestJS/Fastify API, PostgreSQL database, TypeScript contracts and UI package. The website hosts both the marketplace and a separate customer account entry. See the [development progress](docs/DEVELOPMENT_PROGRESS.md) for verified results.

## Local startup

Prerequisites are Node.js 24 LTS (CI target) or Node.js 26 LTS, pnpm 11.25.0, Git and Docker with the Compose plugin. The selected local Node.js release is recorded in `.node-version`. Run from the repository root.

On Windows, start Docker Desktop with its WSL 2 backend. For a per-user installation, reopen the shell after setup or add Docker Desktop's `resources/bin` directory to the current session's PATH so Docker can find its credential helper.

```sh
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
node scripts/init-local-env.mjs
docker compose up -d --wait
pnpm db:generate
pnpm db:validate
pnpm db:migrate
pnpm build
pnpm --filter @insurance/api dev:document-storage
pnpm dev
```

The environment script generates distinct local secrets in the gitignored `.env` and preserves an existing file. `.env.example` describes all keys. If editing by hand, use URL-encoded credentials in the database and Redis connection URLs. Keep ports bound to loopback locally. Use separate infrastructure and credentials for each integration environment.

| Service                             | Local URL or address                                           |
| ----------------------------------- | -------------------------------------------------------------- |
| Marketplace                         | http://127.0.0.1:3000                                          |
| Customer account development status | http://127.0.0.1:3000/account                                  |
| Partner portal                      | http://127.0.0.1:3001                                          |
| Employee CRM                        | http://127.0.0.1:3002                                          |
| Administration                      | http://127.0.0.1:3003                                          |
| API liveness                        | http://127.0.0.1:4000/health                                   |
| API readiness                       | http://127.0.0.1:4000/health/ready                             |
| Development Swagger and OpenAPI     | http://127.0.0.1:4000/docs and http://127.0.0.1:4000/docs-json |
| PostgreSQL                          | 127.0.0.1:5432                                                 |
| Redis                               | 127.0.0.1:6379                                                 |
| S3 API and console                  | http://127.0.0.1:9000 and http://127.0.0.1:9001                |

Readiness requires the session and identity schema, a Redis PING and a successful object storage health probe. Use `docker compose stop` to stop local infrastructure after development.

## Exercise the API

After migration and build, set `DEV_USER_EMAIL` to a synthetic email and `DEV_USER_PASSWORD` to a generated 16–128 character password in the current process environment, then run `pnpm dev:user`. The command prints the local organization UUID. Clear the credential variables afterward. The default fixture is nonprivileged and limited to a local MOCK database named `insurance_dev` or `insurance_test`.

Send `POST /v1/session` with JSON containing `email` and `password`. The response includes `accessToken` and `expiresAt`. Pass the token as `Authorization: Bearer <accessToken>` to `GET /v1/session` or `GET /v1/organizations/<organization UUID>`. Call `POST /v1/session/logout` with the same header to revoke the session. Keep tokens out of shell history, logs and browser storage.

## Verify

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm build
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

Set `RUN_DB_TESTS=1` in the process environment to include the database integration suite using a migrated local disposable `insurance_dev` or `insurance_test` database. Stop `pnpm dev` before Playwright so the runner can start the production-built pages on their default ports.

If Chrome is already installed, set `PLAYWRIGHT_BROWSER_CHANNEL=chrome` to use it in place of installing Playwright's Chromium.

For the required signed-in suite, use a disposable local MOCK database with migrations applied and a privately configured `MFA_ENCRYPTION_KEY`. With the admin and API ports free, run `node scripts/test-signed-in.mjs --signed-in-only`. It provisions fresh synthetic users and starts the built admin and API. CI runs the script without the filter to include smoke coverage. The default `pnpm test:e2e` can skip signed-in workflows when their fixtures are missing. [Session and recovery configuration](docs/SECURITY_AND_COMPLIANCE.md)

## Project documents

Begin with [product requirements](docs/PRODUCT_REQUIREMENTS.md), the [development roadmap](docs/DEVELOPMENT_ROADMAP.md), [system architecture](docs/SYSTEM_ARCHITECTURE.md) and [repository instructions](AGENTS.md). Provider options are documented in [API provider research](docs/API_PROVIDER_RESEARCH.md).
