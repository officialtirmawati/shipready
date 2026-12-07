// Shared frontend helpers for ShipReady panels (Forge React / @forge/react).
import { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

export async function call(name, payload) {
  return invoke(name, payload);
}

// Calls a backend resolver function and tracks loading / data / error.
// `deps` controls refetching; pass [] to fetch once on mount.
export function useResolver(name, payload, deps = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const reload = async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await invoke(name, payload);
      setState({ loading: false, data, error: null });
    } catch (e) {
      setState({ loading: false, data: null, error: e });
    }
  };
  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ...state, reload };
}
