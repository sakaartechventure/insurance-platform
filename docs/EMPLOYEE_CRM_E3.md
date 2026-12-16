# Employee CRM foundation

002-E3 adds an internal, synthetic CRM to the existing modular monolith. The website, partner portal and CRM can eventually reference the same CRM party ID through the shared API. E3 enables record access through the employee workspace.

## Record ownership and relationships

- An organization represents a tenant for E3, consistent with H1. A customer is an individual or corporate party with a stable UUID, a lifecycle and an employee owner. A prospect uses the same identity. A work record may initially have no customer while an enquiry is a draft.
- A customer record does not assign the insured, proposer, payer, nominee or commercial attribution roles. Future insurance transactions must attach these roles explicitly. Employee and partner account identities remain separate from party identities.
- A household relationship joins two active individual parties when it is created. A representative relationship points at an active individual and carries an explicit profile-only scope, start and expiry. A supervisor can optionally name an active, assigned employee as the internal delegate. A relationship alone never grants external login, contact access, consent authority, or authority over policies or claims. Employee delegation is a provisional local demonstration of effective access. Production identity binding and household role definitions need client approval.
- Company and branch record access come from current role grants. Assigned-only access also requires the stored employee owner and an active membership in the recorded unit. An eligible delegate requires a current relationship, active employee membership in the related party's unit and an explicit representative grant covering the subject. Lists, lookups, histories, selectors, pipeline counts and follow-ups apply scope in the API.
- Protected contact read and write, assignment, duplicate review and consent require separate permissions and fresh MFA. Contact fields are masked or omitted without read authority. Exports are denied. CRM writes serialize on the organization row with governance mutations and revision checks protect editable records. Assignment and conversion history are transactional.
- A normalized synthetic email, reserved fictional phone or identity token can identify a candidate. A reviewer chooses a link or distinct decision. A different authorized reviewer can correct it. Both parties and every historical reference survive. Contact verification is a local employee attestation with an audit event. The CRM has no external contact or identity verification.
- Optional outreach defaults to suppressed. Evidence references a published H4 notice and records customer, source record where applicable, actor, decision, channel and time. Withdrawal updates suppression for every enquiry or lead referencing that party. Operational tasks remain available. No messages are sent.
- Audit events contain opaque record identifiers and action codes. The activity timeline projects permitted note content and redacted ownership or stage history. CRM keeps source attribution as a separate field from ownership and lead stage.

## Configuration and E2 prerequisites

The normal H3 API can author, preview, submit, independently approve and publish configuration at `/v1/organizations/{organizationId}/business-configuration/ORGANIZATION/crm-pipeline/employee-sales`. The `versions` endpoint accepts a draft payload with `initial`, `stages` and `lostReasons`. Each stage has a stable key, display label, permitted next stage keys and a lost indicator. Conversion pins the effective version. Later publications apply to new leads. A lead can be reopened through a transition from a lost stage. Stage values describe internal sales work.

CRM reuses the E1/E2 checks, field conditions, repeating groups and versioned master and product options. An enquiry retains its form version, and conversion preserves its source, category, pinned form and response data. Protected dynamic fields are unavailable in this slice. E2 document requirements project as pending. E3 does not link a CRM requirement to a document version. Fulfilment needs resource authorization on both sides, an explicit association with the exact H4 version, current clean scan evidence and retention and revocation checks.

Existing E2 platform baseline and organization extension authority remains in place. Before introducing direct insurer authors, define insurer affiliation and stewardship grants and verify maker/checker separation. Before importing approved reference data, define staging, schema/relationship validation, duplicate review, approval, provenance and effective-date publication. External simulator datasets remain outside E3.

## Local demo access

On the provisioned Windows development machine, open [Admin](http://127.0.0.1:3003/insurance-companies) and [Employee CRM](http://127.0.0.1:3002/customers). Use the same email and password in both apps. The local credential is in `%LOCALAPPDATA%\InsurancePlatform\oc-005-r-login\Local demo login.txt`, with file access limited to the current Windows user.

In Admin, choose **Local development organization**. In Employee CRM, choose **Synthetic Distribution**. Start with Synthetic Avery or Synthetic Bluewater Ltd. The workspace includes one draft enquiry, two converted enquiries, two assigned leads, and two open follow-ups. Ordinary browsing uses password sign-in. Lead reassignment, protected contacts, duplicate review, and consent changes require a separately authorized role and fresh MFA.

### Local maintenance and isolated acceptance

On this Windows checkout, run `./scripts/use-local-runtime.ps1` from the repository root if Node.js or pnpm is missing from PATH. The script selects the installed runtime for that PowerShell process. With `CRM_DEMO_EMAIL` set to the existing synthetic administrator email, `node scripts/provision-crm-demo.mjs` resumes the dedicated fixture in `insurance_dev`. It keeps the demo password and existing sample records. The Chrome verification helper at `scripts/verify-crm-demo.mjs` also requires `CRM_DEMO_PASSWORD` in its process environment.

Run the API and CRM locally using `pnpm --filter @insurance/api start` and `pnpm --filter @insurance/crm start` in separate terminals after applying `pnpm db:migrate` and building the API and CRM. Open [Employee CRM](http://127.0.0.1:3002), [Customers](http://127.0.0.1:3002/customers), [Enquiries](http://127.0.0.1:3002/enquiries), [Leads](http://127.0.0.1:3002/leads), [Sales pipeline](http://127.0.0.1:3002/pipeline), [Follow-ups](http://127.0.0.1:3002/followups) or [Assignments](http://127.0.0.1:3002/assignments). The readiness check is at [API readiness](http://127.0.0.1:4000/health/ready).

To exercise privileged workflows separately, provision an isolated CRM fixture in a local MOCK database with a configured MFA encryption key. Set a password of at least 16 characters and two independent base32 authenticator secrets in the process environment. Add the secrets to separate TOTP entries in your authenticator before signing in. The fixture command prints the synthetic employee addresses and sample record IDs.

```powershell
$env:CRM_DEMO_PASSWORD = Read-Host 'Synthetic CRM password' -MaskInput
$env:CRM_DEMO_TOTP = Read-Host 'First synthetic base32 authenticator secret' -MaskInput
$env:CRM_DEMO_SECOND_TOTP = Read-Host 'Second synthetic base32 authenticator secret' -MaskInput
pnpm --filter @insurance/api exec node --env-file=../../.env test/crm-fixture.cjs
Remove-Item Env:CRM_DEMO_PASSWORD, Env:CRM_DEMO_TOTP, Env:CRM_DEMO_SECOND_TOTP
```

For automated verification, run `node scripts/test-signed-in.mjs --e3-only` with ports 3002 and 4000 free, or set `PLAYWRIGHT_REUSE_SERVER=1` to reuse running E3 services. The command provisions separate synthetic accounts with ephemeral credentials and produces screenshots and a report. Browser transport uses app-scoped opaque cookie sessions, exact-origin and JSON checks, an allowlisted proxy and server-side grant checks. HTTP is restricted to loopback and E3 is enabled only in approved local synthetic MOCK organizations.

## E4 approval scope

Approve a focused task queue for internal follow-ups and exceptions, with assignment authority, explicit work state, revision checks, due-date ordering, idempotent retries and audit evidence. Review a maker/checker approval contract and negative authorization cases before activating it. Keep automatic routing, escalation, outbound communication and commercial fulfilment behind subsequent approved scope.
