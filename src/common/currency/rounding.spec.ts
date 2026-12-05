import vectors from './rounding-vectors.json';
import { roundToStep, isOnStep, splitToStep } from './rounding';

describe('rounding', () => {
  it.each(vectors.roundToStep)(
    'roundToStep(%p, %p) === %p',
    (amount, step, expected) => {
      expect(roundToStep(amount, step)).toBe(expected);
    },
  );

  it.each(vectors.splitToStep)(
    'splitToStep(%p, %p, %p) === %p',
    (parts, total, step, expected) => {
      const result = splitToStep(
        parts as number[],
        total as number,
        step as number,
      );
      expect(result).toEqual(expected);
      const cents = result.reduce((s, p) => s + Math.round(p * 100), 0);
      expect(cents).toBe(Math.round((total as number) * 100));
    },
  );

  it('isOnStep is float safe', () => {
    expect(isOnStep(12.35, 0.05)).toBe(true);
    expect(isOnStep(12.32, 0.05)).toBe(false);
    expect(isOnStep(0.1 + 0.2, 0.05)).toBe(true); // 0.30000000000000004 is 30 cents, a multiple of 5
    expect(isOnStep(0.1 + 0.22, 0.05)).toBe(false);
    expect(isOnStep(0.15 + 0.2, 0.05)).toBe(true);
  });
});
