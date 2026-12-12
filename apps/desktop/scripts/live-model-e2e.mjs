// Keep signed-in generation separate from default Playwright and CI invocations.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { assertLiveModelResult } from './live-model-result.mjs';

const models = new Map([
  ['codex', { executable: 'codex', model: 'gpt-6.3-astra' }],
  ['claude-code', { executable: 'claude', model: 'claude-opus-5-5' }],
]);
const [provider, root, explicitModel, ...extra] = process.argv.slice(2);
const target = models.get(provider);
if (!root || !isAbsolute(root) || !target || extra.length > 0) {
  throw new Error(
    'Usage: pnpm test:e2e:live <codex|claude-code> <absolute evidence root> [exact model]',
  );
}
const model = explicitModel ?? target.model;
if (!/^[\w.:[\]-]{1,120}$/.test(model)) throw new Error('Enter an exact model ID');
if (Object.keys(process.env).some((name) => name.startsWith('KOMA_LIVE_'))) {
  throw new Error('Clear inherited KOMA_LIVE_* variables before starting a live-model run');
}
if (process.env.KOMA_E2E_APPLICATION_DIRECTORY) {
  throw new Error('Build and test this checkout without a KOMA_E2E_APPLICATION_DIRECTORY override');
}

mkdirSync(root, { recursive: true, mode: 0o700 });
const directory = mkdtempSync(join(root, `koma-live-${provider}-`));
console.log(`Live evidence: ${directory}`);
const cli = spawnSync(target.executable, ['--version'], { encoding: 'utf8', timeout: 10_000 });
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout?.trim() ?? '';
const run = {
  provider,
  model,
  version: /\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?/.exec(cli.stdout ?? '')?.[0] ?? null,
  platform: process.platform,
  arch: process.arch,
  revision: git('rev-parse', 'HEAD'),
  status: git('status', '--short'),
  startedAt: new Date().toISOString(),
  args: [
    'exec',
    'playwright',
    'test',
    'live.spec.ts',
    '--grep',
    'exact live CLI model',
    '--workers=1',
    '--retries=0',
    '--reporter=list,json',
    '--output',
    join(directory, 'native-results'),
  ],
};
writeFileSync(join(directory, 'run.json'), JSON.stringify(run, null, 2));

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run through pnpm so the Playwright version comes from this checkout');
const reportPath = join(directory, 'report.json');
const result = spawnSync(process.execPath, [pnpm, ...run.args], {
  stdio: 'inherit',
  env: {
    ...process.env,
    KOMA_LIVE_E2E: provider,
    KOMA_LIVE_MODEL: model,
    KOMA_LIVE_RUNNER: '1',
    PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath,
  },
});
let verificationError;
if (result.status === 0) {
  try {
    assertLiveModelResult(JSON.parse(readFileSync(reportPath, 'utf8')), run);
  } catch (error) {
    verificationError = error.message;
    console.error(verificationError);
  }
}
const exitCode = verificationError ? 1 : (result.status ?? 1);
writeFileSync(
  join(directory, 'run.json'),
  JSON.stringify(
    {
      ...run,
      finishedAt: new Date().toISOString(),
      playwrightExitCode: result.status,
      exitCode,
      verificationError,
      signal: result.signal,
      launchError: result.error?.code,
    },
    null,
    2,
  ),
);
process.exitCode = exitCode;
