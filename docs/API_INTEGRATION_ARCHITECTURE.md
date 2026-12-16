# API integration architecture

The provider boundary defines capability-specific inputs and normalized outputs for vehicle and prior cover verification, vehicle master data, quote, proposal, identity, inspection, payment, policy issuance and document delivery, renewals, claims, endorsements, cancellation, messaging and OTP. An adapter owns transport, credentials and mapping. Motor quote inputs are independent of other product categories.

002-H1 defines the unimplemented quote input as a versioned product and risk-schema reference. A future motor schema can cover vehicle and prior cover, while a health schema can represent insured members, relationships, plan inputs, and tightly controlled medical and portability evidence. The adapter must validate the approved per-product schema and purpose before resolving protected evidence. This contract change activates no quote operation.

| Mode    | Current behaviour                                                                                               |
| ------- | --------------------------------------------------------------------------------------------------------------- |
| MOCK    | Deterministic internal vehicle fixture with a synthetic identifier. The adapter carries explicit mode metadata. |
| SANDBOX | Reserved for authorized external test adapters. The registry rejects missing capability registrations.          |
| LIVE    | Production configuration mode. No live adapter is installed. Missing capabilities fail closed.                  |

Production requires LIVE and nonproduction excludes it. Provision separate databases, secrets, queues, buckets and test identities by deployment. The API exposes no mock business data route. Any future mock policy document must display **TEST POLICY — NOT VALID INSURANCE**.

Future integrations must set bounded timeouts, rate limits and concurrency limits. Persist provider references and operation idempotency keys. Retry safe lookups and proven idempotent operations with bounded backoff and jitter. After ambiguous payment or issuance results, query status or reconcile before any repeat request. Validate signatures on raw webhook bytes, enforce replay limits, deduplicate durable event IDs, and enqueue processing only after durable receipt. Use BullMQ with dedicated Redis credentials and explicit queue namespaces. Keep secrets and sensitive payloads out of logs.

## 003-E local execution

The existing provider registry exposes a typed insurance rating adapter with normalized RC and quotation results. The installed OC-004 adapter permits a single local destination on port 4010. Only MOCK can select it. SANDBOX and LIVE require separately registered adapters and approved destinations. Customers use the existing private draft and same-origin proxy. Quotes reserve and finalize against a tenant and owner scoped record in PostgreSQL, with the network call outside the transaction. The H3 dataset publication binds the source hashes and product crosswalk, while each quote preserves its effective inputs through the draft revision, publication pins and a redacted request fingerprint. [003-E integration contract](MARKETPLACE_003_E.md#runtime-boundaries)
