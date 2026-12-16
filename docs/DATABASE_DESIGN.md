# Database design

PostgreSQL 17 is the local target. The Prisma schema and SQL migrations live in `packages/database/prisma`. UUIDs identify records. Configure the database default time zone as UTC so timestamp defaults and application-supplied dates use the same basis for access and audit records.

| Model                                       | Responsibility                                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| User, Session                               | Canonical email, optional password digest, account status, session token digest, expiry and revocation.                  |
| Organization, OrgUnit                       | Company and configurable units such as branches and teams. Parent links use organization-qualified foreign keys.         |
| Membership                                  | Effective-dated assignments to units with optional manager. Close records and insert replacements when transferring.     |
| Role, Permission, RolePermission, RoleGrant | Organization-specific roles, permission codes and explicit organization or unit scopes. Permission defaults require MFA. |
| AuditEvent                                  | Append application-issued security events with actor, action, optional organization and opaque target reference.         |

Phase 02 must validate unit cycle prevention, same-organization manager eligibility, assignment intervals, transfers, and concurrent grant editing. The current authorization read checks grant timestamps at query time. Future operational records must carry organization IDs, and authorization queries must qualify reads and writes by scope.

Employee profiles reference one existing identity record per employee and enforce a company-qualified employee code. Designations are configurable text and employment status is independent of the user account status. New and transferred assignments use the existing membership history and reporting graph. Employee invitations store a digest, expiry and consumption timestamp. There is one active invitation slot per employee. Reissuing invalidates the previous token.

Role governance adds activation and protection flags, an explicit descendant flag that requires a unit, and structured authorization audit details. Existing grants retain their company or exact-unit scopes. Role assignment dates remain authoritative. Writes affecting authorization and hierarchy serialize on the organization row.

Proposed later entities include versioned pricing and eligibility configuration, leads and ownership history, product-specific proposals, payments and settlement records, policies and revisions, document metadata, consent, provider attempts and an outbox. Store money in integer minor units with currency. Private files go to object storage referenced by opaque keys.

## Insurance company and partnership foundation

`InsuranceCompany` holds shared insurer identity with globally unique uppercase identifier and short code. `InsurerPartnership` links one insurer to one organization and uses restrictive foreign keys. Its date window includes both dates and uses UTC calendar dates. The database rejects a reversed window. Changes to organization contacts, channel availability and per-action capability defaults use validated structured fields. Stable IDs survive deactivation, and the audit log records earlier values. Future product configuration can override defaults per action for the same partnership.

## Insurance product catalog

Shared category codes are unique and the hierarchy permits two levels. Products belong to an insurer and a category or subcategory. Internal and optional external codes are unique per insurer. Plan codes are unique within a product and variants belong to a base plan of that product. Product dates are inclusive UTC calendar dates. Product and plan changes append an immutable numbered snapshot containing category, product and plan data. Stable product IDs and version pairs can be referenced by future policy records.

Availability is keyed by product and insurer partnership. The API derives the matching partnership from the product insurer and authorized organization. It intersects configured channels and applies the insurer partnership restrictions to product sales. Publication and sales intent preserve separate state. Pricing, eligibility schemas and operational verification remain future work.

## Employee CRM foundation

Migration `20261214010000_customer_enquiry_crm` adds the following records. Existing user and configuration rows remain compatible. The migration installs CRM permission definitions without granting them to existing roles.

| Record                            | Purpose                                                                                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CrmParty`, `CrmReference`        | Stable individual or corporate identity, lifecycle, typed and normalized contact references, synthetic attestations, addresses, owner, unit and pinned custom fields.                                                        |
| `CrmRelationship`, `CrmDuplicate` | Organization-qualified party pairs. Relationships carry validity and revocation. Duplicate decisions keep reviewer, reason and independent correction evidence.                                                              |
| `CrmWork`                         | Enquiries and leads use separate state fields on the shared work record. The unique organization/enquiry key allows at most one lead per enquiry. A lead retains the originating enquiry and pins a published stage version. |
| `CrmActivity`, `CrmTask`          | Append-only activity and ownership events, due dates, completion evidence and synthetic contact attempts.                                                                                                                    |
| `CrmConsent`                      | Customer-specific notice evidence, with optional enquiry or lead attribution and append-only withdrawal.                                                                                                                     |
| `Session.crmBrowser`              | Distinguishes CRM browser sessions from administration browser sessions using the existing session table and revocation lifecycle.                                                                                           |

Composite foreign keys keep units, customer references, relationship peers, conversions, tasks and timeline targets inside the owning organization. The API checks approved configuration ownership, current memberships and record grants inside transactions. Work kind and state, form pin pairs and relationship date constraints have database checks. Existing customer and enquiry UUIDs provide stable reference points for future policy, claim, payment, document and commission domains.
