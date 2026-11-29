import { createSeededIdGenerator, type KomaProject } from '@koma-motion/core';
import { buildKoma, buildPresentation, buildProject, buildShape } from '@koma-motion/core/testing';
import * as motionEngine from '@koma-motion/motion-engine';
import { describe, expect, it, vi } from 'vitest';
import { collectHealthIssues } from './projectHealth';

const shape = buildShape({ id: 'shape-1', persistentId: 'shape' });
const presentation = motionEngine.syncTransitions(
  buildPresentation({
    komas: [
      buildKoma({ id: 'first', elements: [shape] }),
      buildKoma({
        id: 'second',
        elements: [{ ...shape, id: 'shape-2', position: { x: 300, y: 100 } }],
      }),
    ],
    transitions: [],
  }),
  createSeededIdGenerator('health'),
).presentation;
const transition = presentation.transitions[0];
if (!transition) throw new Error('Expected transition');

describe('project motion health', () => {
  it('reuses validation for unchanged adjacent Komas and detects new motion problems', () => {
    const deck = motionEngine.syncTransitions(
      {
        ...presentation,
        komas: [...presentation.komas, buildKoma({ id: 'third' }), buildKoma({ id: 'fourth' })],
        transitions: [],
      },
      createSeededIdGenerator('health-reuse'),
    ).presentation;
    const project = buildProject({ presentation: deck });
    const [first, second, third, fourth] = project.presentation.komas;
    const [element] = second?.elements ?? [];
    if (!first || !second || !third || !fourth || !element) throw new Error('Expected all Komas');
    const validate = vi.spyOn(motionEngine, 'validateTransition');
    try {
      expect(collectHealthIssues(project, [], null)).toEqual([]);
      expect(validate).toHaveBeenCalledTimes(3);

      validate.mockClear();
      expect(collectHealthIssues({ ...project, name: 'Renamed' }, [], null)).toEqual([]);
      expect(validate).not.toHaveBeenCalled();

      const edited = {
        ...project,
        presentation: {
          ...project.presentation,
          komas: [
            first,
            { ...second, elements: [{ ...element, position: { x: 400, y: 100 } }] },
            third,
            fourth,
          ],
        },
      };
      expect(collectHealthIssues(edited, [], null)).toEqual(
        expect.arrayContaining([expect.objectContaining({ severity: 'blocked' })]),
      );
      expect(validate).toHaveBeenCalledTimes(2);

      const reordered = {
        ...project,
        presentation: { ...project.presentation, komas: [first, third, second, fourth] },
      };
      const reorderedIssues = collectHealthIssues(reordered, [], null);
      expect(
        reorderedIssues.some(
          ({ severity, message }) =>
            severity === 'blocked' && message.includes('do not follow one another'),
        ),
      ).toBe(true);
      expect(collectHealthIssues(project, [], null)).toEqual([]);
    } finally {
      validate.mockRestore();
    }
  });

  it('does not call a skipped future effect blocking when other motion can play', () => {
    const project: KomaProject = {
      ...buildProject(),
      presentation: {
        ...presentation,
        transitions: [
          {
            ...transition,
            elementTransitions: [
              {
                persistentId: 'shape',
                // Exercise the renderer's defensive path for a future runtime value.
                // @ts-expect-error The current file schema rejects future operations.
                operation: 'morph',
                from: { elementId: 'shape-1' },
                to: { elementId: 'shape-2' },
              },
            ],
          },
        ],
      },
    };
    const issues = collectHealthIssues(project, [], null);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'info' });
    expect(issues[0]?.message).toContain('supported motion can still play');
  });

  it('still marks invalid references as blocking', () => {
    const project: KomaProject = {
      ...buildProject(),
      presentation: {
        ...presentation,
        transitions: [
          {
            ...transition,
            elementTransitions: [
              {
                persistentId: 'shape',
                operation: 'move',
                from: { elementId: 'missing' },
                to: { elementId: 'shape-2' },
              },
            ],
          },
        ],
      },
    };
    const issues = collectHealthIssues(project, [], null);
    expect(
      issues.some(
        (issue) =>
          issue.severity === 'blocked' && issue.message.includes('Interpolation is blocked'),
      ),
    ).toBe(true);
  });
});
