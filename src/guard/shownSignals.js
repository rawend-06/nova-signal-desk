// De signalen zoals de gebruiker ze te zien krijgt: tijdens een verlieslimiet-pauze zonder koopsignalen.
// Het model zelf (opslag, track record, leren, nepgeld) blijft met de echte signalen werken.
export function shownSignals(repo, limits) {
  return {
    ...repo,
    forRun(runId) {
      const pause = limits.active();
      const list = repo.forRun(runId);
      if (!pause) return list;
      const latest = runId === repo.latestRunId();
      return list.map((s) => (latest || s.ts >= pause.since ? limits.mask(s, pause) : s));
    },
    history(coin, n) {
      const pause = limits.active();
      const list = repo.history(coin, n);
      return pause ? list.map((s, i) => (i === 0 || s.ts >= pause.since ? limits.mask(s, pause) : s)) : list;
    },
  };
}
