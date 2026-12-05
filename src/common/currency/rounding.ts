/** Convert an amount to integer cents, half away from zero, tolerant of float noise (12.325 * 100 = 1232.4999...). */
function toCents(amount: number): number {
  const abs = Math.abs(amount) * 100;
  const rounded = Math.round(Number(abs.toPrecision(12)));
  return amount < 0 ? -rounded : rounded;
}

/** Round to the nearest step (e.g. 0.05), half away from zero. Result has at most 2 decimals. */
export function roundToStep(amount: number, step: number): number {
  const stepCents = toCents(step);
  const cents = toCents(amount);
  const steps = Math.round(Math.abs(cents) / stepCents);
  const result = steps * stepCents;
  return (cents < 0 ? -result : result) / 100 || 0;
}

/** True when the amount is an exact multiple of the step (integer-cents check). */
export function isOnStep(amount: number, step: number): boolean {
  return toCents(amount) % toCents(step) === 0;
}

/**
 * Round each part to the step except the last, which takes total - sum(others)
 * so that the parts always add up to the total.
 */
export function splitToStep(
  parts: number[],
  total: number,
  step: number,
): number[] {
  const result: number[] = [];
  let usedCents = 0;
  for (let i = 0; i < parts.length - 1; i++) {
    const rounded = roundToStep(parts[i], step);
    result.push(rounded);
    usedCents += toCents(rounded);
  }
  if (parts.length > 0) {
    result.push((toCents(total) - usedCents) / 100);
  }
  return result;
}
