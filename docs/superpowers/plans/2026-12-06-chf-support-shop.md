# CHF Support — Online Shop Implementation Plan (4 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The public shop shows prices in the organization's currency the way that currency is written, shows the same 0.05-rounded total the API charges for CHF (with a `Rundung` line), and can show a TWINT badge for Swiss organizations.

**Architecture:** The shop gets the currency descriptor and organization country from the public shop endpoint (already shipped in the API). Two small pure modules — money formatting and rounding — are ported from the API with shared test vectors; pages use them instead of the hardcoded `Intl('de-DE')`. The TWINT badge is behind a build-time switch until SumUp Online is confirmed to offer TWINT.

**Tech Stack:** Next 16, React 19, TypeScript 5.9, zustand, @tanstack/react-query, pnpm. No test runner today — this plan adds Vitest for the pure modules only.

**Spec:** `openeos-api/docs/superpowers/specs/2026-12-05-chf-support-design.md` §1 (format), §3 (rounding), §6a (shop, TWINT badge). API contract (branch `docs/chf-support-design`, `150796d`+): `GET /public/shop/:eventId` returns `currency` (code), `currencyDefinition` `{ code, minorUnits, symbol, short, ascii, roundingStep, format: { decimalSeparator, groupSeparator, symbolFirst } }`, `organizationCountry` (ISO or null). Reference implementations: `openeos-api/src/common/currency/format-money.ts`, `rounding.ts`, `rounding-vectors.json`.

**Repo:** `/home/joschi/git/github.com/OpenEOS-Project/openeos-shop`. Feature branch; never push to main.

## Global Constraints

- Customer-facing format comes from the descriptor: EUR `1.234,50 €`, CHF `CHF 1'234.50`; negative: minus on the number.
- Older API without `currencyDefinition`: fall back to today's `Intl.NumberFormat('de-DE', {style:'currency', currency})` — the shop must work against an API that hasn't been deployed yet.
- Displayed total = `roundToStep(itemsTotal + serviceFee, roundingStep)`; EUR step 0.01 ⇒ identical to today. CHF shows a `Rundung` row (signed, e.g. `Rundung  -0.02` formatted with the currency) between service fee and total, only when ≠ 0.
- Rounding is half away from zero in integer cents (port `roundToStep`; `rounding-vectors.json` `roundToStep` cases must pass verbatim).
- TWINT badge only when `organizationCountry === 'CH'` **and** `process.env.NEXT_PUBLIC_SHOW_TWINT_BADGE === 'true'` (default off). Official TWINT acceptance mark (SVG from TWINT brand portal, per their guidelines), `role="img"`, `aria-label="TWINT"`.
- No visual change for EUR shops beyond NBSP→space before `€` (accepted in the API too).

## Review Focus

1. Shop loaded while the old API is live (no `currencyDefinition`) → prices exactly as today, no crash. → Task 2 test.
2. Cart persisted (zustand) before the change, then reloaded → totals still correct (store holds plain numbers; no migration). → Task 3 manual check step.
3. CHF cart total that rounds down to the charged amount (e.g. 12.32 → 12.30) → the "Zur Kasse · total" button, sidebar, mobile bar and checkout summary all show 12.30. → Task 3 test on the shared total helper.
4. Item price with option modifiers for CHF (e.g. 4.50 + 0.30) → formatted `CHF 4.80`, options sheet total consistent. → Task 3 test.
5. Swiss org with the TWINT flag off → no TWINT badge; flag on + DE org → no badge. → Task 4 test.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/money/format-money.ts` (new) | `formatMoney(amount, currency)` port |
| `src/lib/money/rounding.ts` (new) | `roundToStep(amount, step)` port |
| `src/lib/money/rounding-vectors.json` (new) | verbatim copy of the API file |
| `src/lib/money/types.ts` (new) | `CurrencyDefinition` type |
| `src/lib/format.ts` | `formatPrice(amount, currency)` delegates |
| `src/lib/totals.ts` (new) | `shopTotals(items, serviceFee, currency)` |
| `src/lib/api.ts` | `ShopInfo` gains `currencyDefinition?`, `organizationCountry?` |
| pages/components listed per task | use the above |

### Task 1: Test runner + money modules

**Files:**
- Create: `vitest.config.ts`, `src/lib/money/{format-money.ts,rounding.ts,rounding-vectors.json,types.ts}`, `src/lib/money/money.test.ts`
- Modify: `package.json` (devDependency `vitest`, script `"test": "vitest run"`), `.github/workflows/build-deploy.yaml` (run `pnpm test` before `pnpm build`)

**Interfaces:**
- Produces:
```ts
export interface CurrencyDefinition { code: string; minorUnits: number; symbol: string; short: string; ascii: string; roundingStep: number; format: { decimalSeparator: string; groupSeparator: string; symbolFirst: boolean } }
export function formatMoney(amount: number, currency: CurrencyDefinition): string;
export function roundToStep(amount: number, step: number): number;
```

- [ ] **Step 1: Failing tests:** every `roundToStep` vector from `rounding-vectors.json`; `formatMoney(1234.5, EUR)` → `"1.234,50 €"`, `formatMoney(1234.5, CHF)` → `"CHF 1'234.50"`, `formatMoney(-3.6, CHF)` → `"CHF -3.60"`, `formatMoney(-0.001, EUR)` → `"0,00 €"`. (EUR/CHF descriptor constants in the test, values as in the API registry.)
- [ ] **Step 2: Run** `pnpm test` — Expected: FAIL.
- [ ] **Step 3: Port** both functions from the API sources (no `Intl`, integer cents).
- [ ] **Step 4: Run** `pnpm test && pnpm lint` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: money formatting and rounding helpers (ported from API)`

### Task 2: Descriptor from the API, `formatPrice` delegates

**Files:**
- Modify: `src/lib/api.ts:85-100,211-220` (`ShopInfo` adds `currencyDefinition?: CurrencyDefinition; organizationCountry?: string | null`), `src/lib/format.ts`
- Create: `src/lib/use-shop-currency.ts`
- Test: `src/lib/money/money.test.ts`

**Interfaces:**
- Produces: `formatPrice(amount: number, currency: CurrencyDefinition | string): string` (descriptor → `formatMoney`; string code → today's Intl de-DE); `useShopCurrency(eventId): CurrencyDefinition | string` (reads the shared `['shop', eventId]` query; returns `currencyDefinition ?? currency ?? 'EUR'`).

- [ ] **Step 1: Failing tests:** `formatPrice(12.5, 'EUR')` equals `new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'}).format(12.5)` (Review Focus 1); `formatPrice(12.5, CHF)` → `CHF 12.50`.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5:** Replace the `currency = shopQuery.data?.data.currency || 'EUR'` derivations (`[eventId]/page.tsx:158`, `checkout/page.tsx:131`) with `useShopCurrency`; widen the `currency` prop type of `ProductCard`, `CartLine`, `ProductOptionsSheet` to `CurrencyDefinition | string`. All ~24 `formatPrice` call sites keep working unchanged.
- [ ] **Step 6:** `pnpm lint && pnpm build` — green. **Commit** `feat: shop formats money with the org currency`

### Task 3: Rounded total and Rundung row

**Files:**
- Create: `src/lib/totals.ts`
- Modify: `src/app/[eventId]/page.tsx:241-242` and the total/subtotal/fee blocks (~442-540), `src/app/[eventId]/checkout/page.tsx:134-135,~520-547`
- Test: `src/lib/money/money.test.ts`

**Interfaces:**
- Produces:
```ts
export function shopTotals(itemsTotal: number, serviceFee: number, step: number): { itemsTotal: number; serviceFee: number; rounding: number; total: number }
// total = roundToStep(itemsTotal + fee, step); rounding = total − (itemsTotal + fee), 2 decimals
```
  Step comes from `currency.roundingStep` when a descriptor is present, else 0.01.

- [ ] **Step 1: Failing tests:** `shopTotals(12.32, 0, 0.05)` → total 12.30, rounding −0.02 (Review Focus 3); `shopTotals(9.98, 0.5, 0.05)` → 10.50, +0.02; EUR `shopTotals(12.33, 0.5, 0.01)` → 12.83, rounding 0; option modifiers: `cartTotal` with unitPrice 4.50 + modifier 0.30 → 4.80 (Review Focus 4).
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5:** Use `shopTotals` everywhere `total` is shown (sidebar, mobile bar, mobile sheet, "Zur Kasse" buttons, checkout summary); add the `Rundung` row (only when `rounding !== 0`) after `Servicegebühr` in both summaries, same styling as the fee row.
- [ ] **Step 6: Manual check (Review Focus 2):** `pnpm dev`, add items, reload — totals unchanged; with a CHF test event (API branch running locally) totals end in .00/.05 and match the SumUp checkout amount.
- [ ] **Step 7:** `pnpm lint && pnpm build && pnpm test` — green. **Commit** `feat: shop shows the rounded total with a Rundung line`

### Task 4: TWINT badge (switch, off by default)

**Files:**
- Modify: `src/components/payment-methods.tsx` (~138-170), `src/app/[eventId]/checkout/page.tsx:445`
- Create: `public/payment/twint.svg` (official acceptance mark), `src/components/payment-methods.test.tsx` (Vitest + `@testing-library/react`, jsdom environment for this file)

**Interfaces:**
- Produces: `PaymentMethods({ organizationCountry }: { organizationCountry?: string | null })`; exported `showTwint(country: string | null | undefined, flag: string | undefined): boolean`.

- [ ] **Step 0 (human/ops):** Confirm with SumUp (support or merchant dashboard of a Swiss test account) that SumUp **Online Checkout** offers TWINT to Swiss merchants. Evidence found so far only covers TWINT on the Solo card reader (developer.sumup.com/changelog/solo-twint). If not confirmed, keep the flag off — the badge must not advertise a method the checkout can't take (design §6a).
- [ ] **Step 1: Failing tests:** `showTwint('CH','true') === true`; `showTwint('CH', undefined) === false`; `showTwint('DE','true') === false`; render with CH + flag → element with `aria-label="TWINT"` present; without flag → absent (Review Focus 5).
- [ ] **Step 2–4:** Run (FAIL) → implement (badge after Google Pay, same `badgeBase` size, image via `next/image` or `<img>` with the SVG) → run (PASS).
- [ ] **Step 5:** Pass `organizationCountry` from the shop query in `checkout/page.tsx`; document `NEXT_PUBLIC_SHOW_TWINT_BADGE` in README/.env.example.
- [ ] **Step 6:** `pnpm lint && pnpm build && pnpm test` — green. **Commit** `feat: TWINT badge for Swiss organizations (behind flag)`; push to fork, draft PR.
