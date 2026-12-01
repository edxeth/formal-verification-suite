// Shop pricing helpers.

/** The discount in cents: percent of the price, rounded half up, never more than the cap. */
export function discountCents(priceCents: number, percent: number, capCents: number): number {
  if (priceCents <= 0 || percent <= 0) {
    return 0;
  }
  const raw = Math.floor((priceCents * percent + 50) / 100);
  return raw > capCents ? capCents : raw;
}
