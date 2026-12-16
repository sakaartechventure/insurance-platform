# UI and UX guidelines

The marketplace is mobile-first with clear category navigation, separate product pages and short purchase steps. The self-service account should prioritize active policies, upcoming renewals and service status. The partner portal should emphasize quote speed, customer portfolios and renewals. The CRM should prioritize dense accessible tables, filters, keyboard interaction and follow-up work. The admin app should expose configuration state, pending approvals and audit history.

Use semantic HTML, visible focus, meaningful headings, accessible color contrast and responsive layouts. Plan for keyboard navigation, screen reader announcements and accessible field errors. Do not show actionable controls for unavailable features. Successful, empty, loading and error states must reflect real API state. Use INR formatting and explicit local dates where necessary. Confirm branding, copy, target languages and accessibility acceptance with the client.

Phase 01 uses original neutral identity, four distinct palettes and a shared status-page shell. Customer account navigation is fully functional between static routes.

The shadcn/ui configuration for each application points to components and theme tokens in the shared UI workspace. [shadcn/ui monorepo guide](https://ui.shadcn.com/docs/monorepo)

## Customer marketplace

Use cream and white surfaces, dark ink, a governed accent and warm accents for category icons. The primary type is Segoe UI or system sans, with a Georgia accent in the homepage headline. Use the original editorial illustration and paired Motor and Health discovery actions at the start of the homepage. Prefer catalog summaries with a single cover action on each product card. Place the synthetic marker close to the example products.

Category cards and listing filters use links or labeled native form controls. Eligibility from the catalog distinguishes categories with sample plans from those coming later. Use a button disclosure for desktop category navigation and the same link list inside the compact mobile menu. Preserve ordinary Tab order. Escape closes the innermost disclosure and returns focus to its trigger. Use visible focus, meaningful page titles, skip navigation and breadcrumbs. Loading announces status once and uses static decorative skeletons. Errors offer a retry, and empty results offer a path back to discovery. Enable hover transitions only when the user allows motion.

Use the shared discovery layout for Motor, Health and plan pages. Label the current discovery step with `aria-current="step"`. The main panel carries the next available action. The adjacent panel can carry context or an eventual vehicle registration entry, form or comparison area. Use actual browse and requirement actions today and plain explanatory copy for planned capabilities. Keep publication identifiers in backend traceability data. Group footer links under insurance, support and disclosures. [Marketplace scope and content configuration](MARKETPLACE_003_A.md)

## Administration workspace

The admin shell uses navy `#14243C`, blue `#2563EB`, canvas `#F5F7FA`, white surfaces and a green success accent. Typography uses local Inter where installed, then Segoe UI and the system sans-serif. Set `NEXT_PUBLIC_ADMIN_BRAND` before building to change the workspace brand.

Group navigation by administrative responsibility and derive the breadcrumb from the active route. The desktop sidebar collapses to icons, and widths up to 780 pixels use a modal drawer. The account menu shows the authenticated sign-in email. Keep navigation capability-aware and continue enforcing permissions on the server.

Reuse the existing page heading, panel, toolbar, pagination, status, request state and dialog patterns. Keep tables semantically intact in their own horizontal scroll region on narrow displays. Use disclosure controls for row actions and long email values. Use labeled native controls and dialogs with visible focus and keyboard dismissal. Announce successful writes with a status message, report request failures with an alert, and use skeletons during loading. Confirm operational status changes in a dialog. Disable submission while a save is pending and guard against repeated submit events.

Employee rows show the name first, with the company employee code and expandable work email below. Employee forms use linked inline validation text and a live summary. Employee profiles show employment and sign-in status separately, with current and previous assignments in chronological history. Selecting a department places the employee in that organizational unit and its configured hierarchy. Use a company-level assignment where no unit applies.

On mobile, the header scrolls with the document. The employee, assignment and role tables use labeled, keyboard-focusable internal scrolling and tell users how to see the remaining columns. Keep dialog actions reachable while the form scrolls. Administrative dates use `DD MMM YYYY` in UTC, preserving date-only values. Use the same account-status labels in profile and directory.

Role administration groups implemented permissions by module. Describe scope explicitly in the assignment form and show the grant source and MFA gate in effective access. Visually identify protected roles. Require confirmation when revoking a grant or changing role status.
