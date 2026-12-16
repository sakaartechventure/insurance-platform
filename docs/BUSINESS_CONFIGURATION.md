# Business configuration

Provide typed configuration modules for branding, website content, organization, roles, insurers, products, availability, partner eligibility, lead stages and assignment, commissions, incentives, approvals, required documents, notifications, reminders, payment providers, external APIs, feature flags and business settings.

Proposed lifecycle for material changes is draft, validation, review, approval, scheduled activation, supersession and retirement. Store the immutable reviewed version, effective interval, scope, author, approver, reason and audit reference. Check overlapping date ranges transactionally. Preserve the configuration version applied to each financial operation for reproducibility. Refer to credentials by a vault identifier.

Allow validated predicates and approved actions. Example inputs for eventual commission rules include product, provider, channel and effective dates. Client-approved examples and test cases are required before activation. No commercial commission or incentive configuration is installed.

## Synthetic configuration workspaces

- **Business Configuration → Master data** manages governed namespaces and effective items. Use a synthetic preset or create a namespace, edit its values and parent tree, then validate and submit the version. The published values view shows version IDs for form bindings.
- **Insurance → Product requirements** manages synthetic insurer and organization rules by catalog product or plan. Publish the platform product baseline before adding plan rules or permitted organization requirements. Pin the document type directory for checklist rules. Review changes through version history and audit evidence.
- **Business Configuration → Forms and Custom Fields** binds published master and product versions, edits household groups and previews motor and health forms. For governed fields, use **Resolve governed preview** to load approved options and document types. Synthetic response owners can preview and apply compatible draft migrations.

The E2 authoring routes use the H3 permissions and are enabled in local synthetic organizations. Platform authors and reviewers also need current platform stewardship. [E2 API and configuration behavior](CONFIGURATION_AND_AUTOMATION_BLUEPRINT.md#002-e2-governed-master-and-product-configuration)
