# System architecture

Four independently built Next.js apps use one NestJS/Fastify REST API. The customer account lives within the website at `/account` and is a separate experience. Shared packages provide UI primitives, contracts, validation, configuration, and the Prisma client. The API owns identity, authorization, business rules, integrations, and persistence. PostgreSQL is authoritative. Redis supports future distributed rate limits and BullMQ workers. Private files will use S3-compatible storage.

Phase 01 establishes module seams for identity, authorization, organization, audit, health and provider configuration. Subsequent domains include product catalog, leads, motor journeys, payments, policies, servicing, commissions, documents and reporting. Keep shared rules in backend domain modules and commit state and any future outbox entries atomically.

Phase 02 E5 uses the PostgreSQL transaction boundary for the CRM outbox and internal effects. A separate Nest application context polls persisted event and SLA times. The existing organization lock serializes processing with CRM writes, governance and employee changes. [Worker and recovery details](CRM_BUSINESS_AUTOMATION_E5.md)

Deploy the applications independently. Runtime credentials are backend-only. Separate environments by infrastructure, secrets, queues, buckets and database. Workers can scale independently once jobs are introduced. GitHub Actions validates the workspace. Nginx edge responsibilities are planned under infrastructure.

## 002-E3 employee workspace

The existing Employee CRM app uses the same NestJS API and PostgreSQL database as the other applications. A small same-origin proxy forwards only CRM and selected session routes. A separate cookie name and a persisted session audience prevent an administration cookie from authenticating through the CRM transport or vice versa. Existing login, MFA, expiry and revocation logic remain authoritative. E3 is restricted to local synthetic organizations.

The CRM module reuses organization grants, membership, H3 publication, E1 and E2 form validation, category and master configuration, and H4 privacy policy. It stores CRM-specific relationships, decisions and activity against one shared party identity. The new pipeline configuration family keeps stage labels and transitions governed by the existing publication workflow. Stable party and enquiry IDs are the extension points for future insurance transactions. [E3 details and local demo](EMPLOYEE_CRM_E3.md)

## Phase 03 private draft boundary

Coverlane’s guided Motor and Health drafts use the same customer session and optimistic revision. Health adds owner-scoped E2 household answers and H4-protected choices. Each product yields a validated request and explicit provider availability. The preview stops at request preparation. [Health architecture](MARKETPLACE_003_D.md) · [Motor architecture](MARKETPLACE_003_C.md)

## Planned quotation and operations boundaries

003-A adds a read-only website projection over the existing catalog and H3 configuration. Its server-side deployment scope, MOCK gate and tenant-aware product and form resolution allow anonymous synthetic browsing without granting an internal session or operational sales access. [Marketplace architecture and 003-B boundary](MARKETPLACE_003_A.md)

Keep rate-sheet parsing, mapping, validation, approval, effective dates, version selection and rollback behind a pricing boundary. Authorized insurer APIs, approved Excel/CSV rates, validated rules and assisted quotations retain distinct provenance and confidence levels. Configure quotation, proposal, payment, issuance and servicing independently per insurer/product. Issuance requires authorized insurer confirmation. Stage bulk imports before approval and persist duplicate-detection and row-level errors. Payment reconciliation, refunds and pending issuance use idempotent transitions and durable external references. [Business scenarios and traceability](BUSINESS_SCENARIOS_TRACEABILITY.md)
