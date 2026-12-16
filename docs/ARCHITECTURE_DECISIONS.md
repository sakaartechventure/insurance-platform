# Architecture decisions

Local Compose uses the upstream RustFS image for the S3 API and console. This satisfies the approved S3-compatible storage requirement using a versioned upstream container. [RustFS Docker documentation](https://docs.rustfs.com/en/installation/container/docker)

| Decision                                                          | Status and rationale                                                                                                                        |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Modular monolith behind one REST API                              | Approved stack. Keeps policies, transactional consistency and security controls centralized.                                                |
| Four Next.js apps with five entry experiences                     | Implemented. The customer account shares the website deployment, and each staff-facing app builds independently.                            |
| CommonJS backend output with strict TypeScript                    | Implemented. NestJS, Prisma and Jest share standard Node module loading.                                                                    |
| Opaque sessions and scoped permission grants                      | Browser cookies and API bearer credentials share immediate revocation, live grant evaluation and session-bound MFA assurance.               |
| Exact unit scope in Phase 01                                      | Implemented. Descendant inheritance and organization management rules require client confirmation.                                          |
| Dependency readiness via PostgreSQL, Redis and HTTP storage probe | Implemented. Job workers and signed object access are future features.                                                                      |
| Deployment-level separation of integration modes                  | Required architecture with mode gates implemented. Environment-specific infrastructure and authorized adapters are deployment dependencies. |
| Versioned typed business configuration                            | Implemented in 002-H3 for organization presentation within the existing REST API and PostgreSQL.                                            |
| Separate Nginx edge and independently scalable workers            | Planned. Final TLS, hostnames, traffic limits and worker sizing require deployment decisions.                                               |

## 002-H1 · Tenant boundary and master stewardship

The existing organization ID is the provisional tenant boundary for this slice. Each operating organization in the synthetic deployment occupies one isolated tenant context. A legal tenant describes the isolation and governance perimeter. An operating organization describes business operations, with branches and departments as subordinate units. Keeping them one-to-one for now preserves existing identifiers and records while legal entity, licensing and multi-organization requirements await client approval. Future multi-organization tenancy requires a separate mapping and migration review.

Platform-owned insurer identities, categories, products, publication states, plans and variants share a catalog. An explicit platform steward grant is separate from memberships and organization role grants. The organization route still checks persisted organization access and provides audit attribution for a shared change. Partnerships and product availability stay owned by the selected organization. Local selections intersect upstream controls and cannot confer authority for a commercial operation. Shared catalog publication remains separate from operational activation.

Membership describes association and a role grant supplies action authority at organization or unit scope. Neither confers ownership of a future customer-party record. Customer-party relationships, representative authority, record owners, current work assignments and commercial attribution must each be persisted and evaluated independently. Future resource policies distinguish field read, write, mask and export authority. Requests for unsupported scopes fail closed.

Use qualified foreign keys where existing associations permit them and enforce stale-edit preconditions under the write transaction. PostgreSQL row-level security remains a defense-in-depth candidate after trusted connection-pool context, worker/background scope propagation, and role/bypass behavior are demonstrated with isolation tests.

## 002-H2 · Browser sessions and privileged assurance

The requested admin session transport uses a narrow same-origin Next.js route to the existing modular REST API. The API issues an HttpOnly cookie for the browser and keeps separate bearer sessions for API callers. This removes bearer credentials from frontend code while preserving the existing session, permission and audit boundaries. Origin validation and a required custom request header protect browser writes at both hops.

PostgreSQL holds session and authenticator state so token rotation, factor verification, replay prevention and revocation can be committed together. Redis coordinates short authentication rate limits. Recovery requires a single-use code and a separately authorized, freshly verified approver in the same organization. Accounts outside that approval boundary require a controlled procedure.

Network throttles use the API socket address by default. Forwarding a verified client address requires separate configured proofs at the public edge and the private API. The API accepts forwarded input only from a known immediate peer. This permits isolated browser fixture addresses while preventing untrusted forwarding headers from changing the rate-limit key.

Local MOCK stewardship requires both a current platform grant and fresh MFA, alongside the existing organization access check. The grant's expiry and independent revocation take effect on the next authorization decision. An authorized local database operator can revoke a synthetic grant by recording its revocation timestamp and should revoke its sessions and record the operation in the same controlled change. Production stewardship provisioning remains disabled pending a separate approval of named grant issuers, expiry, offboarding and emergency recovery.

## 002-H3 · Configuration ownership and publication

The 002-H3 request authorizes typed configuration within the existing architecture. A stable directory row identifies owner, registered family, and subject. Each save produces an immutable snapshot and a correction supersedes the prior workflow state. SHA-256 binds the version and configuration IDs, maker, sequence, schema, canonical payload, change reason, requested window and lineage. Review records the exact digest. Approval and publication use the same independent checker so the service can recheck that person's current scope and MFA at publication. A different checker can review a corrected draft if the original reviewer loses authority.

The organization row lock serializes writes with organization grant administration. Platform mutations also acquire a transaction advisory lock across organization contexts. Publication checks for overlap under the lock, then records the approved activation start, replacement cutoff and audit events in one transaction. PostgreSQL constrains ownership and approval consistency and guards immutable snapshot data. Resolution independently refuses equivalent-scope conflicts. Configuration writes must use the API transaction boundary.

Resolution evaluates half-open UTC intervals on demand. A blank start binds the instruction to activate upon publication. An explicit start must still be in the future at publication. Expiry, retirement, replacement and emergency disable bound the interval. Audit captures effective instants at the publication decision, and status is derived from that interval. This avoids a separate scheduler for presentation. Retirement applies to a running publication, and emergency disable also cancels a scheduled publication. Stopping a successor does not extend its predecessor's interval.

An organization may provide a display label and select an approved accent. Platform defaults control accent and whether the company code is shown. Company presentation influences the signed-in selector only. Domain services retain authority for insurer eligibility, sales, security and access. Platform configuration inherits the existing local MOCK-only stewardship gate. [Configuration blueprint](CONFIGURATION_AND_AUTOMATION_BLUEPRINT.md)

## 002-E1 · Synthetic form definitions and response versions

Use an organization-scoped H3 bundle for both field definitions and form placement. Keeping option labels, field policy and form structure together gives draft resumption and historical rendering one pinned version and one review digest. Use the existing organization transaction lock for response updates and configuration publication. The additive response table references the organization, owner and H3 version. Respondent values are separate from configuration and from H3 audit data. H4 field decisions authorize projections and export. The first runtime serves only approved local MOCK fixture organizations. The forms feature remains part of the existing modular monolith and admin shell. [Configuration contract](CONFIGURATION_AND_AUTOMATION_BLUEPRINT.md#002-e1-synthetic-forms-contract)
