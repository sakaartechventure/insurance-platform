# Configurable approvals, tasks and exception queues

002-E4 extends the existing local synthetic Employee CRM and H3 configuration service. The API continues to share the organization transaction lock with CRM changes and grant governance. E4 uses PostgreSQL for transactional requests, decisions and work history.

## Configuration and publication

In Admin, select an authorized synthetic organization and open **Approvals and work queues**. The H3 entry is `ORGANIZATION/crm-operations/workspace` at schema version 1. Makers can draft and preview changes. Independent authorized checkers approve and publish using H3 version revisions, digests, effective windows and forward rollback.

A workflow applies to lead assignment, customer duplicate review or customer duplicate correction. It can be organization-wide or scoped to the source branch. A matching source-branch workflow takes precedence over a matching organization-wide workflow. Conditions are bounded to always, cross-branch assignment and high-priority lead assignment. One to five ordered steps name organization roles. Workflow definitions specify a review window and whether a synthetic evidence reference is required. Reasons are mandatory. The configuration validates role and unit ownership before publication.

Queues have stable keys, labels, categories and optional branch scope. The enquiry correction rule specifies an organization-wide queue, category, priority and due window. The task inherits the enquiry's branch and uses its owner if the employee still has a current assignment there. Exception categories select a queue, an allowlisted recovery operation and an attempt limit.

## Approval requests

Direct customer duplicate commands and single and bulk lead assignments consult the same workflow gate. On a mandatory operation, CRM asks the maker for the request reason and evidence. The request saves the exact command, a digest, the target revision, the related customer's revision where applicable, the policy version, and the expiry. A transaction and pending-slot indexes enforce uniqueness. A reversed duplicate pair is also checked under the organization lock.

The reviewing employee needs current scoped workflow role, current assignment, the domain permissions for the source and affected records, and fresh MFA. The maker cannot decide. A previous checker cannot sign a later level of the same attempt. The next approval rechecks earlier checkers' employment, membership and role coverage. The final review applies the existing domain command in the same transaction as its decision. Review can return a request for correction. The maker can resubmit against the current record revision and current published definition, starting at the first step. The history retains prior snapshots and actions. Expiry is shown at read time and written during the next relevant mutation. A stale revision or altered command digest cannot activate a change.

## Tasks and exceptions

My Tasks and Team Queues support search, status, queue, branch, category, priority and overdue filters, ordering and pagination. Task ownership carries a separate active employee and branch. An authorized assignee can access task details even when the source record is outside their CRM grant. The source link and identifiers require independent access. Claim, release, notes, status updates and scheduling check task revision and permissions. Reassignment and transfers require MFA-backed assignment authority. Bulk task changes are transactional. Company and branch record ownership and commercial attribution retain the E3 rules.

Saving an incomplete enquiry draft creates one correction task per enquiry. Completing the required details closes the open correction task. Incomplete published-form answers also count while working on a draft. Editing or retrying the same draft reconciles the existing correction task.

The exception queue records synthetic failure classifications, assigned queues, ownership, correlation IDs, evidence and historical reasons. A privileged reviewer can claim, retry the allowlisted internal enquiry correction operation, send a case to manual review, resolve it or reopen it with evidence. Reopening preserves retry history and enters manual review. Only an open internal transient case with remaining configured attempts can retry. Operations with ambiguous external outcomes enter manual review. Future payment, issuance, claims and commission adapters need separately approved operation identifiers, evidence contracts and reconciliation semantics before they can register recovery actions.

## Local entry points

| Workspace               | Route                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| Admin configuration     | [Approvals and work queues](http://127.0.0.1:3003/business-configuration/crm-operations) |
| CRM personal tasks      | [My Tasks](http://127.0.0.1:3002/my-tasks)                                               |
| CRM team task directory | [Team Queues](http://127.0.0.1:3002/team-queues)                                         |
| CRM approvals           | [Approval Inbox](http://127.0.0.1:3002/approvals)                                        |
| CRM exception work      | [Exception Queue](http://127.0.0.1:3002/exceptions)                                      |

The unified demo account uses its existing grants for browsing. Acceptance writes run under isolated synthetic identities. An organization without an effective E4 publication can browse the empty queue screens and retains its E3 commands and follow-ups.

## Verification

With the local API and built frontends running, use an isolated local MOCK database for API integration tests. Set `RUN_DB_TESTS=1` and run `pnpm --filter @insurance/api test`. The E4 fixtures provision independent reviewers and clean up their isolated organizations.

For the focused Chrome check, run the following from the repository root. Run `node scripts/test-signed-in.mjs --e4-only` to provision test services and verify E4 through the trusted test proxy. Run the standard regression suite separately so both suites use the existing API request limits without competing for the same loopback rate window.

```powershell
$env:CRM_OPERATIONS_BROWSER = '1'
$env:PLAYWRIGHT_REUSE_SERVER = '1'
$env:PLAYWRIGHT_BROWSER_CHANNEL = 'chrome'
pnpm exec playwright test approvals-task-queues.spec.ts
```

## Phase boundary

E4 is limited to local synthetic CRM actions. Evidence is a synthetic reference, without a file attachment. Staff escalation, automated schedules and outbound messages remain future work. E5 review should start with governed routing and SLA reminders for these queues. Include dry runs, active-staff fallback, re-drive limits, and clean H4 evidence linking before considering additional domain operations.
