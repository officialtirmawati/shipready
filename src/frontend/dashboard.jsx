// ShipReady dashboard (Jira global page): score any version, load demo data.
import React, { useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { call } from './shared.jsx';

const bandAppearance = (band) =>
  band === 'Ready' ? 'success' : band === 'Caution' ? 'inprogress' : band === 'No data' ? 'default' : 'removed';

function ScoreView({ data }) {
  const b = data.breakdown;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={bandAppearance(data.band)} isBold>
          {data.score}/100 · {data.band}
        </Lozenge>
        <Text>
          {data.versionName} in {data.projectKey} · {b.completion.done}/{b.completion.total} done
        </Text>
      </Inline>
      <Stack space="space.050">
        <Text size="small">Completion {b.completion.points}/{b.completion.of}</Text>
        <Text size="small">Blockers {b.blockers.points}/{b.blockers.of} ({b.blockers.open} open)</Text>
        <Text size="small">Staleness {b.staleness.points}/{b.staleness.of} ({b.staleness.staleCount} stale &gt; {b.staleness.staleDays} days)</Text>
        <Text size="small">Owner load {b.ownerLoad.points}/{b.ownerLoad.of} ({b.ownerLoad.overloadedCount} overloaded)</Text>
        <Text size="small">Hygiene {b.hygiene.points}/{b.hygiene.of} ({b.hygiene.unhygienicCount} need owner/date)</Text>
      </Stack>
      {data.blockers?.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Open blockers</Heading>
          {data.blockers.map((x) => (
            <Text key={x.blockerKey} size="small">
              <Link href={x.blockerUrl} openNewTab>
                {x.blockerKey}
              </Link>{' '}
              {x.blockerSummary || ''} — blocks {x.blocksKey} ({x.blocksSummary})
              {x.blockerAssignee ? ` · owner ${x.blockerAssignee}` : ''}
            </Text>
          ))}
        </Stack>
      ) : null}
      {data.staleIssues?.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Stale issues</Heading>
          {data.staleIssues.map((i) => (
            <Text key={i.key} size="small">
              <Link href={i.url} openNewTab>
                {i.key}
              </Link>{' '}
              {i.summary} · quiet {i.daysQuiet} days
            </Text>
          ))}
        </Stack>
      ) : null}
      {data.overloadedOwners?.length ? (
        <Stack space="space.100">
          <Heading size="xsmall">Overloaded owners</Heading>
          {data.overloadedOwners.map((o) => (
            <Text key={o.accountId} size="small">
              {o.displayName} — {o.openAssigned} open items
              {o.teams?.length ? ` (${o.teams.join(', ')})` : ''}
            </Text>
          ))}
        </Stack>
      ) : null}
      {data.notes?.length ? <Text size="small">Note: {data.notes.join(' ')}</Text> : null}
    </Stack>
  );
}

function App() {
  const [projectKey, setProjectKey] = useState('');
  const [versionName, setVersionName] = useState('2.4');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [seeded, setSeeded] = useState(null);

  const check = async () => {
    setBusy(true);
    setError(null);
    setSeeded(null);
    try {
      const data = await call('getReleaseReadiness', { projectKey, versionName });
      if (data?.error) setError(data.error);
      else setResult(data);
    } catch (e) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  const seed = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await call('seedDemo', { projectKey });
      if (data?.error) setError(data.error);
      else setSeeded(data);
    } catch (e) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading size="medium">ShipReady — Release Readiness</Heading>
      <Text>Score any Jira version 0–100 from live context: completion, blockers, staleness, owner load, hygiene.</Text>

      <Box>
        <Stack space="space.100">
          <Textfield
            label="Project key"
            placeholder="e.g. PAY"
            value={projectKey}
            onChange={(e) => setProjectKey(e.target.value.toUpperCase())}
          />
          <Textfield label="Version" placeholder="e.g. 2.4" value={versionName} onChange={(e) => setVersionName(e.target.value)} />
          <Inline space="space.100">
            <Button appearance="primary" onClick={check} isDisabled={busy || !projectKey.trim() || !versionName.trim()}>
              Check readiness
            </Button>
            <Button appearance="subtle" onClick={seed} isDisabled={busy || !projectKey.trim()}>
              Load demo data (v2.4)
            </Button>
          </Inline>
        </Stack>
      </Box>

      {busy ? (
        <Inline space="space.100" alignBlock="center">
          <Spinner size="small" />
          <Text>Working…</Text>
        </Inline>
      ) : null}

      {error ? (
        <SectionMessage appearance="warning" title="Could not score that version">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {seeded ? (
        <SectionMessage appearance="success" title={`Demo data loaded: ${seeded.created.length} issues in ${seeded.projectKey} v2.4`}>
          <Text>Now press “Check readiness” with version 2.4.</Text>
        </SectionMessage>
      ) : null}

      {result && !error ? <ScoreView data={result} /> : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
