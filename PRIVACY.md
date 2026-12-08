# Privacy Policy — ShipReady

Last updated: 8 December 2026.

ShipReady is a Forge app for Jira (built for Atlassian Codegeist 2026) that
scores release readiness 0–100 for a Jira version.

## What data the app processes

When you ask ShipReady for a readiness score (via the Rovo agent, the MCP
server, the Jira dashboard, or the issue panel), the app reads the following
from your own Jira site and the Teamwork Graph, only for the project and
version you ask about:

- Issue keys, summaries, statuses, priorities, assignees, and due dates.
- Blocker links between issues.
- Teamwork Graph signals about issue owners, their teams, and goals
  (used only to measure owner overload).

## What the app does NOT do

- **ShipReady does not store personal data.** There is no database, no
  key-value store, and no log of user data in the app. Scores are computed
  in memory at request time and are not persisted.
- The app does not collect, sell, or share personal data with any third
  party. No data leaves Atlassian Cloud; the app does not call any
  external service.
- The app sets no cookies and runs no tracking or analytics.
- The "Load demo release data" action creates demo Jira issues only when
  you explicitly ask for it.

## Contact

Questions about this policy: official.tirmawati@gmail.com.
