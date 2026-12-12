function specsIn(suite) {
  return [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specsIn)];
}

/** A zero Playwright exit alone allows skipped tests. Require one verified attempt. */
export function assertLiveModelResult(report, { provider, model }) {
  const specs = (report.suites ?? []).flatMap(specsIn);
  const tests = specs.flatMap((spec) => spec.tests ?? []);
  const result = tests[0]?.results?.[0];
  if (
    tests.length !== 1 ||
    tests[0].status !== 'expected' ||
    tests[0].results.length !== 1 ||
    result?.status !== 'passed' ||
    result.retry !== 0
  ) {
    throw new Error('Playwright did not report exactly one first-attempt pass');
  }

  const attachments = result.attachments.filter((item) => item.name === 'model-verification');
  const attachment = attachments[0];
  if (attachments.length !== 1 || typeof attachment.body !== 'string') {
    throw new Error('The passing test did not attach its model verification');
  }
  const evidence = JSON.parse(Buffer.from(attachment.body, 'base64').toString('utf8'));
  const attempts = evidence.attempts;
  if (
    evidence.outcome !== 'passed' ||
    evidence.phase !== 'complete' ||
    evidence.generationStatus !== 'succeeded' ||
    evidence.provider !== provider ||
    evidence.model !== model ||
    !Array.isArray(attempts) ||
    attempts.length === 0 ||
    !attempts.every(
      (attempt) =>
        attempt.provider === provider &&
        attempt.requested === model &&
        Array.isArray(attempt.reported) &&
        attempt.reported.every((reported) => reported === model),
    ) ||
    attempts.at(-1).exitCode !== 0 ||
    !attempts.at(-1).reported.includes(model)
  ) {
    throw new Error(
      'The passing test lacks successful evidence for the requested provider and model',
    );
  }
}
