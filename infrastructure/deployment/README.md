# Deployment plan

Build and publish versioned artifacts per application. Keep migrations as a deployment job with a dedicated database identity. Read credentials from a managed secret store. Provision separate test and production databases, queues, storage and identities. Use rolling deployment with readiness gating and provide migration rollback or forward-fix guidance for each release. Confirm hostnames, runtime versions, region, backups, recovery targets and monitoring with the client.
