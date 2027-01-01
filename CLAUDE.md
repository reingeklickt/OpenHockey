<!-- gstack:begin team-init hash:3086764f586cdc19d12b48a8ec7410d86d31e96f -->
## gstack (recommended)

This project uses [gstack](https://github.com/garrytan/gstack) for AI-assisted workflows.
Install it for the best experience:

```bash
git clone --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack
cd ~/.claude/skills/gstack && ./setup --team
```

Default install includes the Core-10 skills (such as /review, /qa, and /gstack-ship); your AI coding tool lists installed skills automatically.
If the optional browser pack is installed (`./setup --pack browser`), use /browse for web browsing (Aside first, the bundled gstack browser as fallback). Use ~/.claude/skills/gstack/... for gstack file paths.
<!-- gstack:end team-init -->

## Design System
Read DESIGN.md before visual or UI work: it defines the fonts, colors, spacing, and
aesthetic direction. Ask the user before departing from it. When reviewing or QA-ing
UI, flag new or changed UI code that doesn't match DESIGN.md. Since M9 (v0.3.0) all pages
use CSS modules and the tokens in `apps/web/app/tokens.css`; inline styles are only for
dynamic values (e.g. a bar width or a CSS variable), anything else is a finding.

## Health Stack

- typecheck: pnpm typecheck
- lint: pnpm lint
- test: pnpm test
- deadcode: pnpm deadcode
- shell: shellcheck -x scripts/*.sh docker/backup/*

`pnpm test` needs Postgres and `TEST_DATABASE_URL` (see README). Existing lint findings (mostly `any`) are counted per file
in `eslint-suppressions.json`; never raise those numbers, fix the new finding instead. After cleaning up, run
`pnpm lint --prune-suppressions`.

## Mehrsprachigkeit
Visible UI text goes into `packages/shared/messages/de.json` and `en.json` (same key in both), never directly
into JSX; dates and numbers use `appLocale()` from `apps/web/lib/locale.ts`, never a fixed `"de-DE"`. See
docs/Mehrsprachigkeit.md. When reviewing, a hard-coded visible string or a missing English entry in a file
listed in `apps/web/test/i18n-coverage.test.ts` is a finding.

Wording: in German the person is always „Athlet“ / „Athleten“, in English "athlete", never „Spieler“ / "player". Fixed terms stay:
Spielerpass (player pass), Feldspieler (skater), Spielereignis, Spielertrainer and the penalty „Zu viele Spieler auf dem Eis“. Code names, message
keys, URLs (`/spieler/…`) and CSV columns (`spieler_id`) also keep their names.
