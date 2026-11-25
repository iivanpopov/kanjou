# Ограничения исторических репро

- `BUG-plugin-1`: проверяет механизм несовместимости со старым webpack,
  а не реальную сборку webpack.
- `BUG-generator-36`: проверяет вызов Prettier и разницу вывода, но не
  повторяет замер памяти на 100 000 ID.
- `BUG-cli-32`: проверяет устройство попарного алгоритма, но не повторяет
  замер в 13,3 секунды.

## Environment-gated confirmed bugs

These cases were confirmed in the original reports; the historical suite
does not re-verify them in this checkout.

- **BUG-cli-28** — `unused`/`findUnusedKeys` crash on Node 20.0–20.3 with
  `TypeError: Object is not disposable` because `Symbol.dispose` is missing.
  On Node 26, `Symbol.dispose` is non-configurable and the old-engine
  behaviour cannot be simulated. Evidence: `BUGS-cli.md` (round 6),
  [medium-cli-2.mjs](shared/repro/medium-cli-2.mjs) (`ENV`).
- **BUG-plugin-2** — `vite build --watch` never notices newly added locale
  files. Reproduction needs the real Vite build watcher, not simulated
  plugin hooks. Evidence: `BUGS-plugin.md` (round 1),
  [medium-plugin.mjs](plugin/repro/medium-plugin.mjs) (`ENV`).
