# CRM business automation

The 002-E5 slice uses H3 maker/checker governance and E4 queues in the local synthetic workspace. Automation runs when the organization has an effective enabled `ORGANIZATION/crm-automation/workspace` publication.

## Configure and verify

1. Publish E4 queues with independent review. Reference an organization-wide failure queue. A routing fallback queue also needs the `automation_routing` task category. Task actions specify a published queue and category.
2. Open [Business automation](http://127.0.0.1:3003/business-configuration/crm-automation) and create a draft. The editor uses typed JSON for routing, calendars, SLA policies, rules and templates. Validate the draft before submitting for independent approval and publication. Load execution history to see recent outcomes and correlation identifiers. The CRM endpoint `POST /v1/crm/{organizationId}/enquiries/{id}/preview-routing` accepts a draft policy for an authorized dry run without making a routing decision.
3. After migration and build, start the background processor with `pnpm --filter @insurance/api worker`. PostgreSQL holds the durable event and schedule state. Start or stop the worker independently of the API.
4. See [Employee CRM](http://127.0.0.1:3002/enquiries) for record-level routing history and service deadlines, [Notifications](http://127.0.0.1:3002/notifications) for the employee's inbox and [Exception Queue](http://127.0.0.1:3002/exceptions) for failure and recovery.

## Routing and deadlines

The first matching routing rule by position applies. Predicates support scoped units, insurance category, the product on a pinned E2 form, enquiry source, channel, priority and lead stage. Routing eligibility uses current employee and user status, memberships, scoped grants, optional department and role, and configured skills and availability windows. Round-robin stores a cursor per organization, rule and unit. Least-workload counts other open enquiries and non-lost leads. Explicit assignee and customer-owner strategies apply the same eligibility checks. Fallback creates a claimable E4 task. Automatic ownership changes apply within the existing enquiry unit. Lead assignment stays under E4 approval where required. Assignment changes preserve commercial attribution.

Select an IANA time zone, working weekdays, a local business interval and holiday dates. SLA targets are keyed by kind and priority. Each SLA stores its applicable version, original and current date, milestone state and breach time. An existing earlier task or approval date caps the SLA. A configured pause reason stops the clock before breach. Resume uses the remaining business time. Reassignment retains the SLA and selects current recipients when steps are processed. Supervisory notifications require current assignment and record access in the unit.

## Reliability and recovery

CRM writes and outbox events commit together. Workers use the same organization lock as CRM writes and governance, recheck the action and commit effects with the outcome. Rolled-back attempts have no committed effects. SLA milestones and notification uniqueness survive a restart. Automation-generated effects do not recursively trigger rules. Pending event actions require their version to remain effective. Issued SLA dates stay pinned across policy changes.

Allowed effects include internal queue tasks, in-app notifications, supervisory notification, non-lost lead stage transitions and E4 lead assignment approval requests. A lead command checks the initiating session and record revision at execution. An E4 approval request also uses current MFA assurance and the existing independent decision workflow. Requests that require evidence remain human-initiated.

Failures use bounded exponential backoff. Exhausted events enter the configured E4 failure queue with a fixed failure code. After claiming the exception, an assigned supervisor with fresh MFA can re-drive it with a reason while the version remains effective and the source scope stays the same. A successful replay resolves the exception. Correlation IDs and action counts are available for diagnosis.

## Scope and limitations

H4 scan evidence binds to an exact checksum. H4 currently lacks verified governed document-type provenance. E2 requirements therefore stay pending when a clean upload cannot establish the required type. Existing H4 retention, authorization and quarantine behavior remains in effect. Adding type provenance and its verification lifecycle needs a separately approved H4 design.

The worker sends internal staff notices only. The provider interface reserves email, SMS and WhatsApp for future delivery work. Customer outreach and its dispatch-time consent and preference checks remain a future integration. The current suspension path reroutes outstanding draft and open enquiries. Leads, approvals and general queue tasks use their existing ownership workflows. Supervisor escalations appear in the inbox. A `TASK_OVERDUE` event can also create an escalated E4 task through the optional task definition on its escalation action.
