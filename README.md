# ShipReady — Can we ship this version?

A Rovo agent, MCP server, and Jira dashboard that score release readiness
0–100 from live Jira + Teamwork Graph data — with evidence, not vibes.

Built for **Atlassian Codegeist 2026** (category: Apps for Software Teams;
bonus tracks: Rovo Agents, MCP Apps, Teamwork Graph).

## What it does

Ask "Can we ship version 2.4?" in Rovo Chat. ShipReady reads every issue in
the fix version and computes a 0–100 readiness score:

| Factor | Weight |
|---|---|
| Completion | 40 |
| Open blockers | 25 |
| Stale issues untouched > 14 days | 15 |
| Owner overload (Teamwork Graph) | 10 |
| Hygiene — unassigned / no due date | 10 |

Bands: ≥ 85 Ready, 60–84 Caution, < 60 Not ready. Every point lost cites the
exact issue keys and links behind it.

The same tools are exposed as an MCP server for IDEs, a Jira global-page
dashboard lists versions with scores, and an issue panel shows how the
current issue contributes. A seed action loads a 12-issue demo version so
judges see a full story in one click (demo v2.4 scores 52/100 · Not ready,
with a named blocker).

## Structure

- `manifest.yml` — Forge manifest: `rovo:agent` (5 actions), `rovo:mcp`
  (4 tools), `jira:globalPage` dashboard + `jira:issuePanel`, runtime
  nodejs22.x
- `src/index.js` — action handlers (shared by agent, dashboard, panel, MCP)
- `src/scoring.js` — pure, unit-tested scoring module (4/4 tests)
- `src/twg.js` — Teamwork Graph owner-load queries
- `src/frontend/` — dashboard, issue panel, shared UI (UI Kit / @forge/react)
- `prompts/agent.md` — Rovo agent instructions
- `test/scoring.test.js` — scoring unit tests

## Run tests

```bash
npm test
```

## Install (judges)

Install from the Forge sharing link on the Devpost submission page, then ask
Rovo "Can we ship version 2.4?" or open the ShipReady dashboard in Jira.

## License

MIT — see [LICENSE](LICENSE).
