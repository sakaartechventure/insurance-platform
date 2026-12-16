# Roles and permissions

Authorization grants an action when the authenticated user holds an active matching permission at the resource scope. Phase 01 organization reads require an organization-wide grant for the requested UUID. Unit-aware calls support explicit exact and descendant scopes. Resource context must come from persisted records. Role names have no control-flow meaning.

| Proposed initial role                                       | Initial scope for client review                                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Super Admin, Admin                                          | Company-wide approved actions, with privileged actions gated by MFA and independent review where applicable |
| Branch Manager                                              | Assigned branch operations and reporting                                                                    |
| Relationship Manager                                        | Explicit partner assignments and related sales visibility                                                   |
| Sales Manager, Sales Executive, Telecaller                  | Assigned sales teams or records and role-specific lead actions                                              |
| Operations Executive, Accounts Executive, Support Executive | Assigned processing or support actions with reduced data visibility                                         |
| POSP Partner, Customer                                      | Authorized partner portfolio or the customer's own account                                                  |

Production grants, cross-branch access, inherited scopes and temporary delegation await approval. The current bearer session has password assurance only. Permissions marked MFA-required fail closed.

## Organization management

| Permission                       | Scope                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `organization.read`              | Existing company identity endpoint with a company-wide grant                                                                  |
| `organization.profile.read`      | Company profile and contact details with a company-wide grant                                                                 |
| `organization.profile.write`     | Company profile and status with a company-wide grant                                                                          |
| `organization.units.read`        | All units with a company-wide grant, or the specific units named in grants                                                    |
| `organization.units.write`       | Create or reparent units with a company-wide grant. Edit a unit or change its status with a company-wide or exact-unit grant. |
| `organization.assignments.write` | Read assignment history, find eligible people, and assign, transfer or end memberships with a company-wide grant              |

Exact-unit grants stay exact. A separately selected descendant grant covers its specified unit and that unit's descendants. Membership and reporting relationships do not create grants. An assignable person needs an active membership or an effective role grant in that company. A reporting manager needs an active membership in the company. Both direct company assignments and unit assignments are supported.

The default local provisioning command grants organization identity read. For synthetic development use, `DEV_ORG_MANAGER=1` adds a company-wide management grant for an `@example.invalid` user on the local MOCK database. Production role assignments still require an approved permission matrix.

## Employee management

Company-wide `organization.employees.read` grants directory, history and assignment option access. `organization.employees.write` grants profile creation, editing and transfers. `organization.employees.accounts` grants invitation, suspension, reactivation and pre-activation email correction. Designations carry no authority and provisioning an employee grants no roles. Exact-unit and MFA-required grants cannot authorize these company-wide operations using the current password session.

Employee account actions reject self-service, accounts with current role grants and accounts with other organization records. This conservatively protects all current grant holders, including the last administrator, until a separate access review workflow exists. Suspension revokes current sessions. An activated identity requires a verified email-change workflow. Employment status changes preserve assignment history and sign-in status.

## Access administration

Access administration uses company-wide grants for `organization.roles.read`, `organization.roles.write`, `organization.roles.grants`, and `organization.roles.inspect`. Role editing requires effective company-wide authority for every previous and proposed permission. Assignment and revocation require authority for every permission at the requested scope. An exact-unit source cannot delegate descendant access. Unit scopes apply only to the implemented unit-aware operations. Reparenting an existing unit requires review if it would change coverage under any live or scheduled descendant grant.

Administrators cannot edit roles attached to their own account or assign or revoke their own grants. Protected roles and every role carrying access-administration powers are outside the normal editor and grant workflow, including the last administrator. Deactivation requires ending current and scheduled grants first. All role and grant writes use the existing organization transaction lock and record an audit event. Revocation closes the assignment interval and is visible to subsequent requests from existing sessions.

MFA-required permissions fail closed in the current password session and remain visible as blocked in effective access. Production administrative bootstrap, recovery and MFA enrollment and verification require separate approval and implementation. Set `DEV_ROLE_MANAGER=1` with both local organization and employee management flags to provision a protected administrator for a synthetic address on the local MOCK database. No production administrator is provisioned by this migration.

## Insurance companies

Company-wide `insurance.companies.read` grants access to the shared directory and to partnership data and audit events for the selected organization. `insurance.partnerships.write` covers scoped partnership and availability changes and retains its stored MFA requirement. Shared insurer identity edits require a separate platform steward grant. Legacy `insurance.companies.write` role entries retain their history and convey no shared write authority. Unit grants cannot authorize these routes. Audit records preserve the initiating organization and actor.

For synthetic browser verification, `DEV_INSURANCE_MANAGER=1` with `DEV_ORG_MANAGER=1` provisions a fixture role on the local MOCK `insurance_dev` database. Provisioning preserves existing MFA settings. A fresh database still requires MFA for partnership changes.

Own-record and assigned-record checks remain planned for CRM, customer and POSP domain endpoints. [Business scenarios and traceability](BUSINESS_SCENARIOS_TRACEABILITY.md)

## Insurance catalog

Company-wide read covers the shared catalog and versions, plus the selected organization's availability and audit. Platform stewardship covers categories, products, publication, plans and variants. Partnership write covers availability for the selected organization's matching insurer partnership.

Use the existing secure hidden-password fixture instructions with a new synthetic address and set `DEV_MASTER_STEWARD=1` explicitly alongside `DEV_ORG_MANAGER=1` and `DEV_INSURANCE_MANAGER=1`. The command creates the account and an eight-hour grant atomically in local development MOCK. Shared master writes require an active grant, appropriate organization access and fresh authenticator assurance. Expired and revoked grants fail on the next access evaluation. Real deployment stewardship remains disabled pending approval of its provisioning and recovery authorities. [Secure local provisioning pattern](LOCAL_ENVIRONMENT_MAINTENANCE.md#secure-local-demo-sign-in) · [Session and recovery controls](SECURITY_AND_COMPLIANCE.md)

## Business configuration

Company-wide `configuration.read` permits directory, versions and audit. With that read grant, `configuration.draft` permits new drafts and maker corrections, submission and forward rollback. `configuration.govern` requires fresh MFA for review, publication, retirement and emergency disable. Only the independent reviewer can publish their approval. The governor permission is protected from normal role delegation. Company-wide `organization.read` permits effective presentation and published pins for that company and the shared baseline. Platform configuration management uses the existing local platform stewardship gate in addition to configuration read. Existing roles receive no automatic configuration grant.
