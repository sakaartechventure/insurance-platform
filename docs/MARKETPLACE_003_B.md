# 003-B customer accounts and private journeys

The [003-C guided Motor entry](MARKETPLACE_003_C.md) uses the same account and private draft lifecycle. The plan-specific workflow below remains available for the original 003-B sample.

## Local preview

Open [Customer sign-in](http://127.0.0.1:3101/account/sign-in) and enter `customer-preview@example.invalid`. Open `%LOCALAPPDATA%\InsurancePlatform\coverlane-customer-preview.env` in File Explorer and copy the value after `DEV_CUSTOMER_PASSWORD=`. The password was generated locally. The sign-in flow uses the password alone and returns the customer to the selected plan or draft after successful authentication.

Open [Motor insurance](http://127.0.0.1:3101/insurance/motor), then **Open Road Car Cover**, **Comprehensive Cover**, and **Start private draft**. Confirm the synthetic-use notice. Answer the sample questions, choose a fictional region and route, review the responses, and select **Save and exit**. The dashboard lists the latest saved drafts and provides account, privacy and sign-out options.

The parallel preview uses website port 3101 and API port 4100. For repeat setup, use the project-local runtime and the 003-A marketplace seed, apply migrations, and run `node --env-file=<private-env-file> test/customer-fixture.cjs` from `apps/api`. The private file contains `DEV_CUSTOMER_EMAIL` and `DEV_CUSTOMER_PASSWORD`. The script reuses an existing synthetic customer and preserves its password by default. When the owner needs to recover the account, supply a new generated password and explicitly set `DEV_CUSTOMER_RESET=1`. Recovery revokes the account's sessions and writes a redacted audit event. Choose the dedicated synthetic address. Provisioning refuses to repurpose an existing identity from another scope.

Set both preview processes to `CUSTOMER_BROWSER_ORIGIN=http://127.0.0.1:3101`. Set `CUSTOMER_DRAFT_FORM_KEY=motor_plan`, the 003-A organization and insurer allowlist on the API, and `MARKETPLACE_API_URL=http://127.0.0.1:4100` on the website. The demo script prints the non-secret API settings. [003-A preview setup](MARKETPLACE_003_A.md)

## Identity and privacy

The existing modular monolith owns the customer session and draft APIs. The same-origin Next.js route forwards only enumerated customer paths and the customer cookie. The browser and API hops check the customer request header and exact configured Origin on mutations. The browser hop also checks the request host and rejects cross-origin fetch metadata. The host-only cookie is HttpOnly and SameSite Strict, including on loopback HTTP. HTTPS uses Secure and the `__Host-` prefix. The existing identity service uses Argon2id and stores token digests with idle and absolute deadlines. Sign-in replaces the previous customer session for that account. Sign-out, account reset and deactivation invalidate access. Login attempts are coordinated through Redis. Private API responses use no-store and the website holds answers in page memory until they reach PostgreSQL.

An explicit customer account binds the User, organization and customer session. Customer-only credentials are rejected by employee sign-in. Customer session rows are excluded from the established bearer, Admin and CRM authentication paths. The preview is enabled only with explicit configuration in loopback MOCK development or test environments. An optional same-organization party link supports a later approved relationship. The account holder, proposer, insured person, payer and nominee remain distinct concepts. Customer account queries project only the synthetic display name, sign-in email, verification indicators, session dates and consent history.

The approved H4 notice is recorded with draft creation and separately versioned optional-updates choices. Optional updates default to off. A new notice requires its own approval for optional updates. Contact verification and online recovery have a provider contract for future email or mobile OTP. The owner-assisted reset is the current recovery path. Delivery and real contact collection remain outside the preview.

## Private draft lifecycle

Drafts have a UUID, a composite customer and organization owner, a category, a plan constrained to its product, the product revision, the published H3 form, the pinned notice and the time of selection. The form publication transitively pins the E2 requirement layers and H3 master versions. It is rehydrated through the existing configuration and form validator. Public standard-access choices are eligible for this synthetic flow. Free text, document upload and protected fields cannot be entered. The platform synthetic-data confirmation is retained. Conditional and dependent selections are evaluated on the server, and incompatible options are cleared. Progression checks required questions before opening the next step or review.

Saved answers, progress and revision advance atomically. New draft retries use the same opaque identifier, and edits and cancellation compare the current revision. A superseded configuration that changes the applicable form, changed requirements, a changed product revision, or a retired product or plan can make a draft read-only. The owner can review its pinned context or cancel. Cancellation removes the draft from browsing and resumption. Retention and deletion of cancelled records need an approved policy. Current account screens show up to 50 recent drafts and 50 consent entries.

Private draft creation, changes and cancellation record scoped audit events without answers, contact values or credentials. They create no CRM enquiry, lead, automation outbox event, or outbound message. A future explicit submission needs approved customer and proposed-party verification, a current notice, separate purpose-bound consent for the transfer, current mandatory checks, a clear review and submit action, and an idempotent CRM handoff. Private-save consent provides no authorization for outreach or transfer.

## Future synthetic demonstration dataset

Plan a comprehensive, repeatable synthetic demonstration dataset covering customers, vehicles, insurance products, quotations, policies, payments, claims, commissions and operational exceptions. It should preserve cross-record relationships, support deterministic reset or reseed in a dedicated fixture tenant, document scenario coverage, and test provenance and cleanup. Await approval for a dataset design, simulator integration and future workflow slices. The 003-B fixture covers only the customer account and private Motor draft.
