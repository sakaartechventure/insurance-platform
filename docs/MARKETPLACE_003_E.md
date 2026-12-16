# 003-E local simulator quotations

## Try the preview

Open [Coverlane Motor](http://127.0.0.1:3104/insurance/motor), [Coverlane Health](http://127.0.0.1:3104/insurance/health) or [saved journeys](http://127.0.0.1:3104/account). Use the existing synthetic customer login from `%LOCALAPPDATA%\InsurancePlatform\coverlane-customer-preview.env`. Sign in, create a new draft, review the answers, confirm synthetic use and request simulated prices.

| Example                 | Inputs                                                                                                                                                       | Observed results including tax                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Car, registered         | `ZZ01AB1234`, look up the sample MG Hector Plus, confirm details, no previous policy or transfer, comprehensive, standard deductible and Roadside Assistance | Three offers at ₹78,954.98 each                                 |
| Bike or manual fallback | Use `ZZ01SM0001` with Bike or enter a catalogue vehicle and RTO manually. `ZZ01XX9999` exercises the missing-sample fallback.                                | Third-party manual bike returned two offers in API verification |
| Health individual       | Self age 34, Delhi → New Delhi → 110098, ₹5 lakh, one year, no previous policy, standard medical example, no tobacco                                         | Three offers at ₹8,590.40 each                                  |
| Health family           | Self age 34 and child age 8, same location and cover as individual, standard medical examples                                                                | Two offers at ₹13,810.72 each                                   |

The simulator applies a shared synthetic rate table per product, so offers from different fictional insurers can have the same price. The RC response has no manufacture date. Coverlane suggests a manufacture year from the fixture and asks the customer to check it. Missing aliases and lookup failures leave the vehicle inputs editable. The API accepts only Coverlane’s fictional `ZZ` format and sends a simulator registration only if a staged alias matches.

## Local startup and ports

Use the workspace Node and pnpm and the existing PostgreSQL, Redis and RustFS services. The 003-A through 003-D local MOCK configuration and demo accounts are prerequisites. Use the existing environment files. The startup script preserves listeners already using the requested ports.

```powershell
Set-Location D:/insurance-platform
. ./scripts/use-local-runtime.ps1
pnpm db:migrate
node scripts/stage-simulator-003-e.mjs D:/insurance-research D:/insurance-platform/.docker-data/simulator-003-e
# Review staged-manifest.json and rejected-rows.json inside the staging directory.
# Copy the reviewed SHA-256 from the manifest to this process variable.
$reviewedDigest = '<reviewed SHA-256>'
pnpm exec turbo run build --filter '@insurance/api...' --concurrency=2
node apps/api/test/simulator-publication.cjs D:/insurance-platform/.docker-data/simulator-003-e $reviewedDigest
$env:COVERLANE_PREVIEW_BUILD = '003-e'
pnpm --filter @insurance/website build
./scripts/start-simulator-preview.ps1
```

Generate the Prisma client before building when the installed client is older than the schema. On this Windows host, existing services held the engine DLL open. Generation succeeded with an isolated output using the updated schema and the generated client files were copied into the workspace client using its existing engine DLL. No dependency install was required.

For the simulator integration suite, migrate `insurance_test`, set `RUN_DB_TESTS=1`, `SIMULATOR_HTTP_TEST=1`, `SIMULATOR_TEST_DATA` to the absolute staging directory, and `SIMULATOR_TEST_ADMIN_KEY` to the credential configured on the loopback simulator. Set `DATABASE_URL` to the test database, then run `pnpm --filter @insurance/api test`. For browser checks use the existing dedicated synthetic browser fixture with `MARKETPLACE_TEST_ORIGIN=http://127.0.0.1:3104`, `SIMULATOR_BROWSER_TEST=1` and `PLAYWRIGHT_BROWSER_CHANNEL=chrome`, and run `pnpm test:e2e tests/e2e/simulator-quotations.spec.ts`. The integration failures are transient and scoped to the local test endpoint. Run the failure checks while no one else is requesting simulator prices.

| Surface                   | Local URL                                                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 003-E website and account | [Coverlane](http://127.0.0.1:3104/)                                                                                                                                                        |
| 003-E API                 | [Readiness](http://127.0.0.1:4104/health/ready) · [Swagger](http://127.0.0.1:4104/docs)                                                                                                    |
| Standalone simulator      | [Health](http://127.0.0.1:4010/health) · [Capabilities](http://127.0.0.1:4010/v1/capabilities)                                                                                             |
| Existing preview          | [003-D website](http://127.0.0.1:3103/) · [003-D API](http://127.0.0.1:4103/health/ready)                                                                                                  |
| Standard workspace        | [Website](http://127.0.0.1:3000/) · [Partner](http://127.0.0.1:3001/) · [CRM](http://127.0.0.1:3002/) · [Admin](http://127.0.0.1:3003/) · [Shared API](http://127.0.0.1:4000/health/ready) |

## Staged data and publication

The staging script reads OC-004 files in place, checks the reviewed source SHAs and both upstream manifests, validates IDs, references, supported quote products and fixture shape, and emits an immutable content-addressed JSON file plus a review manifest and a rejected-row report. Publication checks that exact SHA-256 again and records it as a provider reference on the tenant-owned H3 master-data configuration `simulator_003_e`. The local publication helper uses separate synthetic maker and checker actors through the existing H3 approval and MFA checks. The same approval can be performed in H3 using a master directory with item ID `bundle` and provider reference `sha256`. Repeat staging reproduced the same bytes and repeat publication reused the same version. A tampered source was rejected with a file-level report.

The accepted bundle has SHA-256 `c469768a2ddd292472fdfea47548b29538417a1193ddea18024c8ba040c84da7` and H3 version `4d06082c-0647-4a88-9323-2c4fc4505ecd` on the development tenant. It stores the full verified reference subset in the local data directory. The customer Health form uses the 44 curated city/PIN pairs, and the Motor form uses the imported category, make, model, variant, fuel and RTO hierarchy. Dropdowns are dependent and larger selections have a text filter.

| Imported reference                                                        |                   Rows |
| ------------------------------------------------------------------------- | ---------------------: |
| Vehicle categories, manufacturers, models, variants and fuel types        | 2 / 21 / 123 / 369 / 5 |
| RTO jurisdictions                                                         |                     59 |
| States, districts, curated cities and unique PINs                         | 35 / 640 / 44 / 19,238 |
| Fictional insurers, catalogue products and active Coverlane plan mappings |              6 / 9 / 5 |
| Synthetic RC fixtures and rejected rows                                   |                 60 / 0 |

Postal data is attributed to GeoNames contributors under CC BY 4.0. The simulator canonicalized duplicate postal records and curated the cities. Coverlane omits coordinates. RTO code/jurisdiction pairs are attributed to Wikipedia contributors under CC BY-SA 4.0. They are a curated subset with synthetic tiers. Manufacturer and model names are descriptive factual references. Variant details, rates, insurer identities, product terms and RC records are synthetic. The import manifest records exact file checksums, source data version `1.0.0`, rate version `2026.12-v1` and provenance. [Simulator licence and provenance](../../insurance-research/THIRD_PARTY_DATA.md) · [GeoNames source](https://www.geonames.org/) · [RTO source](https://en.wikipedia.org/wiki/List_of_Regional_Transport_Office_districts_in_India) · [Import replay](../test-results/marketplace-003-e/import-replay.log)

## Runtime boundaries

- Existing H3 form, master, catalogue, product revision and notice pins remain authoritative. The additive migration pins the approved simulator bundle on new guided drafts. Existing drafts remain available with their original configuration. An inactive simulator publication blocks new requests against that publication. Published quote snapshots remain available to their owner.
- The customer session and scoped draft query authorize every lookup, request and result. Quote execution requires a completed review, current notice, expected draft revision and explicit synthetic consent. A PostgreSQL compound foreign key binds quote records to the same tenant and customer as their draft. Provider I/O runs outside the authenticated database transactions. A short lease lets a same-key retry recover an interrupted request. The app stores the request and configuration pins, pricing input hash and per-insurer results. The simulator keeps stable offer IDs with per-route idempotency keys. A newer draft revision supersedes old prices. Expired prices can be regenerated with a new request ID.
- Only nonproduction MOCK with local PostgreSQL and an approved dataset can select the OC-004 adapter. Requests use four fixed loopback routes and reject redirects and unmarked or malformed responses. The server checks provider readiness and rate versions, limits time and JSON size, and retries transient timeouts and unavailability once. Rate limits and other errors surface as classified outcomes. The authenticated `GET /v1/customer/simulator/health` reports availability. Logs omit bodies, medical answers, registration numbers and credentials. OC-004 business routes have no auth header. Simulator admin credentials are used only for local failure verification.
- OC-004 returns a single quote per product/insurer request. Coverlane fans out the approved offer list and preserves partial success. It cross-checks insurer, product, rates, cover amount and Health member correlation. Exact integer paise are authoritative. The provider’s separately rounded whole-rupee fields can differ from the paise totals. Quote and idempotency state are persisted by the simulator. [Compatibility guide](../../insurance-research/SIMULATOR_INTEGRATION_GUIDE.md) · [OpenAPI](../../insurance-research/openapi.json) · [Endpoint inventory](../../insurance-research/integration/endpoints.json)
- Health sends a representative age, relationship and selected fictional rating flags. Identifiers, private condition sample keys, prior policy details, exact ages and PIN codes remain in Coverlane. The simulator receives a location tier. The draft has no free-text medical input. Motor forwards governed synthetic variant, territory and pricing inputs. Conditional prior cover and NCB remain customer declarations. Breaks in cover, claims, transfer or uncertainty suppress claimed NCB in the test rating.

## Limits and demo data strategy

Car, bike, individual Health and family Health have active quote mappings. Commercial, senior-only Health, renewal and portability pricing, top-up products and unlisted sum-insured slabs remain unavailable. Health tenure, prior insurance and optional benefits remain draft preferences. Motor higher or lower IDV interests are advisory because OC-004 uses standard IDV. The public selection hierarchy uses curated major-city PINs. The remaining imported districts and PINs are retained in the governed bundle for testing and future use.

The seeded testing footprint stops at reference data, catalogues, crosswalks and generated RC aliases. Customer accounts and households use the existing synthetic account and private draft fixtures. Subsequent phases can build a deterministic scenario manifest on top of the same stable IDs. Assign separate fixture namespaces and lifecycle contracts for proposals, policies, payments, claims, renewals, POSP partners and commissions, with valid chronological transitions, reconciled minor-unit amounts and auditable lineage. Promote each domain after its own implementation and approval. Private quotations create no CRM leads.

Recommended 003-F scope is the responsive comparison view, product and exclusion highlights, expiry and partial-retry presentation, and clarity about the price inputs that applied. Proposal conversion, CRM sharing with explicit consent, payments and issuance require their own authorized scope.

## Verification

| Check                                  | Actual outcome                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real simulator API                     | Three integration tests passed. They exercised Motor RC and manual selection, individual and repeated-child family Health, multiple insurer results, provider timeout and rate-limit partial success, expiry, requotation and owner/tenant isolation. The transport deadline test used a deliberately stalled first attempt and the real simulator on the retry. |
| PostgreSQL and existing API regression | The all-suites run passed 74 of 76 tests. Two existing cases reached the default five-second deadline. The focused H3 and H4 rerun passed 10 of 10 with a 15-second deadline. Default test discovery excludes the opt-in simulator suite.                                                                                                                        |
| Browser                                | Seven final tests passed for discovery and simulated Motor and Health quotations. Five separate Foundation and signed-in automation checks passed. Desktop and mobile captures were inspected at 1440 and 390 px. The final run followed a fix that serializes RC lookup and autosave in the editor.                                                             |
| Build and infrastructure               | API and website production builds, workspace lint and formatting, all 13 type-check tasks, Prisma validation and database drift checks passed. All listed application endpoints responded. PostgreSQL, Redis and RustFS reported healthy. The automation worker is running with an active PostgreSQL connection.                                                 |
| Demo and state                         | Existing customer sign-in and private account passed. Existing Admin and CRM password browsing and the sensitive-action denial passed. Real simulator replay returned the same quote and the on-disk snapshot contains the quote and replay key.                                                                                                                 |

Free space at the final service check was 11.25 GiB on C: and 67.35 GiB on D:. [API run](../test-results/marketplace-003-e/api-acceptance.json) · [H3/H4 rerun](../test-results/marketplace-003-e/api-regression-rerun.json) · [Browser acceptance](../test-results/marketplace-003-e/browser-acceptance.json) · [Workspace acceptance](../test-results/marketplace-003-e/browser-workspace.json) · [Service and disk checks](../test-results/marketplace-003-e/services-final.log)

## Captures

| Screen                        | Desktop                                                                               | Mobile                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Motor lookup and confirmation | [1440 px](../test-results/marketplace-003-e/motor-lookup-desktop.png)                 | [390 px](../test-results/marketplace-003-e/motor-lookup-mobile.png)                 |
| Motor quotations              | [1440 px](../test-results/marketplace-003-e/motor-quotations-desktop.png)             | [390 px](../test-results/marketplace-003-e/motor-quotations-mobile.png)             |
| Health individual quotations  | [1440 px](../test-results/marketplace-003-e/health-individual-quotations-desktop.png) | [390 px](../test-results/marketplace-003-e/health-individual-quotations-mobile.png) |
| Health family quotations      | [1440 px](../test-results/marketplace-003-e/health-family-quotations-desktop.png)     | [390 px](../test-results/marketplace-003-e/health-family-quotations-mobile.png)     |
