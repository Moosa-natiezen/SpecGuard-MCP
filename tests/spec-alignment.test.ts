import { describe, expect, it } from 'vitest';
import {
  EmptySpecError,
  hasScorableSpec,
  NO_SPECS_ERROR_CODE,
  NO_SPECS_MESSAGE,
  scoreImplementation,
} from '../src/backend/scoringEngine';
import type { AcceptanceCriterion, SpecContextBundle } from '../src/backend/types';

/**
 * Focused coverage for the 0-100% spec-alignment score and acceptance-criteria
 * evaluation. Bundles here carry only criteria unless a test says otherwise, so the
 * expected percentages follow the criteria-only renormalisation documented in
 * scoringEngine.ts (weights 50/35/15 are renormalised over available evidence).
 */

function criteriaBundle(criteria: AcceptanceCriterion[]): SpecContextBundle {
  return {
    issueKey: 'PAY-412',
    issue: {
      key: 'PAY-412',
      summary: 'Add retry handling to the payment sync',
      descriptionText: '',
      status: 'In Progress',
      issueType: 'Story',
      webLinks: [],
    },
    criteria,
    adrs: [],
    dependencies: [],
    warnings: [],
    fetchedAt: '2026-11-25T10:00:00.000Z',
    graphSource: 'teamwork-graph',
  };
}

function criterion(id: string, text: string, checkedInJira?: boolean): AcceptanceCriterion {
  return { id, text, source: 'description', checkedInJira };
}

describe('spec alignment scoring (0-100%)', () => {
  it('awards exactly 100% and ALIGNED when every criterion is satisfied', () => {
    const result = scoreImplementation(
      criteriaBundle([
        criterion('AC-1', 'Retry the sync on HTTP 429'),
        criterion('AC-2', 'Emit an audit log entry'),
      ]),
      {
        issueKey: 'PAY-412',
        implementationSummary:
          'Retry the sync on HTTP 429 with backoff. Emit an audit log entry for each attempt.',
      },
    );

    expect(result.score).toBe(100);
    expect(result.verdict).toBe('ALIGNED');
    expect(result.criteria.map((entry) => entry.status)).toEqual(['met', 'met']);
    expect(result.findings.some((finding) => finding.severity === 'blocker')).toBe(false);
  });

  it('weights a partially proven criterion at half credit (exact 50%)', () => {
    const result = scoreImplementation(
      criteriaBundle([
        criterion('AC-1', 'Retry the sync on HTTP 429'),
        criterion('AC-2', 'Emit an audit log entry'),
        criterion('AC-3', 'Document the runbook'),
      ]),
      {
        // AC-1 fully evidenced (4/4 tokens), AC-2 half evidenced (2/4), AC-3 unmet (0/2).
        issueKey: 'PAY-412',
        implementationSummary: 'Retry the sync on HTTP 429. Emit audit events.',
      },
    );

    expect(result.criteria.map((entry) => entry.status)).toEqual([
      'met',
      'partially_met',
      'not_met',
    ]);
    // (1 + 0.5 + 0) / 3 = 50%
    expect(result.score).toBe(50);
    expect(result.verdict).toBe('DRIFT_DETECTED');
    expect(result.findings.map((finding) => finding.source)).toContain('AC-3');
  });

  it('penalises an implementation that addresses none of the criteria (0%)', () => {
    const result = scoreImplementation(
      criteriaBundle([
        criterion('AC-1', 'Retry the sync on HTTP 429'),
        criterion('AC-2', 'Emit an audit log entry'),
      ]),
      {
        issueKey: 'PAY-412',
        implementationSummary: 'Refactored the dashboard layout.',
      },
    );

    expect(result.score).toBe(0);
    expect(result.verdict).toBe('BLOCKED_OR_VIOLATION');
    expect(result.criteria.every((entry) => entry.status === 'not_met')).toBe(true);
    expect(result.findings.filter((finding) => finding.severity === 'warning')).toHaveLength(2);
    expect(result.suggestions.join(' ')).toContain('AC-1');
  });

  it('credits a criterion already ticked in Jira without needing implementation evidence', () => {
    const result = scoreImplementation(
      criteriaBundle([criterion('AC-1', 'Validate refresh token rotation', true)]),
      { issueKey: 'PAY-412', implementationSummary: 'Unrelated cleanup.' },
    );

    expect(result.criteria[0]).toMatchObject({ id: 'AC-1', status: 'met' });
    expect(result.criteria[0].evidence).toContain('ticked in Jira');
    expect(result.score).toBe(100);
  });

  it('excludes an unusable criterion instead of letting it drag the score down', () => {
    const result = scoreImplementation(
      criteriaBundle([criterion('AC-1', 'Use it'), criterion('AC-2', 'Emit an audit log entry')]),
      { issueKey: 'PAY-412', implementationSummary: 'Emit an audit log entry.' },
    );

    expect(result.criteria[0].status).toBe('not_verifiable');
    expect(result.criteria[1].status).toBe('met');
    // Only AC-2 counts as evidence: 1/1 renormalises to 100%, not 50%.
    expect(result.score).toBe(100);
    expect(result.verdict).toBe('ALIGNED');
  });

  it('handles an empty or malformed spec without producing a misleading score', () => {
    expect(hasScorableSpec({ criteria: [], adrs: [] })).toBe(false);
    expect(
      hasScorableSpec({ criteria: [criterion('AC-1', 'Emit an audit log entry')], adrs: [] }),
    ).toBe(true);

    const result = scoreImplementation(criteriaBundle([]), {
      issueKey: 'PAY-412',
      implementationSummary: '',
    });

    expect(result.score).toBe(0);
    expect(result.verdict).toBe('BLOCKED_OR_VIOLATION');
    expect(
      result.findings.some(
        (finding) => finding.source === 'bundle' && finding.severity === 'blocker',
      ),
    ).toBe(true);

    const error = new EmptySpecError();
    expect(error).toBeInstanceOf(Error);
    expect(error.errorCode).toBe(NO_SPECS_ERROR_CODE);
    expect(error.message).toBe(NO_SPECS_MESSAGE);
  });
});
