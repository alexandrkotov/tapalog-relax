# Tapalog Relax · notes for Claude Code

- Start every session by reading `docs/STATUS.md` (stage, results, next step) and `docs/ASSIGNMENT.md` (standing P1–P5 brief). Keep both current: update STATUS after each piece of work with what was really verified and where.
- Specification: `docs/spec-v0.2/` (R01–R50, T01–T21). Source materials (read-only): `/mnt/e/NewOneDrive/OneDrive/Tapalog-Relax`; new briefs arrive in its `_Claude_Code/` folder. Do not use the `Video/` folder.
- `p0/` is the frozen sound reference. Never edit it; `tests/nature.test.ts` checks the live engine against it sample by sample.
- Before committing run `npm run check` (types, Vitest, P0 tests, build); for UI or engine changes also `npm run smoke`.
- Never report accelerated or desktop results as iPhone results. Device checks use the form in `docs/P1-IPHONE.md`; statuses: пройдено / ошибка / не проверено / не поддерживается.
- Saša does the GitHub pushes: commit locally only, never push. No publishing, real payments or production service changes without an explicit request from Saša. New audio or images need an entry in `docs/ASSETS.md`.
- Write docs and UI text in the language the existing docs and UI already use; code and comments in English.
