# Contributing to TinyIntent

Thanks for helping. TinyIntent is small on purpose, so please read this before you open a pull request.

## How changes come in

All changes, including the maintainer's, go through pull requests to `main`. Direct pushes to `main` are blocked.

1. Fork the repository and create a branch from `main`.
2. Make your change, then run the checks below.
3. Open a pull request and fill in the template. Keep it to one change; small PRs get reviewed faster.
4. A code owner reviews it. Once it is approved and the checks pass, the maintainer merges it.

For anything larger than a bug fix (a new intent, screen, setting, permission or dependency), please open an issue
first so we can agree on it before you spend time on code.

## The rules that don't bend

- **Offline is the product.** Understanding speech and commands never touches the network, with no fallback. The app
  ships without the `INTERNET` permission. A PR that adds network access, analytics, crash reporting or any SDK that
  phones home will not be merged.
- **The model understands; plain code acts.** The model only outputs JSON. Dates, times, contacts and actions are
  resolved in code.
- **The user stays in control.** Nothing irreversible happens automatically. Messages and calls stop at the system
  screen where the user taps Send or Call.
- **Few dependencies.** Ask in an issue before adding a package.
- **Keep the core readable.** `app/src/core/` stays at about 1,500 lines of TypeScript. Adding a new intent touches
  exactly three places: the schema, one dispatcher handler and one result card.
- **Don't edit `app/src/generated/` by hand.** It is generated from the intent schema.
- **Measure honestly.** If your change claims a speed or accuracy gain, say which phone you measured on and how.

## Checks

From `app/`:

```bash
npx tsc --noEmit
for t in test/*.test.mts; do node "$t"; done
```

If your change touches the UI or an Android action, please test it on a real phone and say which one in the PR.

## Commits

Write clear commit messages that say what changed and why. Reference requirement IDs from `SRS.md` where they apply,
for example `FR-23: missing-info prompt`.

## Reporting a security or privacy problem

Please don't open a public issue. Use GitHub's private vulnerability reporting on this repository instead (Security tab,
"Report a vulnerability").

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
