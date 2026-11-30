// Kleine statistiek in pure JS voor de leer-job (geen ML-bibliotheken).
//
// We meten "hoe voorspellend" iets is met een RANGCORRELATIE (Spearman, eventueel gewogen):
// hoe goed volgt de volgorde van de rendementen de volgorde van de factor? +1 = perfect, 0 = niets,
// −1 = precies omgekeerd. Rangen in plaats van ruwe getallen, zodat één meme coin met +300 % niet
// alles bepaalt.

/** Rangen (1…n), gelijke waarden krijgen het gemiddelde van hun rangen. */
export function ranks(values) {
  const idx = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(values.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k][1]] = r;
    i = j + 1;
  }
  return out;
}

/** Gewogen Pearson-correlatie; null als een van beide reeksen geen variatie heeft. */
export function weightedCorrelation(xs, ys, ws = null) {
  const n = xs.length;
  if (n < 3 || ys.length !== n) return null;
  const w = ws ?? new Array(n).fill(1);
  const W = w.reduce((s, v) => s + v, 0);
  if (!(W > 0)) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += w[i] * xs[i];
    my += w[i] * ys[i];
  }
  mx /= W;
  my /= W;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += w[i] * dx * dy;
    sxx += w[i] * dx * dx;
    syy += w[i] * dy * dy;
  }
  if (sxx <= 1e-12 || syy <= 1e-12) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/** (Gewogen) rangcorrelatie. */
export function rankCorrelation(xs, ys, ws = null) {
  if (xs.length < 3) return null;
  return weightedCorrelation(ranks(xs), ranks(ys), ws);
}

/** t-waarde van een correlatie r bij (effectief) n waarnemingen: hoe ver van "toeval"? */
export function tStat(r, n) {
  if (r == null || n <= 2) return 0;
  const r2 = Math.min(r * r, 0.9999);
  return r * Math.sqrt((n - 2) / (1 - r2));
}

export const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
