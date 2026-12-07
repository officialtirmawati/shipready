// ShipReady scoring — pure functions, no Forge imports, unit-tested in test/.
//
// Inputs per version (already normalised by index.js):
//   issue: { key, summary, status, statusCategory ('new'|'indeterminate'|'done'),
//            assignee: { accountId, displayName } | null, priority, updated (ISO),
//            duedate (ISO|null), url, links: [{ direction: 'inward'|'outward',
//            type, targetKey, targetStatusCategory }] }
//   ownerLoad: Map accountId -> { openAssigned: number, teams: string[] }
//
// Weights: completion 40, open blockers 25, staleness 15, owner overload 10,
// hygiene (unassigned / no due date) 10. Bands: >=85 Ready, 60-84 Caution,
// <60 Not ready.

export const STALE_DAYS = 14;
export const OVERLOAD_THRESHOLD = 10; // open items per person
export const WEIGHTS = { completion: 40, blockers: 25, staleness: 15, ownerLoad: 10, hygiene: 10 };

const isDone = (i) => i.statusCategory === 'done';
const daysSince = (iso, now) => (now - new Date(iso).getTime()) / 86400000;

// An open blocker = this issue is blocked by (inward "is blocked by") work that
// is not done, OR this issue blocks other open work. Counted once per link.
export function openBlockers(issues) {
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const found = new Map(); // targetKey -> { issueKey, summary, url, assignee }
  for (const issue of issues) {
    for (const link of issue.links || []) {
      if (link.direction === 'inward' && /block/i.test(link.type) && link.targetStatusCategory !== 'done') {
        found.set(link.targetKey, {
          blockerKey: link.targetKey,
          blockedKey: issue.key,
          blockedSummary: issue.summary,
          blockerUrl: issue.url,
        });
      }
    }
  }
  return [...found.values()].map((b) => ({
    ...b,
    blocker: byKey.get(b.blockerKey) || null,
  }));
}

export function scoreRelease({ issues, ownerLoad = new Map(), now = new Date() }) {
  const total = issues.length;
  const done = issues.filter(isDone);
  const open = issues.filter((i) => !isDone(i));

  // 1. Completion (40)
  const completionPts = total === 0 ? 0 : Math.round((done.length / total) * WEIGHTS.completion);

  // 2. Open blockers (25): -5 per open blocker, floor 0.
  const blockers = openBlockers(issues);
  const blockerPts = Math.max(0, WEIGHTS.blockers - 5 * blockers.length);

  // 3. Staleness (15): open issues untouched for > STALE_DAYS, -3 each, floor 0.
  const stale = open.filter((i) => i.updated && daysSince(i.updated, now) > STALE_DAYS);
  const stalePts = Math.max(0, WEIGHTS.staleness - 3 * stale.length);

  // 4. Owner overload (10): -5 per overloaded owner (open items > threshold).
  const overloaded = [];
  for (const [accountId, load] of ownerLoad) {
    if (load.openAssigned > OVERLOAD_THRESHOLD) {
      overloaded.push({ accountId, displayName: load.displayName || accountId, openAssigned: load.openAssigned, teams: load.teams || [] });
    }
  }
  const ownerPts = Math.max(0, WEIGHTS.ownerLoad - 5 * overloaded.length);

  // 5. Hygiene (10): open issues with no assignee or no due date, -2 each, floor 0.
  const unhygienic = open.filter((i) => !i.assignee || !i.duedate);
  const hygienePts = Math.max(0, WEIGHTS.hygiene - 2 * unhygienic.length);

  const score = completionPts + blockerPts + stalePts + ownerPts + hygienePts;
  const band = score >= 85 ? 'Ready' : score >= 60 ? 'Caution' : 'Not ready';

  return {
    score,
    band,
    breakdown: {
      completion: { points: completionPts, of: WEIGHTS.completion, done: done.length, total },
      blockers: { points: blockerPts, of: WEIGHTS.blockers, open: blockers.length },
      staleness: { points: stalePts, of: WEIGHTS.staleness, staleCount: stale.length, staleDays: STALE_DAYS },
      ownerLoad: { points: ownerPts, of: WEIGHTS.ownerLoad, overloadedCount: overloaded.length },
      hygiene: { points: hygienePts, of: WEIGHTS.hygiene, unhygienicCount: unhygienic.length },
    },
    counts: { total, done: done.length, open: open.length },
    blockers: blockers.map((b) => ({
      blockerKey: b.blockerKey,
      blockerSummary: b.blocker?.summary || null,
      blockerStatus: b.blocker?.status || null,
      blockerAssignee: b.blocker?.assignee?.displayName || null,
      blockerUrl: b.blocker?.url || b.blockerUrl,
      blocksKey: b.blockedKey,
      blocksSummary: b.blockedSummary,
    })),
    staleIssues: stale.map((i) => ({ key: i.key, summary: i.summary, status: i.status, daysQuiet: Math.floor(daysSince(i.updated, now)), url: i.url })),
    overloadedOwners: overloaded,
    unassigned: open.filter((i) => !i.assignee).map((i) => ({ key: i.key, summary: i.summary, url: i.url })),
    noDueDate: open.filter((i) => !i.duedate).map((i) => ({ key: i.key, summary: i.summary, url: i.url })),
  };
}
