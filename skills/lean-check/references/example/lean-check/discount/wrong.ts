// Wrong versions of discountCents: each changes one behaviour. lean-check compare must tell each one from the model.
export const wrong: Record<string, (priceCents: number, percent: number, capCents: number) => number> = {
  "no-cap": (priceCents, percent) => (priceCents <= 0 || percent <= 0 ? 0 : Math.floor((priceCents * percent + 50) / 100)),
  "round-down": (priceCents, percent, capCents) => {
    if (priceCents <= 0 || percent <= 0) return 0;
    const raw = Math.floor((priceCents * percent) / 100);
    return raw > capCents ? capCents : raw;
  },
  "cap-off-by-one": (priceCents, percent, capCents) => {
    if (priceCents <= 0 || percent <= 0) return 0;
    const raw = Math.floor((priceCents * percent + 50) / 100);
    return raw >= capCents ? capCents - 1 : raw;
  },
};
