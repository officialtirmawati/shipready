// Unit tests for ShipReady scoring (pure logic, no Forge imports).
import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreRelease, openBlockers } from '../src/scoring.js';

const NOW = new Date('2026-12-05T12:00:00Z');
const issue = (over) => ({
  key: 'X-1',
  summary: 'x',
  status: 'To Do',
  statusCategory: 'indeterminate',
  assignee: { accountId: 'u1', displayName: 'Ana' },
  priority: 'Medium',
  updated: '2026-12-04T10:00:00Z',
  duedate: '2026-12-10',
  url: 'https://example.atlassian.net/browse/X-1',
  links: [],
  ...over,
});

test('all-done version scores 100 / Ready', () => {
  const issues = [issue({ key: 'X-1', statusCategory: 'done', status: 'Done' }), issue({ key: 'X-2', statusCategory: 'done', status: 'Done' })];
  const r = scoreRelease({ issues, now: NOW });
  assert.equal(r.score, 100);
  assert.equal(r.band, 'Ready');
});

test('mixed version: blocker + stale + overload + hygiene cost points', () => {
  const issues = [
    issue({ key: 'A-1', statusCategory: 'done', status: 'Done' }),
    issue({
      key: 'B-2',
      status: 'In Progress',
      links: [{ direction: 'inward', type: 'is blocked by', targetKey: 'C-3', targetStatusCategory: 'indeterminate' }],
    }),
    issue({ key: 'C-3', status: 'To Do', updated: '2026-11-01T10:00:00Z', assignee: { accountId: 'u2', displayName: 'Ben' } }),
    issue({ key: 'D-4', status: 'To Do', assignee: null, duedate: null }),
  ];
  const ownerLoad = new Map([
    ['u1', { displayName: 'Ana', openAssigned: 2, teams: [] }],
    ['u2', { displayName: 'Ben', openAssigned: 12, teams: ['Platform'] }],
  ]);
  const r = scoreRelease({ issues, ownerLoad, now: NOW });
  // completion 10 (1/4 of 40) + blockers 20 + staleness 12 + owner 5 + hygiene 8 = 55
  assert.equal(r.score, 55);
  assert.equal(r.band, 'Not ready');
  assert.equal(r.blockers.length, 1);
  assert.equal(r.blockers[0].blockerKey, 'C-3');
  assert.equal(r.staleIssues.length, 1);
  assert.equal(r.overloadedOwners.length, 1);
  assert.equal(r.overloadedOwners[0].displayName, 'Ben');
});

test('a blocker that is already done does not count', () => {
  const issues = [
    issue({
      key: 'B-2',
      links: [{ direction: 'inward', type: 'is blocked by', targetKey: 'C-3', targetStatusCategory: 'done' }],
    }),
    issue({ key: 'C-3', statusCategory: 'done', status: 'Done' }),
  ];
  assert.equal(openBlockers(issues).length, 0);
});

test('empty version scores 60 (nothing done, nothing wrong) — action layer reports No data instead', () => {
  const r = scoreRelease({ issues: [], now: NOW });
  assert.equal(r.score, 60);
  assert.equal(r.counts.total, 0);
});
