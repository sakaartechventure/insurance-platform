# Client decisions and dependencies

| Needed                                                                                               | Impact                                       |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Legal entity and brand, marks, content and languages                                                 | Public experience and organization defaults  |
| Branch structure, partner assignments and transfers, role and permission matrix, and approval owners | Phase 02 acceptance and report access        |
| Identity channels, MFA, recovery and communication standards                                         | Customer, partner and staff authentication   |
| Lead lifecycle, attribution, routing, escalation and SLA                                             | Sales and CRM workflows                      |
| Initial insurers, motor products and client-approved underwriting examples                           | Motor domain and provider mapping            |
| Authorized test accounts, insurer contracts, API scopes and webhook agreements                       | External integrations and launch eligibility |
| Payment ownership, gateway account, settlement and failure policy                                    | Buy flows and reconciliation                 |
| POSP rules, documents, KYC and consent policy, retention, deletion and hosting region                | Regulated workflows and deployment           |
| Commission and incentive rules, worked examples, effective dates and approval limits                 | Finance and reporting                        |
| Backup/recovery targets, availability, audit retention and production sign-off                       | Operational readiness                        |

Pending requirements are production gates where applicable. No client-specific commercial, licensing or organizational defaults were assumed.

## Additional client decisions

Confirm authorized quote sources and indicative wording, carrier capability and policy confirmation evidence, approved rate sheets and approvers, health data and hospital network sources, manual vehicle validation, payment and refund escalation, offline verification, import duplicate rules, secure document retention, complaint SLAs, notification consent and renewal scheduling. Confirm production MFA, administrative recovery and explicit delegation governance before privileged operations go live. [Business scenarios and traceability](BUSINESS_SCENARIOS_TRACEABILITY.md)

## Phase 02 follow-up backlog

- Implement production MFA enrollment and verification, privileged administrator provisioning and account recovery. Confirm the production roles that may edit the shared insurer directory and organization partnerships.
- Record client design sign-off and final branding. Stack the directory and detail header actions below their headings at narrow widths to give titles and descriptions more room. The effective-access subject email now wraps on small screens.
- Define operational verification evidence and approval for each distribution mode before enabling new sales.
