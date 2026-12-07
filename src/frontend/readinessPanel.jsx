// ShipReady issue panel: this issue's version, scored.
import React from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { useResolver } from './shared.jsx';

const bandAppearance = (band) =>
  band === 'Ready' ? 'success' : band === 'Caution' ? 'inprogress' : band === 'No data' ? 'default' : 'removed';

function App() {
  const { loading, data, error, reload } = useResolver('getIssueReadiness', {}, []);

  if (loading && !data) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Scoring this issue's release…</Text>
      </Inline>
    );
  }
  if (error) {
    return (
      <SectionMessage appearance="warning" title="ShipReady could not score this issue">
        <Text>{String(error?.message || error)}</Text>
        <Button appearance="subtle" onClick={reload}>
          Retry
        </Button>
      </SectionMessage>
    );
  }
  if (data?.error) {
    return (
      <Stack space="space.100">
        <Text>{data.error}</Text>
        <Button appearance="subtle" onClick={reload}>
          Refresh
        </Button>
      </Stack>
    );
  }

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
        <Text size="small">Staleness {b.staleness.points}/{b.staleness.of} ({b.staleness.staleCount} stale)</Text>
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
              {x.blockerSummary || ''} blocks {x.blocksKey}
            </Text>
          ))}
        </Stack>
      ) : (
        <SectionMessage appearance="success" title="No open blockers">
          <Text>Nothing in this version is blocked by unfinished work.</Text>
        </SectionMessage>
      )}

      {data.notes?.length ? (
        <Text size="small">Note: {data.notes.join(' ')}</Text>
      ) : null}

      <Inline space="space.100">
        <Button appearance="subtle" onClick={reload} isDisabled={loading}>
          Refresh
        </Button>
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
