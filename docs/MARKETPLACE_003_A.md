# 003-A customer marketplace

The guided Motor entry and synthetic registration format are documented in [003-C Motor](MARKETPLACE_003_C.md). The original product and plan discovery routes remain available.

003-A established responsive insurance discovery and an informational account entry. 003-B adds the separate local synthetic customer journey. [Customer preview](MARKETPLACE_003_B.md) The local preview uses two fictional insurers and four sample products across car, bike, commercial motor and health. The homepage also links to term, life, travel and home categories. Categories without eligible products explain the empty catalog state. Product discovery does not offer premiums or accept customer information.

## Routing and local startup

| Website route                                  | Purpose                                                                           |
| ---------------------------------------------- | --------------------------------------------------------------------------------- |
| `/`                                            | Category navigation, featured Motor and Health products, discovery guide and FAQs |
| `/insurance`                                   | Shareable search, category and insurer filters                                    |
| `/insurance/motor`                             | Vehicle categories and cover explanations                                         |
| `/insurance/health`                            | Health products and published coverage summaries                                  |
| `/insurance/products/:productId`               | Published product summary, active plans and any product-level checklist           |
| `/insurance/products/:productId/plans/:planId` | Plan benefits and any plan-specific information and document requirements         |
| `/account`, `/help`, `/disclosures`            | Future account entry, assistance information and published privacy notice         |

Use the project-local runtime via `. .\scripts\use-local-runtime.ps1`. Build using `pnpm exec turbo run build --filter=@insurance/api --filter=@insurance/website --concurrency=1`. From `apps/api`, run `node --env-file=../../.env test/marketplace-fixture.cjs` against the local MOCK database. The fixture returns the API-only organization code and fictional insurer identifiers to set as process environment variables. The fixed seed leaves the dedicated preview catalog available for browser use. Re-running a completed seed preserves its existing records. The fixture runs approvals through `ConfigurationService` using separate maker and reviewer identities and removes their temporary sessions and platform steward grants.

Run the API with `pnpm --filter @insurance/api start` and the website with `pnpm --filter @insurance/website start` from the repository root. To run alongside existing services, set `API_PORT=4100` for the new API process and `MARKETPLACE_API_URL=http://127.0.0.1:4100` for the website. From `apps/website`, `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3101` starts the separate website. The 003-A acceptance preview uses `http://127.0.0.1:3101/insurance`.

Port 3101 was used because the original workspace already had an active website on 3000 and a shared API on 4000. The 003-A preview could use its own opt-in MOCK catalog on 4100 while Admin, CRM, Partner and the worker continued to use the existing setup. For routine local development use a single website on **3000**, Partner on **3001**, CRM on **3002**, Admin on **3003**, and a single API on **4000**. Set the marketplace's MOCK organization and insurer allowlist on that API when discovery is needed. Reserve **3101 and 4100** for a parallel acceptance preview. Ports identify processes and carry no authority to widen catalog exposure.

For focused browser verification, set `MARKETPLACE_TEST_ORIGIN` to the preview website, `MARKETPLACE_TEST_API_ORIGIN` to its API and `PLAYWRIGHT_BROWSER_CHANNEL=chrome`. Run `pnpm test:e2e --reporter=list`. The browser suite exercises the actual seeded API. Its failure and loading test uses a local proxy that returns a temporary error or delays the real response.

## Discovery policy

The existing website renders allowlisted fields from three new anonymous GET routes under `/v1/marketplace`. The API derives the active organization from deployment configuration and limits discovery to an explicitly allowlisted set of synthetic insurer identifiers. The request path, query and account state cannot change organization, channel or evaluation time. The local foundation gate restricts discovery to MOCK mode on a loopback development or test database. Existing catalog and configuration administration, CRM and session endpoints retain their existing authorization.

The projection requires an active insurer, an active organization and partnership, website availability at the product and partnership, a published product inside both inclusive date-only windows, and an active base plan. Inactive plan variants and variants of unavailable base plans are omitted. Effective requirement layers can further restrict the website channel. The service evaluates eligibility and configuration in a read-only repeatable snapshot. Product detail and direct plan links apply the same policy as the listing. The API returns catalog summaries, basic presentation and the published privacy notice. Internal contact details, ownership records, capability modes, and history contents remain behind their existing boundaries.

The form view resolves the current approved workspace version and finds one active B2C form whose pinned requirements exactly match the effective product or plan scope. The existing materializer validates the approved digests, versions, channel and document masters. The page shows public question labels and help, requirement indicators, and public checklist labels. Catalog revisions, privacy notice publication IDs, form versions and rule references remain in the backend response for traceability and are omitted from customer pages. Coverage and benefits use governed product and plan descriptions. Dedicated plan wording and separately approved product disclosures would need governed fields before operational publication.

Anonymous browsing and operational sales are separate permissions. The synthetic seed sets both sales flags to false. This read path conveys no pricing, origination, underwriting, checkout, or servicing eligibility.

## Content and presentation

The website has its own responsive color, spacing, typography and component styles. It uses platform and organization H3 presentation settings for the accent and brand label, with a Coverlane fallback. Icons are installed Lucide components. The homepage uses an original editorial illustration, and Motor and Health use the same journey layout as product and plan pages. The ordered category entry points and their icons live in the website content module. Governed categories with eligible products appear in the listing even when they lack a homepage tile. Updating homepage navigation and editorial content currently requires an application change. Insurers, coverage summaries, plans, requirements and the privacy notice use the catalog and H3 records.

### Hero illustration

The built-in ImageGen tool produced the original illustration. The website serves the optimized 1200 × 800 WebP from `apps/website/public/coverlane-motor-health.webp`.

```text
Use case: illustration-story. Asset type: editorial hero illustration for an original Indian insurance discovery marketplace. A wide 3:2 landscape composition, bold two-part editorial linocut-inspired illustration printed on warm pale cream (#f8f2e1), with a compact unbranded deep-teal hatchback winding around a planted road bend on the left, and an Indian adult parent and school-age child walking toward a small neighborhood healthcare building on the right. A single sweeping road ribbon and curated dark mint foliage connect the two scenes, a pale amber sun in the background. Both subjects get equal visual weight. Contemporary fine-grain screen print texture, sophisticated graphic shapes, clean silhouette, believable shapes, cream margin around the composition. Restrained palette deep forest teal, sage and ink with soft marigold accents. Full-bleed cream paper background. Picture fills a standalone hero right-side panel; no embedded layout, text, letters, numbers, words, logos, medical cross symbols, UI elements, commercial markings or badges. Avoid 3D, gradients, cartoon faces and stock-vector look. Keep principal subjects inside the central 80% to allow responsive cropping.
```

A future CMS should use typed content blocks, approved assets, draft and reviewer separation, versioned publication, effective dates and preview. Locale work needs approved translations per version and fallback rules. SEO publishing needs reviewed landing content, canonical URLs, locale alternates and a qualified sitemap. Campaigns need explicit eligibility, dates, approval evidence and publication controls. This synthetic preview ships with semantic metadata and indexing disabled.

## Original 003-B proposal

1. Add a dedicated customer session audience and an isolated cookie on the marketplace origin. Use the shared identity primitive where appropriate, with verified credentials and a customer relationship independent of employee membership. Apply secure cookie transport, CSRF protection on mutations, rate limits, revocation, expiry and redaction. A customer session must fail employee Admin and CRM checks even if the same person also has an employee identity.
2. Start with explicitly provisioned synthetic customer identities. Add an ownership-scoped draft model with strict server-side organization and customer checks on create, list, open, edit and discard. Use opaque identifiers, bounded response payloads, optimistic concurrency and audited transitions. Two customers in the same organization and customers in different organizations must be unable to access each other’s drafts. Avoid treating possession of a draft link as authorization.
3. Pin the originating product revision, plan reference, active form publication, requirement and master versions, and applicable notice version. Resume against that context. Re-evaluate availability and apply explicit, reviewed version migration where a pinned draft must move forward. Use the existing protected-field policy and define expiration, draft deletion, retention and access logging. Expose saved enquiries only if ownership, status and any employee handoff are separately approved. The initial private draft must remain distinct from submission, lead creation and staff assignment.
4. Accept 003-B only after testing cookie and audience isolation, expired and revoked sessions, same-tenant and cross-tenant denial, shared-device sign-out, version changes and retirement, and two-tab edits. Real data intake requires independently approved notices, purposes, retention and security controls.
