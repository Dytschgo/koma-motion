# Live CLI generation

Run this workflow only with explicit authorization to send a synthetic brief
through an existing signed-in Codex CLI or Claude Code session. Use it on one
machine and run one native suite at a time. The runner does not change login
or account settings.

## Prepare

From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm build
```

The build must report `Built Koma Motion into apps/desktop/out`. Check the
requested CLI version and make sure no `KOMA_LIVE_*` variables are set.
Installation and the CLI's model catalog alone do not prove access.

## Run

Pass an absolute evidence root outside the checkout. The commands work in a
desktop session on Windows, macOS and Linux with the required Electron
libraries and a display. On an isolated Linux X11 display with integral
scaling, set `KOMA_SCREENSHOTS=1` if the test-only half-scale override prevents
the renderer's dimensions from matching the native window.

```sh
pnpm --filter @koma-motion/desktop test:e2e:live codex /absolute/evidence/root
pnpm --filter @koma-motion/desktop test:e2e:live claude-code /absolute/evidence/root
```

These run `gpt-6.3-astra` and `claude-opus-5-5`, respectively. An optional
third argument is an explicit model ID. The workflow selects the exact ID in
the app, using its custom-ID field when necessary. It verifies the observed
CLI launch and reported model as well as the persisted provider, configured
model, request and generation status. The saved generation-history format
records the provider and status, while the project configuration stores the
model selection. The runner never retries the test with another model.
The provider's existing response validation and repair logic remains active.

To exercise the shared UI workflow offline, use `live.spec.ts` with
`--grep "offline mock"`, no live variables, and a new external output
directory as described in the main verification skill. The mock verifies
click-through and persistence with its deterministic sample. It does not
evaluate whether an external model followed the synthetic Harbor Cafe brief.

## Evidence

Each invocation creates a separate run folder, with `run.json` for source
identity, model, CLI version and exit status, `report.json` for Playwright,
and the test's native results under `native-results`. On a dirty checkout,
retain a safe patch separately. The test preserves the original deck when
the app can save it, the edited deck, Koma and Presentation captures, reopen
and failure captures, and `verification.json` describing the phase, timing,
model attempts and outcome. A CLI report verifies the identity the CLI
exposes to the test; the service's internal routing is outside this check.

Inspect the captures for readable and useful layout. Automated checks
verify headline order, body copy, two numbered opening-day actions, visible
text bounds, editing, Undo/Redo, save/reopen,
both editor previews and every Presentation Next click. The report lists
topic keyword signals separately as review cues. Editor previews
use two-second durations only in the open copy. The saved projects retain
the model's original durations. The workflow stubs only the native file
picker selection, so it covers persistence through the real application
without verifying the OS dialogs.

The run uses zero Playwright retries. It returns success only after Playwright
reports one passing result and that result includes a completed verification
for the exact provider and model. Keep the failed attempt before a
manual retry and retry only for a diagnosed, recoverable error. Keep the
evidence private until checked for incidental account or local details.

## Existing direct Claude invocation

The earlier direct invocation still works with `KOMA_LIVE_E2E=claude-code`
and an optional `KOMA_LIVE_MODEL`. Omitting the ID in that form explicitly
uses the signed-in CLI default. This does not apply to the exact-model runner
above. Preserve the previous evidence path with `KOMA_LIVE_OUTPUT_DIR`.
The direct test writes `claude-code.koma`, `claude-code-edited.koma`,
`verification.json` and the captures there. Without an output override it
uses `apps/desktop/test-results/live`. Run `live.spec.ts` with
`--grep "exact live CLI model"` to isolate it from the separate starter
tests. For a guarded exact-model outcome use `test:e2e:live`.

## Starters

`starters.live.spec.ts` generates each built-in starter with Claude Code using its separate opt-in
variables and keeps `<starter>.koma`, a screenshot per Koma, two frames per
transition, a video and `verification.json` in `KOMA_LIVE_OUTPUT_DIR/<starter>`.
`KOMA_LIVE_STARTER=solar-system|finance-report|rapunzel` runs one starter.
Each starter can take several minutes; the project time limit is 1500 seconds.

```powershell
$env:KOMA_LIVE_E2E = 'claude-code'
$komaLiveEvidence = Join-Path 'D:/Code/KomaMotion-evidence' ('starters-' + [guid]::NewGuid().ToString('N'))
$env:KOMA_LIVE_OUTPUT_DIR = $komaLiveEvidence
pnpm --filter @koma-motion/desktop exec playwright test starters.live.spec.ts --output "$komaLiveEvidence/native-results"
```
