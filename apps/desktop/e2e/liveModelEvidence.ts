import type { ChildProcess } from 'node:child_process';
import type { ElectronApplication } from '@playwright/test';

export interface ModelAttempt {
  provider: 'claude-code' | 'codex';
  requested: string | null;
  reported: string[];
  exitCode: number | null;
}

/** Observe the main process's original child launch. Keep only model IDs and the exit code. */
export async function observeModelAttempts(
  application: ElectronApplication,
): Promise<() => Promise<ModelAttempt[]>> {
  await application.evaluate(() => {
    const childProcess = process.getBuiltinModule('node:child_process');
    const prototype = childProcess.ChildProcess.prototype;
    const spawn: unknown = Reflect.get(prototype, 'spawn');
    if (typeof spawn !== 'function') throw new Error('Cannot observe CLI child launches');
    const key = Symbol.for('koma.e2e.modelAttempts');
    const attempts: ModelAttempt[] = [];
    Reflect.set(process, key, attempts);

    Reflect.set(
      prototype,
      'spawn',
      new Proxy(spawn, {
        apply(original, child: ChildProcess, args: unknown[]) {
          const options = args[0];
          const result: unknown = Reflect.apply(original, child, args);
          if (typeof options !== 'object' || options === null || !('args' in options))
            return result;
          const argv: unknown = options.args;
          if (!Array.isArray(argv)) return result;
          const flags = argv.filter((argument): argument is string => typeof argument === 'string');
          const provider =
            flags.includes('--json-schema') && flags.includes('--print')
              ? 'claude-code'
              : flags.includes('exec') && flags.includes('--output-last-message')
                ? 'codex'
                : null;
          if (provider === null) return result;
          const modelIndex = flags.indexOf('--model');
          const attempt: ModelAttempt = {
            provider,
            requested: modelIndex === -1 ? null : (flags[modelIndex + 1] ?? null),
            reported: [],
            exitCode: null,
          };
          attempts.push(attempt);
          child.once('close', (code) => {
            attempt.exitCode = code;
          });

          const stream = provider === 'claude-code' ? child.stdout : child.stderr;
          let partial = '';
          let inCodexBanner = true;
          stream?.on('data', (chunk: Buffer | string) => {
            const lines = (partial + chunk.toString()).split('\n');
            partial = (lines.pop() ?? '').slice(-128 * 1024);
            for (const line of lines) {
              let model: unknown;
              if (provider === 'codex') {
                if (line.trim() === 'user') inCodexBanner = false;
                if (!inCodexBanner) continue;
                model = /^model:\s*([^\s]+)\s*$/i.exec(line)?.[1];
              } else {
                try {
                  const event = JSON.parse(line) as {
                    type?: string;
                    subtype?: string;
                    model?: unknown;
                    message?: { model?: unknown };
                  } | null;
                  if (event?.type === 'system' && event.subtype === 'init') model = event.model;
                  if (event?.type === 'assistant') model = event.message?.model;
                } catch {
                  // Lines without a model identity do not contribute to evidence.
                }
              }
              if (
                typeof model === 'string' &&
                /^[A-Za-z0-9_.:[\]-]{1,120}$/.test(model) &&
                !attempt.reported.includes(model)
              ) {
                attempt.reported.push(model);
              }
            }
          });
          return result;
        },
      }),
    );
  });
  return () =>
    application.evaluate(() => {
      return Reflect.get(process, Symbol.for('koma.e2e.modelAttempts')) as ModelAttempt[];
    });
}
