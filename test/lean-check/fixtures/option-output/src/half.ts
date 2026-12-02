// Half of a non-negative amount in whole units; no amount for a negative one.
export const half = (n: number): { units: number } | null =>
  n < 0 ? null : { units: Math.floor(n / 2) };
