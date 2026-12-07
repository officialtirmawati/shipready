// ShipReady — Rovo actions + UI resolver (Forge backend).
import api, { route } from '@forge/api';
import { scoreRelease, STALE_DAYS } from './scoring.js';
import { twgAll, Q, userAri } from './twg.js';

const log = (event, data) => console.log(JSON.stringify({ shipready: event, ...data }));
const DONE_RE = /^(done|closed|resolved)$/i;

// Rovo puts the person chatting in payload.context.accountId.
const askerOf = (payload) => payload?.context?.accountId || null;
const siteBaseOf = (selfUrl) => (selfUrl || '').split('/rest/api/')[0] || null;

// NOTE: `route` is a tagged template — the path must be written literally with
// one interpolation per segment. NEVER pass a whole path string as a single
// interpolation (`route`${path}``): route rejects it as path manipulation
// because the string contains `/`, and that one throw kills every function in
// this file (Rovo actions included). So these helpers take a Route object.
async function jiraGet(routeObj) {
  const res = await api.asUser().requestJira(routeObj);
  return res;
}
async function jiraPost(routeObj, body) {
  const res = await api.asUser().requestJira(routeObj, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res;
}

// Project keys are [A-Z0-9]+; anything else would make `route` throw.
const validKey = (k) => /^[A-Z0-9]+$/.test(k || '');

// Resolve a name or email to one Jira user, as the person asking.
async function findPerson(text) {
  const res = await api.asUser().requestJira(route`/rest/api/3/user/search?query=${text}&maxResults=5`);
  if (!res.ok) return { error: `user search failed (${res.status})` };
  const users = (await res.json()).filter((u) => u.accountType === 'atlassian' && u.active);
  if (users.length === 0) return { error: `no active person matches "${text}"` };
  if (users.length > 1) {
    return { error: `"${text}" matches ${users.length} people: ${users.map((u) => u.displayName).join(', ')}. Ask which one.` };
  }
  return { accountId: users[0].accountId, name: users[0].displayName };
}

async function personName(accountId) {
  const res = await api.asUser().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
  return res.ok ? (await res.json()).displayName : accountId;
}

function normaliseIssue(raw, base) {
  const f = raw.fields || {};
  const links = [];
  // Jira link semantics (easy to get backwards): an entry with `outwardIssue`
  // means THIS issue is on the inward side of the link, i.e. it is blocked by
  // the outward issue — so in scoring terms that is direction 'inward' with
  // the inward label ("is blocked by"). Conversely an entry with `inwardIssue`
  // means this issue blocks the other one (direction 'outward', label "blocks").
  for (const l of f.issuelinks || []) {
    const inward = l.inwardIssue;
    const outward = l.outwardIssue;
    if (inward) {
      links.push({
        direction: 'outward',
        type: l.type?.outward || l.type?.name || 'relates to',
        targetKey: inward.key,
        targetStatusCategory: inward.fields?.status?.statusCategory?.key || 'indeterminate',
      });
    }
    if (outward) {
      links.push({
        direction: 'inward',
        type: l.type?.inward || l.type?.name || 'relates to',
        targetKey: outward.key,
        targetStatusCategory: outward.fields?.status?.statusCategory?.key || 'indeterminate',
      });
    }
  }
  return {
    key: raw.key,
    summary: f.summary || '',
    status: f.status?.name || null,
    statusCategory: f.status?.statusCategory?.key || 'indeterminate',
    assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName } : null,
    priority: f.priority?.name || null,
    updated: f.updated || null,
    duedate: f.duedate || null,
    fixVersions: (f.fixVersions || []).map((v) => v.name),
    url: base ? `${base}/browse/${raw.key}` : null,
    links,
  };
}

// Fetch every issue in a fix version (JQL), normalised for scoring.
// NOTE: /rest/api/3/search/jql does NOT accept startAt — it paginates with
// nextPageToken (startAt yields HTTP 400 "Invalid request payload").
async function fetchVersionIssues(projectKey, versionName) {
  const jql = `project = ${projectKey} AND fixVersion = "${versionName.replace(/"/g, '\\"')}" ORDER BY updated ASC`;
  const fields = ['summary', 'status', 'assignee', 'priority', 'updated', 'duedate', 'fixVersions', 'issuelinks'];
  let nextPageToken = null;
  const issues = [];
  let base = null;
  let total = 0;
  for (let page = 0; page < 5; page++) {
    const body = { jql, fields, maxResults: 100 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await jiraPost(route`/rest/api/3/search/jql`, body);
    if (!res.ok) {
      let detail = '';
      try { detail = `: ${JSON.stringify(await res.json()).slice(0, 200)}`; } catch { /* ignore */ }
      return { error: `Jira search failed (${res.status})${detail}` };
    }
    const json = await res.json();
    if (json.errorMessages || json.error) {
      return { error: `Jira search failed: ${(json.errorMessages || [json.error]).join('; ')}` };
    }
    total = json.total || total;
    if (!base && json.issues?.[0]?.self) base = siteBaseOf(json.issues[0].self);
    for (const raw of json.issues || []) issues.push(normaliseIssue(raw, base));
    nextPageToken = json.nextPageToken || null;
    if (!nextPageToken || (json.issues || []).length === 0) break;
  }
  return { issues, total, base };
}

// Owner load from Teamwork Graph: open assigned items + teams per assignee.
// Capped at 6 owners to bound latency; notes say when capped.
async function ownerLoadFor(accountIds, notes) {
  const load = new Map();
  const capped = accountIds.slice(0, 6);
  if (accountIds.length > capped.length) notes.push(`owner load checked for the first ${capped.length} of ${accountIds.length} assignees`);
  await Promise.all(
    capped.map(async (accountId) => {
      const [work, teams] = await Promise.all([
        twgAll('assignedWork', Q.assignedWork, { userId: userAri(accountId) }, 'atlassianUserAssignedJiraWorkItems'),
        twgAll('userTeams', Q.userTeams, { userId: userAri(accountId) }, 'atlassianUserInTeams'),
      ]);
      if (!work.ok) notes.push(`assigned work could not be read for ${accountId}: ${work.error}`);
      if (!teams.ok) notes.push(`teams could not be read for ${accountId}: ${teams.error}`);
      const open = (work.nodes || []).filter((w) => w.status?.name && !DONE_RE.test(w.status.name));
      load.set(accountId, {
        displayName: await personName(accountId),
        openAssigned: open.length,
        teams: (teams.nodes || []).map((t) => t.displayName),
      });
    }),
  );
  return load;
}

async function versionExists(projectKey, versionName) {
  const res = await jiraGet(route`/rest/api/3/project/${projectKey}/version`);
  if (!res.ok) return { error: `could not list versions for ${projectKey} (${res.status})` };
  const data = await res.json();
  // The versions endpoint is paginated: { values: [...] }, not a bare array
  // (verified against the live API 5 Dec 22:15 WIB) — handle both shapes.
  const versions = Array.isArray(data) ? data : data.values || [];
  return { found: versions.some((v) => v.name === versionName), versions: versions.map((v) => v.name) };
}

// Action 1: score a version 0-100.
export async function getReleaseReadiness(payload) {
  const t0 = Date.now();
  const notes = [];
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  const versionName = String(payload?.versionName || '').trim();
  if (!projectKey || !versionName) return { error: 'Give me a project key and a version name, e.g. project PAY, version 2.4.' };
  if (!validKey(projectKey)) return { error: `"${projectKey}" is not a valid project key — keys are letters and numbers only, e.g. PAY.` };
  const check = await versionExists(projectKey, versionName);
  if (check.error) return { error: check.error };
  if (!check.found) return { error: `Version "${versionName}" does not exist in project ${projectKey}. Versions I can see: ${check.versions.join(', ') || 'none'}.` };
  const fetched = await fetchVersionIssues(projectKey, versionName);
  if (fetched.error) return { error: fetched.error };
  if (fetched.issues.length === 0) {
    return { projectKey, versionName, score: null, band: 'No data', notes: [`Version "${versionName}" has no issues yet, so there is nothing to score.`] };
  }
  const assignees = [...new Set(fetched.issues.map((i) => i.assignee?.accountId).filter(Boolean))];
  const load = await ownerLoadFor(assignees, notes);
  const result = scoreRelease({ issues: fetched.issues, ownerLoad: load });
  log('get-release-readiness', { ms: Date.now() - t0, projectKey, versionName, issues: fetched.issues.length, score: result.score });
  return { projectKey, versionName, ...result, notes, generatedAt: new Date().toISOString() };
}

// Action 2: open blockers on a version.
export async function listBlockers(payload) {
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  const versionName = String(payload?.versionName || '').trim();
  if (!projectKey || !versionName) return { error: 'Give me a project key and a version name, e.g. project PAY, version 2.4.' };
  if (!validKey(projectKey)) return { error: `"${projectKey}" is not a valid project key — keys are letters and numbers only, e.g. PAY.` };
  const fetched = await fetchVersionIssues(projectKey, versionName);
  if (fetched.error) return { error: fetched.error };
  const { blockers } = scoreRelease({ issues: fetched.issues, ownerLoad: new Map() });
  return { projectKey, versionName, openBlockers: blockers.length, blockers, notes: [] };
}

// Action 3: one person's workload from Teamwork Graph.
export async function getOwnerLoad(payload) {
  const notes = [];
  const asked = String(payload?.person || '').trim();
  let person;
  if (asked) {
    person = await findPerson(asked);
    if (person.error) return { error: person.error };
  } else {
    const id = askerOf(payload);
    if (!id) return { error: 'I could not tell who is asking. Give me a name.' };
    person = { accountId: id, name: await personName(id) };
  }
  const [work, teams] = await Promise.all([
    twgAll('assignedWork', Q.assignedWork, { userId: userAri(person.accountId) }, 'atlassianUserAssignedJiraWorkItems'),
    twgAll('userTeams', Q.userTeams, { userId: userAri(person.accountId) }, 'atlassianUserInTeams'),
  ]);
  if (!work.ok) notes.push(`assigned work could not be read: ${work.error}`);
  if (!teams.ok) notes.push(`teams could not be read: ${teams.error}`);
  const items = (work.nodes || []).map((n) => ({ key: n.key, summary: n.summary, status: n.status?.name || null, webUrl: n.webUrl }));
  const open = items.filter((w) => w.status && !DONE_RE.test(w.status));
  return {
    person: person.name,
    teams: (teams.nodes || []).map((t) => t.displayName),
    assignedOpen: open,
    assignedDoneCount: items.length - open.length,
    overloaded: open.length > 10,
    notes,
  };
}

// Action 4: counts for a version.
export async function getVersionSummary(payload) {
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  const versionName = String(payload?.versionName || '').trim();
  if (!projectKey || !versionName) return { error: 'Give me a project key and a version name, e.g. project PAY, version 2.4.' };
  if (!validKey(projectKey)) return { error: `"${projectKey}" is not a valid project key — keys are letters and numbers only, e.g. PAY.` };
  const fetched = await fetchVersionIssues(projectKey, versionName);
  if (fetched.error) return { error: fetched.error };
  const byStatus = {};
  const byPriority = {};
  for (const i of fetched.issues) {
    byStatus[i.status || 'Unknown'] = (byStatus[i.status || 'Unknown'] || 0) + 1;
    byPriority[i.priority || 'Unknown'] = (byPriority[i.priority || 'Unknown'] || 0) + 1;
  }
  const open = fetched.issues.filter((i) => i.statusCategory !== 'done');
  const oldest = [...open].sort((a, b) => new Date(a.updated) - new Date(b.updated)).slice(0, 5);
  return {
    projectKey,
    versionName,
    total: fetched.issues.length,
    done: fetched.issues.length - open.length,
    open: open.length,
    byStatus,
    byPriority,
    oldestOpen: oldest.map((i) => ({ key: i.key, summary: i.summary, status: i.status, updated: i.updated, url: i.url })),
    staleDays: STALE_DAYS,
  };
}

// Action 5 (demo only): seed version 2.4 with 12 sample issues.
const DEMO_ISSUES = [
  ['Ship checkout v2.4', 'Task', 'Highest', 'Done'],
  ['Add Apple Pay button', 'Task', 'High', 'Done'],
  ['Fix tax rounding on refunds', 'Bug', 'Highest', 'In Progress'],
  ['Migrate payment tokens', 'Task', 'High', 'In Progress'],
  ['Update fraud rules', 'Task', 'Medium', 'In Progress'],
  ['Refund webhook retries', 'Bug', 'High', 'In Progress'],
  ['Load-test checkout at 2x peak', 'Task', 'Medium', 'To Do'],
  ['Write runbook for payout failures', 'Task', 'Low', 'To Do'],
  ['Localise error messages (id-ID)', 'Task', 'Low', 'To Do'],
  ['Remove legacy card form', 'Task', 'Medium', 'To Do'],
  ['Audit PCI logging', 'Task', 'High', 'To Do'],
  ['Document rollback procedure', 'Task', 'Low', 'To Do'],
];

export async function seedDemoData(payload) {
  const projectKey = String(payload?.projectKey || '').trim().toUpperCase();
  if (!projectKey) return { error: 'Give me a project key to seed, e.g. PAY.' };
  if (!validKey(projectKey)) return { error: `"${projectKey}" is not a valid project key — keys are letters and numbers only, e.g. PAY.` };
  const notes = [];
  const projRes = await jiraGet(route`/rest/api/3/project/${projectKey}`);
  if (!projRes.ok) return { error: `Project ${projectKey} not found or not visible (${projRes.status}).` };
  const project = await projRes.json();
  const verRes = await jiraPost(route`/rest/api/3/version`, { name: '2.4', projectId: project.id });
  if (!verRes.ok && verRes.status !== 400) return { error: `Could not create version 2.4 (${verRes.status}).` };
  if (verRes.status === 400) notes.push('Version 2.4 already exists; adding issues to it.');
  const created = [];
  for (const [summary, type, priority, targetStatus] of DEMO_ISSUES) {
    let res = await jiraPost(route`/rest/api/3/issue`, {
      fields: {
        project: { key: projectKey },
        summary,
        issuetype: { name: type },
        priority: { name: priority },
        fixVersions: [{ name: '2.4' }],
      },
    });
    // Team-managed projects have no "Bug" issue type — retry those as Task.
    if (!res.ok && type === 'Bug') {
      const err = await res.json().catch(() => ({}));
      if (err.errors?.issuetype) {
        notes.push(`"${summary}": no Bug type in this project, created as Task instead.`);
        res = await jiraPost(route`/rest/api/3/issue`, {
          fields: {
            project: { key: projectKey },
            summary,
            issuetype: { name: 'Task' },
            priority: { name: priority },
            fixVersions: [{ name: '2.4' }],
          },
        });
      }
    }
    if (!res.ok) {
      notes.push(`could not create "${summary}" (${res.status})`);
      continue;
    }
    const issue = await res.json();
    created.push({ key: issue.key, summary, targetStatus });
    // Best-effort: move the issue toward its demo status via transitions.
    try {
      const trRes = await jiraGet(route`/rest/api/3/issue/${issue.key}/transitions`);
      if (trRes.ok) {
        const transitions = (await trRes.json()).transitions || [];
        const want = targetStatus === 'Done' ? /done/i : targetStatus === 'In Progress' ? /in progress/i : null;
        const match = want ? transitions.find((t) => want.test(t.to?.name || '') || want.test(t.name || '')) : null;
        if (match) {
          await jiraPost(route`/rest/api/3/issue/${issue.key}/transitions`, { transition: { id: match.id } });
        }
      }
    } catch {
      notes.push(`could not transition ${issue.key} to ${targetStatus}`);
    }
  }
  // Link one blocker: "Fix tax rounding" is blocked by "Migrate payment tokens".
  try {
    const blocker = created.find((c) => c.summary === 'Migrate payment tokens');
    const blocked = created.find((c) => c.summary === 'Fix tax rounding on refunds');
    if (blocker && blocked) {
      await jiraPost(route`/rest/api/3/issueLink`, {
        type: { name: 'Blocks' },
        inwardIssue: { key: blocked.key },
        outwardIssue: { key: blocker.key },
      });
    }
  } catch {
    notes.push('could not create the demo blocker link');
  }
  return { projectKey, versionName: '2.4', created: created.map((c) => c.key), notes };
}

// --------------------------------------------------------------- UI resolver
// NOTE: do NOT use `import Resolver from '@forge/resolver'` + `new Resolver()`:
// Forge's bundler turns that default import into the bare CJS namespace object,
// so module load fails with "resolver_out_namespaceObject is not a constructor"
// and EVERY function in this file (Rovo actions included) dies with it.
// The named `makeResolver` import works (verified in the built bundle).
import { makeResolver } from '@forge/resolver';

async function getIssueReadiness(req) {
  const issueKey = req.context?.extension?.issue?.key || req.payload?.issueKey || '';
  if (!issueKey) return { error: 'Open this panel on a Jira issue.' };
  // Path-mode `route` interpolation throws on `/`, `\`, `?`, `#`, `..` — a
  // malformed key must become a friendly error, never a 500.
  if (!/^[A-Z][A-Z0-9]*-\d+$/i.test(issueKey)) return { error: `"${issueKey}" does not look like a Jira issue key.` };
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,fixVersions,project`);
  if (!res.ok) return { error: `Could not read ${issueKey} (${res.status}).` };
  const issue = await res.json();
  const versions = (issue.fields?.fixVersions || []).map((v) => v.name);
  if (versions.length === 0) return { issueKey, error: `${issueKey} has no fix version, so there is no release to score.` };
  const projectKey = issue.fields?.project?.key || '';
  const result = await getReleaseReadiness({ projectKey, versionName: versions[0] });
  return { issueKey, ...result };
}

export const handler = makeResolver({
  getIssueReadiness,
  getReleaseReadiness: async (req) => getReleaseReadiness(req.payload || {}),
  seedDemo: async (req) => seedDemoData(req.payload || {}),
});
