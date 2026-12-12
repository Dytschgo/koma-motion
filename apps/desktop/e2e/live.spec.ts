import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { modelNameSchema, komaProjectSchema } from '@koma-motion/core';
import { expect, test, type TestInfo } from '@playwright/test';
import { chooseModel, openProviderChoices, setKomaCount } from './composerControls';
import {
  answerOpenDialog,
  answerSaveDialog,
  launchApplication,
  openSettingsPage,
  chooseProjectCommand,
  chooseShareCommand,
  showGenerationOptions,
  showTransitionControls,
  showInspector,
  showChat,
} from './application';
import { observeModelAttempts, type ModelAttempt } from './liveModelEvidence';

const live = process.env['KOMA_LIVE_E2E'];
const liveModel = process.env['KOMA_LIVE_MODEL'];
const legacyOutput = process.env['KOMA_LIVE_OUTPUT_DIR'];
const strictRunner = process.env['KOMA_LIVE_RUNNER'] === '1';
const HEADLINES = ['Harbor Cafe', 'Tasting Week', 'Opening Day'];
const REQUEST =
  'Create exactly three Komas for the fictional Harbor Cafe. Use these exact visible headlines in order: Harbor Cafe, Tasting Week, Opening Day. The first introduces the waterfront cafe and names the people it serves. The second describes a tasting and tells guests how to give feedback. Use the word feedback in that instruction. The third gives two concrete opening-day actions, numbered 1 and 2. Use only synthetic details, shapes and editable text. Each Koma should use 3–8 elements, high contrast and generous margins. Keep every visible text box fully on canvas with room for wrapping. Repeat a simple visual motif across the Komas so that its motion is visible.';

type Workflow =
  | { readonly provider: 'mock'; readonly model: null }
  | { readonly provider: 'claude-code' | 'codex'; readonly model: string | null };

test('clicks through the generation workflow with the offline mock', async () => {
  test.skip(live !== undefined, 'This test uses the offline mock');
  await checkWorkflow({ provider: 'mock', model: null }, test.info());
});

test('clicks through the generation workflow with the exact live CLI model', async () => {
  test.skip(live === undefined, 'Use the explicit live-model runner');
  test.setTimeout(12 * 60_000);
  if (live !== 'claude-code' && live !== 'codex') throw new Error('Unsupported live CLI provider');
  const cliDefault = live === 'claude-code' && !strictRunner && !liveModel;
  await checkWorkflow(
    { provider: live, model: cliDefault ? null : modelNameSchema.parse(liveModel) },
    test.info(),
  );
});

async function checkWorkflow({ provider, model }: Workflow, info: TestInfo): Promise<void> {
  const legacyClaude = provider === 'claude-code' && !strictRunner;
  const output = legacyClaude
    ? resolve(legacyOutput || resolve(import.meta.dirname, '../test-results/live'))
    : info.outputPath('evidence');
  await mkdir(output, { recursive: true });
  const filePath = join(output, legacyClaude ? 'claude-code.koma' : 'generated.koma');
  const editedPath = join(output, legacyClaude ? 'claude-code-edited.koma' : 'edited.koma');
  const evidence: {
    provider: Workflow['provider'];
    model: string | null;
    listedBeforeSelection?: boolean;
    request: string;
    phase: string;
    outcome: 'passed' | 'failed';
    generationMs?: number;
    generationStatus?: string;
    attempts?: ModelAttempt[];
    komas?: { title: string; elements: number }[];
    briefSignals?: { koma: number; signal: string; matched: boolean }[];
    layout?: { width: number; height: number; reducedMotion: boolean };
  } = { provider, model, request: REQUEST, phase: 'launch', outcome: 'failed' };
  let running: Awaited<ReturnType<typeof launchApplication>> | undefined;
  let attempts: (() => Promise<ModelAttempt[]>) | undefined;
  try {
    running = await launchApplication(
      provider === 'mock' ? { env: { KOMA_MOCK_DELAY_MS: '250' } } : {},
    );
    const { window, application } = running;
    if (provider !== 'mock') attempts = await observeModelAttempts(application);
    await window.emulateMedia({ reducedMotion: 'no-preference' });
    evidence.layout = await window.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    }));
    evidence.phase = 'select-provider-and-model';
    const stage = window.getByRole('region', { name: 'Canvas' }).locator('[data-koma-stage]');

    await window.getByRole('button', { name: 'Create a project' }).click();
    await window.getByLabel('Project name').fill('Synthetic live-model workflow');

    // Match the application's deadline to the wait below, including repair.
    if (provider !== 'mock') {
      await openSettingsPage(window, 'Generation');
      await window.getByLabel('Generation time limit', { exact: true }).selectOption('600');
      await window.getByRole('button', { name: 'Done' }).click();
    }
    await showChat(window);

    const providerChoices = await openProviderChoices(window);
    const providerField = providerChoices.getByLabel('Provider', { exact: true });
    await providerField.selectOption(provider);
    await expect(providerField).toHaveValue(provider);
    if (model !== null) {
      const modelField = providerChoices.getByLabel('Model', { exact: true });
      await expect(modelField).toBeEnabled();
      evidence.listedBeforeSelection = await modelField
        .locator('option')
        .evaluateAll(
          (options, expected) =>
            options.some((option) => option.getAttribute('value') === expected),
          model,
        );
      await chooseModel(providerChoices, 'Model', model);
      await expect(modelField).toHaveValue(model);
    }
    await expect(providerChoices.getByRole('status').filter({ hasText: 'Ready' })).toBeVisible();
    await showGenerationOptions(window);
    await window.getByRole('button', { name: 'Model', exact: true }).click();

    await setKomaCount(window, '3');
    await window.getByLabel('Your request').fill(REQUEST);
    evidence.phase = 'generate';
    const generationStarted = performance.now();
    await window.getByRole('button', { name: 'Generate Komas' }).click();

    const komas = window
      .getByRole('list', { name: 'Komas' })
      .getByRole('button', { name: /^Koma \d:/ });
    const terminal = window.getByText(
      /^(Created \d+ Komas|Couldn’t use the result\.|Generation took too long\.|Generation stopped)/,
    );
    await expect(terminal.first()).toBeVisible({ timeout: provider === 'mock' ? 15_000 : 615_000 });
    evidence.generationMs = Math.round(performance.now() - generationStarted);
    await window.screenshot({ path: join(output, 'result.png') });
    if (attempts) evidence.attempts = await attempts();

    // Keep the project even if the provider rejected the request or returned unusable output.
    await answerSaveDialog(application, filePath);
    await chooseProjectCommand(window, 'Save');
    await expect(window.getByText('All changes saved')).toBeVisible();
    const saved = komaProjectSchema.parse(JSON.parse(await readFile(filePath, 'utf8')));
    expect(saved.agentConfiguration.selectedProviderId).toBe(provider);
    expect(saved.agentConfiguration.providers[provider]?.model ?? null).toBe(model);
    if (provider !== 'mock') {
      expect(evidence.attempts?.length, 'Observed real generation CLI launch').toBeGreaterThan(0);
      for (const attempt of evidence.attempts ?? []) {
        expect(attempt).toMatchObject({ provider, requested: model });
        if (model !== null) {
          for (const reported of attempt.reported) expect(reported).toBe(model);
        }
      }
    }
    const generation = saved.generationHistory[0];
    if (generation) evidence.generationStatus = generation.status;
    expect(saved.generationHistory).toHaveLength(1);
    expect(generation).toMatchObject({ providerId: provider, userRequest: REQUEST });
    expect(generation?.status, generation?.summary).toBe('succeeded');
    if (model !== null) {
      expect(evidence.attempts?.at(-1)?.reported, 'CLI reported the exact model').toContain(model);
    }
    await expect(window.getByText(/^Created 3 Komas/)).toBeVisible();
    await expect(komas).toHaveCount(3);
    evidence.komas = saved.presentation.komas.map(({ title, elements }) => ({
      title,
      elements: elements.length,
    }));
    evidence.phase = 'inspect-layout';
    expect(saved.presentation.transitions).toHaveLength(2);

    for (const [index, koma] of saved.presentation.komas.entries()) {
      await komas.nth(index).click();
      const texts = koma.elements
        .filter((element) => element.type === 'text')
        .filter(
          (element) => element.visible && element.opacity > 0 && element.content.text.trim() !== '',
        );
      expect(texts.length, `Koma ${String(index + 1)} has generated text`).toBeGreaterThan(0);
      for (const element of texts) {
        const box = stage.locator(`[data-persistent-id="${element.persistentId}"]`);
        await expect(box).toBeVisible();
        await expect(box).toContainText(element.content.text);
      }
      await window.screenshot({ path: join(output, `koma-${String(index + 1)}.png`) });
      if (model !== null) {
        expect.soft(koma.elements.length, koma.title).toBeGreaterThanOrEqual(3);
        expect.soft(koma.elements.length, koma.title).toBeLessThanOrEqual(8);
        const headline = HEADLINES[index]?.toLowerCase();
        const content = texts
          .map((element) => element.content.text.trim())
          .filter((text) => text.toLowerCase() !== headline)
          .join(' ');
        // Keyword signals help review intent, but phrasing can vary without breaking the brief.
        const signals = [
          [
            ['waterfront setting', /waterfront|dock|harbou?r|quay|pier|ferry|shore|boardwalk/i],
            [
              'nearby customers',
              /\b(?:neighbou?rs?|locals?|community|residents?|regulars?|crews?|walkers?|dockhands?|shopkeepers?|families|workers?|calls? the harbou?r home)\b/i,
            ],
          ],
          [
            ['tasting invitation', /\b(?:tast(?:e|es|ing)|sampl(?:e|es|ing)|try|sip)\b/i],
            [
              'feedback mechanism',
              /\b(?:feedback|votes?|voting|comments?|surveys?|tell(?:ing)?\s+us|tasting\s+cards?|scores?|scoring|rates?|ratings?|rated)\b/i,
            ],
          ],
          [],
        ] as const;
        for (const [signal, pattern] of signals[index] ?? []) {
          (evidence.briefSignals ??= []).push({
            koma: index + 1,
            signal,
            matched: pattern.test(content),
          });
        }
        expect.soft(content.trim(), `${koma.title} includes body copy`).not.toBe('');
        if (index === 2) {
          expect
            .soft(content, 'Opening Day lists two numbered actions')
            .toMatch(/\b0?1\b[\s\S]*\b0?2\b/);
        }
        expect
          .soft(
            texts.some((element) =>
              element.content.text.toLowerCase().includes(HEADLINES[index]?.toLowerCase() ?? ''),
            ),
            `Koma ${String(index + 1)} follows the requested headline order`,
          )
          .toBe(true);
        for (const element of texts) {
          const box = stage.locator(`[data-persistent-id="${element.persistentId}"]`);
          const onCanvas = await box.evaluate((node) => {
            const canvas = node.closest('[data-koma-stage]')?.getBoundingClientRect();
            const rect = node.getBoundingClientRect();
            return (
              canvas !== undefined &&
              rect.left >= canvas.left - 1 &&
              rect.top >= canvas.top - 1 &&
              rect.right <= canvas.right + 1 &&
              rect.bottom <= canvas.bottom + 1
            );
          });
          expect.soft(onCanvas, `${koma.title} / ${element.name} is on canvas`).toBe(true);
          const fits = await box
            .locator(':scope > div')
            .first()
            .evaluate(
              (node) =>
                node.scrollWidth <= node.clientWidth + 1 &&
                node.scrollHeight <= node.clientHeight + 1,
            );
          expect.soft(fits, `${koma.title} / ${element.name} fits its text box`).toBe(true);
        }
      }
    }

    evidence.phase = 'edit-save-reopen';
    const firstKoma = saved.presentation.komas[0];
    const editable = firstKoma?.elements.find(
      (element) =>
        element.type === 'text' && !element.locked && element.visible && element.opacity > 0,
    );
    if (editable?.type !== 'text') throw new Error('The first Koma has no editable text');
    // A short replacement tests editing without adding lines beyond the AI's layout.
    const editedText = editable.content.text === 'Test edit' ? 'Test copy' : 'Test edit';
    await komas.first().click();
    await showInspector(window);
    await stage.locator(`[data-persistent-id="${editable.persistentId}"]`).click();
    await window.getByLabel('Text', { exact: true }).fill(editedText);
    await expect(stage.locator(`[data-persistent-id="${editable.persistentId}"]`)).toContainText(
      editedText,
    );
    await window.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(window.getByLabel('Text', { exact: true })).toHaveValue(editable.content.text);
    await window.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(window.getByLabel('Text', { exact: true })).toHaveValue(editedText);

    await answerSaveDialog(application, editedPath);
    await chooseShareCommand(window, 'Save as');
    await expect(window.getByText('All changes saved')).toBeVisible();
    const edited = komaProjectSchema.parse(JSON.parse(await readFile(editedPath, 'utf8')));
    expect(edited.presentation.komas[0]?.elements).toContainEqual(
      expect.objectContaining({
        persistentId: editable.persistentId,
        content: { text: editedText },
      }),
    );

    await chooseProjectCommand(window, 'New');
    await expect(komas).toHaveCount(0);
    await answerOpenDialog(application, editedPath);
    await chooseProjectCommand(window, 'Open');
    await expect(komas).toHaveCount(3);
    await expect(window.getByText('All changes saved')).toBeVisible();
    await komas.first().click();
    await expect(stage.locator(`[data-persistent-id="${editable.persistentId}"]`)).toContainText(
      editedText,
    );
    await window.screenshot({ path: join(output, 'reopened.png') });

    evidence.phase = 'transition-playback';
    for (const index of [0, 1]) {
      await komas.nth(index).click();
      // Generated durations can be too brief to observe reliably in automation.
      // Change only the open copy; keep both saved evidence files untouched.
      await showTransitionControls(window);
      await window.getByLabel('Transition duration in seconds').fill('2');
      await window.getByRole('button', { name: 'Play', exact: true }).click();
      await expect(stage).toHaveAttribute('aria-label', /^Preview of the transition/);
      await expect(stage).toHaveAttribute(
        'aria-label',
        `Koma ${String(index + 2)}: ${saved.presentation.komas[index + 1]?.title ?? ''}`,
        { timeout: 15_000 },
      );
    }
    evidence.phase = 'presentation';
    await window.getByRole('button', { name: 'Present or edit motion', exact: true }).click();
    await window.getByRole('menuitem', { name: 'Present from the beginning', exact: true }).click();
    const player = window.getByRole('dialog', { name: 'Presentation', exact: true });
    const controls = player.getByRole('group', { name: 'Presentation controls' });
    for (const index of [0, 1, 2]) {
      await expect(player.locator('[data-koma-stage]')).toHaveAttribute(
        'aria-label',
        new RegExp(`^Koma ${String(index + 1)} of 3:`),
      );
      await window.screenshot({ path: join(output, `presentation-${String(index + 1)}.png`) });
      if (index < 2) await controls.getByRole('button', { name: 'Next', exact: true }).click();
    }
    await expect(controls.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
    await controls.getByRole('button', { name: 'Exit', exact: true }).click();
    await expect(player).toHaveCount(0);
    expect(running.problems).toEqual([]);
    evidence.phase = 'complete';
    if (info.errors.length === 0) evidence.outcome = 'passed';
  } finally {
    try {
      if (running && evidence.outcome === 'failed') {
        await running.window
          .screenshot({ path: join(output, 'failure.png'), timeout: 3_000 })
          .catch(() => undefined);
      }
      if (attempts && evidence.attempts === undefined) {
        const observed = await attempts().catch(() => undefined);
        if (observed) evidence.attempts = observed;
      }
      const verification = JSON.stringify(evidence, null, 2);
      await writeFile(join(output, 'verification.json'), verification);
      await info.attach('model-verification', {
        body: verification,
        contentType: 'application/json',
      });
    } finally {
      await running?.close();
    }
  }
}
