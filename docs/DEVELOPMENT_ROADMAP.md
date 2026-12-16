# Development roadmap

| Phase | Scope                                              |
| ----- | -------------------------------------------------- |
| 01    | Project Foundation                                 |
| 02    | Business Configuration and Organization Management |
| 03    | Customer Website and Customer Account              |
| 04    | Motor Insurance Quotation Engine                   |
| 05    | Purchase Automation and Policy Issuance            |
| 06    | POSP Partner Portal                                |
| 07    | Internal Employee CRM                              |
| 08    | Commission and Finance Management                  |
| 09    | Super Admin and Business Analytics                 |
| 10    | Policy Servicing and Renewals                      |
| 11    | Additional Insurance Products                      |
| 12    | External API Integration Management                |
| 13    | Production Readiness and Deployment                |

Each phase requires accepted requirements, reviewable migrations and API changes, automated checks and factual release notes. Identity, authorization, infrastructure and adapter boundaries begin in Phase 01. Activation of external providers and payment or distribution workflows depends on documented client and provider authorization. Phase 02 begins only upon separate instruction.

Prompt 002-E3 authorizes the first local synthetic Employee CRM slice during Phase 02. It establishes party identity, enquiries, leads, basic assignments and follow-ups ahead of the broader Phase 07 workspace. Prompt 002-E4 authorizes configurable CRM approvals, task queues and exception handling in the same local synthetic workspace. Advanced routing and escalation require separate authorization.

## Planned capability mapping

Prompt 003-E authorizes local MOCK simulator quotation execution for private Motor and Health drafts and a governed staged reference dataset. The polished comparison experience remains the 003-F checkpoint. [003-E scope and evidence](MARKETPLACE_003_E.md)

Prompt 002-E5 authorizes automatic assignment, service deadlines and bounded internal automation in the local synthetic workspace. Phase 03 remains a separate customer marketplace checkpoint.

Prompt 003-A authorizes the customer marketplace preview and published synthetic product discovery, starting with motor insurance. Prompt 003-B authorizes the separate local synthetic customer account and private Motor drafts. Prompt 003-C authorizes guided Motor drafts and a quotation-ready request using synthetic data and published configuration. Prompt 003-D authorizes the private synthetic Health journey and a validated member-based quotation request. The broader synthetic demonstration dataset, simulator integration and explicit CRM submission remain future work. [003-D scope](MARKETPLACE_003_D.md) [003-C scope](MARKETPLACE_003_C.md) · [003-B scope](MARKETPLACE_003_B.md) · [Marketplace scope](MARKETPLACE_003_A.md)

Phase 02 plans insurer/product capability masters and master/employee imports. Phases 03 and 05 plan saved journeys and consent-based follow-up. Phases 04 and 11 plan hybrid pricing, rate approval and product-specific paths, with motor fallback in 04 and health underwriting and portability in 11. Phases 05 and 08 plan payment recovery and reconciliation. Phases 06, 07 and 10 plan partner/customer/policy imports, operational support and verified offline entry. Phases 07, 09 and 12 plan approvals, exceptions and monitoring. Phase 08 plans commission versioning and payouts. Phases 10, 12 and 13 plan renewals, notifications and operational readiness. [Complete phase and acceptance mapping](BUSINESS_SCENARIOS_TRACEABILITY.md)
