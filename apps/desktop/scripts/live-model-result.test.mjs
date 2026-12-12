import assert from 'node:assert/strict';
import test from 'node:test';
import { assertLiveModelResult } from './live-model-result.mjs';

const selection = { provider: 'codex', model: 'gpt-6.3-astra' };
function fixture() {
  const evidence = {
    ...selection,
    phase: 'complete',
    outcome: 'passed',
    generationStatus: 'succeeded',
    attempts: [
      {
        provider: selection.provider,
        requested: selection.model,
        reported: [selection.model],
        exitCode: 0,
      },
    ],
  };
  const result = { status: 'passed', retry: 0, attachments: [] };
  const outcome = { status: 'expected', results: [result] };
  const report = { suites: [{ suites: [{ specs: [{ tests: [outcome] }] }] }] };
  return {
    report,
    outcome,
    result,
    evidence,
    attach() {
      result.attachments.push({
        name: 'model-verification',
        body: Buffer.from(JSON.stringify(evidence)).toString('base64'),
      });
    },
  };
}

test('accepts one first-attempt pass with exact live model evidence', () => {
  const facts = fixture();
  facts.attach();
  assert.doesNotThrow(() => assertLiveModelResult(facts.report, selection));
});

test('rejects an empty, skipped, or retry-only report', () => {
  assert.throws(() => assertLiveModelResult({}, selection), /exactly one/);
  const facts = fixture();
  facts.attach();
  facts.result.status = 'skipped';
  assert.throws(() => assertLiveModelResult(facts.report, selection), /exactly one/);
  facts.result.status = 'passed';
  facts.result.retry = 1;
  assert.throws(() => assertLiveModelResult(facts.report, selection), /first-attempt/);
});

test('rejects absent or mismatched model evidence on a passing result', () => {
  const facts = fixture();
  assert.throws(() => assertLiveModelResult(facts.report, selection), /did not attach/);
  facts.evidence.attempts[0].reported = ['another-model'];
  facts.attach();
  assert.throws(
    () => assertLiveModelResult(facts.report, selection),
    /requested provider and model/,
  );
});

test('rejects missing identity and the wrong provider even with successful generation', () => {
  const facts = fixture();
  facts.evidence.attempts[0].reported = [];
  facts.attach();
  assert.throws(
    () => assertLiveModelResult(facts.report, selection),
    /requested provider and model/,
  );
  const wrongProvider = fixture();
  wrongProvider.evidence.provider = 'claude-code';
  wrongProvider.attach();
  assert.throws(
    () => assertLiveModelResult(wrongProvider.report, selection),
    /requested provider and model/,
  );
});
