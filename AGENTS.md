# Repository instructions

- Read the relevant project documentation before starting development. Use `docs/DEVELOPMENT_PROGRESS.md` and `docs/DEVELOPMENT_ROADMAP.md` to establish the authorized phase.
- Document the reason for proposed changes to the approved architecture and obtain approval before making them.
- Implement only the current phase. Stop at its boundary. Keep changes focused on relevant files.
- Keep business configuration configurable. Keep insurer names, commission rules, branches, and API credentials out of application logic.
- Keep secrets out of frontend code. Enforce authorization server-side.
- Clearly identify unimplemented features. Avoid fake controls and misleading functionality.
- Keep mock data isolated and deterministic. Never fabricate successful external API responses.
- Maintain database migrations and add appropriate automated tests for new functionality.
- Update project documentation after each phase. Run applicable lint, type-check, build, and test commands.
- Report actual command outcomes, blockers, assumptions, failures, and incomplete work. Claim success only for commands that ran successfully.
- Preserve existing user work. Obtain explicit authorization before deleting or overwriting it.
