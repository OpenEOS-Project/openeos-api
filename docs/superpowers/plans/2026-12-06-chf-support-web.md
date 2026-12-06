# CHF Support — Web App Implementation Plan (3 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `openeos-web` (dashboard, POS till, customer display, station) works for Swiss organizations in CHF: money shown in the org currency, VAT rates from the API, a till that charges exactly what the API books (5-Rappen rounding, quotes, idempotent retries), the order review flag, and the admin screens the API added — with no visible change for German orgs.

**Architecture:** A small `src/lib/money/` core (types, formatting, rounding, cumulative split — ported from the API with its shared test vectors) and two currency-aware hooks replace the hardcoded-EUR formatter. The till asks the API for the payable total where an order exists and sends `expectedTotal`/`requestId` everywhere money is charged. Everything else is wiring to API endpoints that already exist.

**Tech Stack:** Next.js (app router), React, next-intl (`src/messages/de.json`, `en.json`), React Query, zustand, pnpm. Tests: `pnpm test:unit` (Playwright runner, `tests/unit/*.spec.ts`, no browser), `pnpm test:e2e`, `pnpm lint`, `pnpm typecheck`.

**Spec:** `openeos-api/docs/superpowers/specs/2026-12-05-chf-support-design.md` (§1, §3, §4, §4a, §4b, §5, §6b, §7). API contract: `openeos-api` branch `docs/chf-support-design` (`150796d`+), `docs/openapi.json`. Follow-ups this plan must cover: `docs/superpowers/plans/2026-12-05-chf-support-api-execution-log.md` lines "Carry to web plan".

**Repo:** `/home/joschi/git/github.com/OpenEOS-Project/openeos-web`. Feature branch; never push to main. Must work against both the old and the new API during rollout where noted.

## Global Constraints

- German/EUR orgs: no visible change apart from the € spacing (NBSP→space only where descriptor formatting is used on customer-facing screens).
- Dashboard numbers: `Intl.NumberFormat` in the user's UI locale with the org's currency code; UI locale `de` maps to `de-CH` (and `en` to `en-CH`) when the org's country is `CH`, else today's mapping (`de`→`de-DE`, `en`→`en-GB`).
- Customer-facing device screens (POS, customer display, station): the descriptor's `format` and `symbol` (`short` allowed in tight spots): EUR `1.234,50 €`, CHF `CHF 1'234.50`.
- OpenEOS platform billing (event unlock prices, invoices, platform columns in admin) is always EUR.
- Rounding/split rules must equal the API: port `roundToStep` and the cumulative-floor split; the shared `rounding-vectors.json` (`roundToStep`, `cumulativeSplit`) is copied verbatim and must pass.
- Every card/SumUp charge sends a **new** `requestId` per charge (UUID); never reuse the order's `clientRequestId` for a later rest payment.
- Error messages for new API reasons go into `apiErrors.<REASON>` (de + en): `PAYABLE_TOTAL_MISMATCH`, `PAYMENT_TRANSACTION_ALREADY_BOOKED`, `AMOUNT_NOT_ON_STEP`, `CURRENCY_NOT_ALLOWED`, `CURRENCY_LOCKED`, `SUMUP_CURRENCY_MISMATCH`, `TAX_RATE_INVALID`.
- No silent EUR defaults: helpers that format or round money take the currency as a required parameter.
- Out of scope: "External" payment method (§6d), TWINT on the Solo reader (see "Follow-ups" at the end).

## Review Focus

1. CHF card sale at the till when the order already exists (table/open orders): the SumUp amount equals the quote's `due`; after a network error the retry with the same `requestId` returns `replayed: true` and the done screen shows the booked amounts. → Task 6 tests.
2. Create-and-pay for a CHF cart (no order yet): local total via `roundToStep` equals what the API books; a mismatch response (`paymentReplayed`/flag) still shows the order as paid and does not prompt a second charge. → Task 6 tests.
3. Item-split for CHF: parts follow `cumulativeSplit` vectors (4.32, 4.32, 3.68 → 4.30, 4.30, 3.70) and the charged part equals the booked part. → Task 7 test.
4. German org with a legacy `settings.currency` missing → everything formats as EUR exactly as today. → Task 2 test.
5. Swiss org's product form never offers 3.8 % (`special`), and its Pfand form doesn't send a `vatRate` (API would 400). → Task 5 tests.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/lib/money/types.ts` | `CurrencyDefinition`, `TaxRateOption` types (match API) |
| `src/lib/money/format-money.ts` | `formatMoney(amount, currency, form?)` port |
| `src/lib/money/rounding.ts` | `roundToStep`, `isOnStep` port |
| `src/lib/money/cumulative-split.ts` | `cumulativeSplitParts(itemSums, roundingAmount, step)` port of API `steppedPart` rule |
| `src/lib/money/rounding-vectors.json` | verbatim copy from API |
| `src/lib/money/currencies.ts` | `EUR_FALLBACK` descriptor + `currencyFromOrg(org)` (descriptor or EUR) |
| `src/hooks/use-org-currency.ts` | dashboard: current org's descriptor + Intl locale |
| `src/hooks/use-device-currency.ts` | device apps: descriptor from `['device-organization']` |
| `src/hooks/use-tax-rates.ts` | `GET /organizations/:id/tax-rates` |
| touched components per task | wiring |

### Task 1: Money core (port + vectors)

**Files:** Create the five `src/lib/money/*` files above; Test: `tests/unit/money.spec.ts`

**Interfaces:**
- Produces:
```ts
export interface CurrencyDefinition { code: string; minorUnits: number; symbol: string; short: string; ascii: string; roundingStep: number; format: { decimalSeparator: string; groupSeparator: string; symbolFirst: boolean } }
export interface TaxRateOption { rate: number; labelKey: 'standard'|'reduced'|'special'|'zero'|'zeroNotTaxable'|'exempt' }
export function formatMoney(amount: number | string, currency: CurrencyDefinition, form?: 'symbol'|'short'|'ascii'): string;
export function roundToStep(amount: number, step: number): number;
export function isOnStep(amount: number, step: number): boolean;
export function cumulativeSplitParts(itemSums: number[], roundingAmount: number, step: number): number[];
export const EUR_FALLBACK: CurrencyDefinition; // values as API registry EUR
export function currencyFromOrg(org: { currency?: CurrencyDefinition | null } | null | undefined): CurrencyDefinition;
```
- [ ] **Step 1: Failing tests:** all `roundToStep` and `cumulativeSplit` vectors from the copied JSON; `formatMoney` cases: `1.234,50 €`, `CHF 1'234.50`, `CHF -3.60`, `Fr. 12.50` (short), no `-0,00`.
- [ ] **Step 2: Run** `pnpm test:unit -- money` — Expected: FAIL.
- [ ] **Step 3: Implement** by porting `openeos-api/src/common/currency/{format-money.ts,rounding.ts}` and the cumulative rule from `openeos-api/src/modules/payments/split-payment.ts` (`steppedPart`: non-settling part = floor(P_after) − floor(P_before) to the step; the settling part = rounded total − sum of earlier parts).
- [ ] **Step 4: Run** — PASS. **Step 5: Commit** `feat: money core (format, rounding, cumulative split) with shared vectors`

### Task 2: Currency-aware formatting hooks

**Files:**
- Modify: `src/utils/format.ts:24-37` (`toIntlLocale(locale, country?)`, `formatCurrency(amount, locale, currencyCode)` — currencyCode required), `src/hooks/use-format-price.ts:16`, `src/hooks/use-locale-format.ts`, `src/types/organization.ts:143,173` (add `currency?: CurrencyDefinition`, `taxRates?: TaxRateOption[]`), `src/lib/api-client.ts:1798-1816` (device org response type: `currency`, `taxRates`)
- Create: `src/hooks/use-org-currency.ts`, `src/hooks/use-device-currency.ts`
- Test: `tests/unit/format.spec.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces: `useOrgCurrency(): { currency: CurrencyDefinition; intlLocale: string }`; `useDeviceCurrency(): CurrencyDefinition`; `useLocaleFormat().formatCurrency(amount)` now uses the org currency + mapped locale; `useFormatPrice()` (device) returns `(amount) => formatMoney(amount, deviceCurrency)`.
- [ ] **Step 1: Failing tests:** `toIntlLocale('de','CH') === 'de-CH'`, `toIntlLocale('de','DE') === 'de-DE'`, `toIntlLocale('en', null) === 'en-GB'`; `formatCurrency(12.5,'de','EUR')` equals today's output (Review Focus 4); `formatCurrency(1234.5, 'de-CH'-mapped, 'CHF')` → Intl `CHF 1’234.50`.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5:** Update direct `formatCurrency` callers (`grep -rl formatCurrency src`): they get the currency from `useOrgCurrency`, except platform billing (Task 9). Run `pnpm typecheck` — the required parameter makes the compiler list every caller.
- [ ] **Step 6:** `pnpm lint && pnpm typecheck && pnpm test:unit` — green. **Commit** `feat: format money in the org currency (dashboard + devices)`

### Task 3: Messages, price input and remaining € spots

**Files:**
- Modify: `src/messages/de.json` + `en.json` (all `(€)` labels → `({currency})`; `serviceFeeUnit` ~1500; ICU `::currency/EUR` at ~5176-5177 → pre-formatted `{amount}`; `REFUND_EXCEEDS_*` ~5064-5065 `{max} €` → `{max}` pre-formatted; `TIP_PAYOUT_AMOUNT_INVALID` ~5272), every `t(...)` call passing those params; `src/components/shared/price-input.tsx` (currency + separators + step from the descriptor: CHF step 0.05, decimal `.`), `(d)/printers/templates/[id]/utils/preview-renderer.ts:239-241`, `src/lib/waiters.ts:285`, `src/lib/menu-import.ts:108,116`, `(d)/tokens/components/tokens-report.tsx:63`
- Test: `tests/unit/wording.spec.ts` (extend), `tests/unit/price-input.spec.ts` (new, pure parse/format helpers extracted from the component)

**Interfaces:** Produces `formatPriceInput(value: number, currency): string`, `parsePriceInput(text: string, currency): number | null` (accepts `,` and `.`; CHF rejects off-step with the `AMOUNT_NOT_ON_STEP` message), used by `PriceInput`.
- [ ] **Step 1: Failing tests:** `parsePriceInput('4,35', EUR) === 4.35`; `parsePriceInput("1'234.50", CHF) === 1234.5`; `formatPriceInput(4.5, EUR) === '4,50'`; `formatPriceInput(4.5, CHF) === '4.50'`; a wording test asserting no `€` remains in de/en messages outside platform-billing keys (list them).
- [ ] **Step 2–4:** Run → implement → run.
- [ ] **Step 5:** `pnpm lint && pnpm typecheck && pnpm test:unit`. **Commit** `feat: currency-neutral messages and price input`

### Task 4: Org settings — currency, country, VAT switch, MWST number

**Files:**
- Modify: `src/config/org-options.ts:16-27` (drop USD; `allowedCurrencies(country)`: DE/AT→['EUR'], CH→['CHF'], else ['EUR'] — mirrors API `country-currency.ts`), `src/components/app-shell/create-org-modal.tsx:33-34,54,92,247-254,314` (currency derived from the chosen country, shown read-only), `(d)/organizations/components/organization-form-modal.tsx:26,83,100,117,199-213` (select limited to allowed; disabled when one option), `(d)/settings/components/vat-status-dialog.tsx` + `de.json:773,782,787` (country-specific texts: DE keeps "7 % bzw. 19 %" and § 19 limits; CH: "8.1 % / 2.6 %", no German limits), `(d)/settings/components/organization-tax-section.tsx:37-56` (`isValidVatId(value, country)`: CH accepts `CHE-123.456.789 MWST|TVA|IVA`, rejects `VAT`), `(d)/organizations/components/operating-mode-modal.tsx:102` (super-admin country change: currency field shown when the new country's currency differs; sends it), `src/lib/api-client.ts:1346ff` (`adminApi.setOrganizationCurrency(id, {currency, reason})` → `PATCH /admin/organizations/:id/currency`; `setOrganizationCountry` gains optional `currency`)
- Test: `tests/unit/vat-status.spec.ts` (extend), `tests/unit/org-currency.spec.ts` (new)

- [ ] **Step 1: Failing tests:** `allowedCurrencies('CH')` → `['CHF']`; `isValidVatId('CHE-123.456.789 MWST','CH')` true, `'CHE-123.456.789 VAT'` false, DE cases unchanged; VAT dialog text helper returns DE text for DE and CH text for CH.
- [ ] **Step 2–4:** Run → implement → run. Error reasons `CURRENCY_NOT_ALLOWED`, `CURRENCY_LOCKED` get `apiErrors` messages.
- [ ] **Step 5:** Super-admin currency override control (in the org admin view next to the country change): select of all registry currencies + reason, calls `setOrganizationCurrency`.
- [ ] **Step 6:** lint/typecheck/unit. **Commit** `feat: org currency follows country; Swiss VAT number and texts`

### Task 5: VAT rates from the API

**Files:**
- Delete: `src/lib/tax-rates.ts`
- Create: `src/hooks/use-tax-rates.ts` (`GET /organizations/:id/tax-rates`; devices use `taxRates` from the device org payload)
- Modify: `(d)/products/components/product-form-modal.tsx:34,91-95,531` (rates from hook, filter out `special`), `menu-import-section.tsx:44,100,510`, `src/lib/token-admin.ts:17,85` + `token-type-form-modal.tsx:93-140,257-298,355`, `(d)/pfand/components/pfand-form-modal.tsx:22-35,67-85,149-168` (CH: hide rate field and send no `vatRate`; non-CH: keep `PFAND_VAT_RATES` [19,7,0] — the API accepts them regardless of `vatExempt`), messages: labelKeys `special`, `exempt`; token help texts `de.json:2429,2433` country-specific (CH: *Wertgutschein* / *Leistungsgutschein*, ESTV Example 4: a drink token valid for alcoholic and non-alcoholic drinks is a Wertgutschein)
- Test: `tests/unit/token-admin.spec.ts`, `tests/unit/wording.spec.ts`, `tests/unit/tax-rate-options.spec.ts` (new)

**Interfaces:** Produces `productRateOptions(rates: TaxRateOption[]): TaxRateOption[]` (drops `special`), `pfandSendsVatRate(country: string | null): boolean` (false for CH).
- [ ] **Step 1: Failing tests:** `productRateOptions` of the CH API list `[8.1 standard, 2.6 reduced, 3.8 special, 0 exempt]` → no 3.8 (Review Focus 5); `pfandSendsVatRate('CH') === false`, `('DE') === true`; DE token help text unchanged.
- [ ] **Step 2–4:** Run → implement → run.
- [ ] **Step 5:** lint/typecheck/unit; e2e `e2e/dashboard` product/pfand specs still green against a DE org. **Commit** `feat: VAT rates from the API; Swiss Pfand and token texts`

### Task 6: Till — quoted totals, expectedTotal, requestId, replays

**Files:**
- Modify: `pos/hooks/use-pos-checkout.ts:72-82,94,165,240-356`, `pos/utils/pay-result.ts:29-51`, `pos/components/pay-sheet.tsx:100-117,227,274,279,370,491,696-715`, `pos/hooks/use-sumup-checkout.ts:114`, `src/lib/api-client.ts:1967` (drop the `currency` param of `deviceApi.initiateCheckout`; API ignores it), `src/lib/device-tables-api.ts:84`, `src/types/table.ts:294-310` (`expectedTotal?`, `requestId?`; response `replayed: boolean`), `src/types/order.ts:155` (`payment.expectedTotal?`; response `paymentReplayed?`), new `deviceApi.quoteOrders(body)` → `POST /api/device-api/orders/quote`
- Test: `tests/unit/pos-checkout.spec.ts` (new, pure helpers), `e2e/pos/*` (extend existing checkout spec with a CHF org fixture if the e2e fixtures support it; otherwise unit only)

**Interfaces:**
- Produces: `checkoutDue(parts, currency): { due: number; rounding: number }` (pure; `roundToStep` on goods+pfand−discount before tip); `newChargeRequestId(): string` (`crypto.randomUUID()`); `quoteOrders(orderIds, {discountAmount?, tipAmount?}) => {orders,due,tip,tokenAmount,currency}`.
- Behaviour: existing orders (batch) → call quote, charge `due`, send `expectedTotal: due` + `requestId`; create-and-pay → `checkoutDue` locally, send `payment.expectedTotal` + `requestId`; on retry after a failed save reuse the *same* `requestId` (persist with the unsaved snapshot); on `replayed`/`paymentReplayed` show the booked state from the response (done snapshot built from response amounts, not local totals); `PAYABLE_TOTAL_MISMATCH` (cash) → re-quote and show `params.due`; `PAYMENT_TRANSACTION_ALREADY_BOOKED` → show message, do not charge again; quick amounts for CHF on step (round the next-10/20/50 candidates as today — they are on step; the "exact" candidate is `due`).
- [ ] **Step 1: Failing tests:** `checkoutDue` CHF 12.33 → due 12.35 rounding 0.02; EUR 12.33 → 12.33; with tip 1.00 → due 13.35 (tip outside the rounding base); retry keeps the same requestId while a new sale gets a new one; done snapshot uses response `totalPaid`.
- [ ] **Step 2–4:** Run → implement → run.
- [ ] **Step 5:** `apiErrors` texts for `PAYABLE_TOTAL_MISMATCH`, `PAYMENT_TRANSACTION_ALREADY_BOOKED`, `AMOUNT_NOT_ON_STEP`.
- [ ] **Step 6:** lint/typecheck/unit/e2e pos. **Commit** `feat: till charges the API-quoted total; idempotent retries`

### Task 7: Item split at the till

**Files:** Modify `pos/components/split-payment-modal.tsx:135-170`, `src/utils/cash-tender.ts:11-18`; Test `tests/unit/split.spec.ts`

**Interfaces:** Consumes `cumulativeSplitParts`. Each part's charge = the cumulative part for the items paid so far (P_before from items already paid on the order, P_after including this part; the part that settles takes the remainder against the order's rounded total).
- [ ] **Step 1: Failing test:** order items 4.32, 4.32, 3.68 (rounding −0.02) paid item by item → charges 4.30, 4.30, 3.70 (Review Focus 3); EUR unchanged.
- [ ] **Step 2–4:** Run → implement (send `requestId` per card part) → run.
- [ ] **Step 5: Commit** `feat: item split charges the booked part`

### Task 8: Orders — Rundung line, review flag

**Files:** Modify `src/types/order.ts` (`roundingAmount`, `metadata?.reviewRequired`, `metadata?.totalMismatch`), `(d)/orders/components/order-detail-modal.tsx:170-190` (Rundung `TotalRow` between tip and total when ≠ 0; review banner with "Geprüft" button → `POST /organizations/:organizationId/orders/:orderId/review/resolve` with optional note), `orders-list.tsx:77-130,166-177,283-289,464-504` (filter `reviewRequired`, stats badge `reviewRequired`, status-column hint), `pos/components/order-detail-sheet.tsx` (Rundung line), `pos/components/done-sheet.tsx:79-138` (Rundung line), `src/lib/api-client.ts` (`ordersApi.resolveReview`)
- Test: `tests/unit/order-totals-view.spec.ts` (pure row builder), e2e dashboard orders smoke

- [ ] **Step 1: Failing test:** row builder for an order `{subtotal 12.33, roundingAmount 0.02, total 12.35}` includes a `Rundung` row; EUR order with rounding 0 has none.
- [ ] **Step 2–4:** Run → implement → run. **Step 5: Commit** `feat: rounding line and payment review flag in orders`

### Task 9: Platform billing screens stay EUR

**Files:** Modify `(d)/events/components/purchase-summary.tsx:6,64-87`, `event-checkout-dialog.tsx:311-345`, `(d)/invoices/components/invoices-container.tsx:141`, `(d)/admin/events/components/admin-events-container.tsx:158` (price charged: EUR; `:630-635` revenue: the event org's currency), `cancel-billing-modal.tsx:202`
- Create: `src/lib/money/platform.ts` (`PLATFORM_CURRENCY = 'EUR'`)
- [ ] **Step 1: Failing test** (`tests/unit/platform-billing.spec.ts`): the purchase-summary formatter helper formats `24.99` as EUR even when the org currency is CHF.
- [ ] **Step 2–4:** Run → implement → run. **Step 5: Commit** `fix: OpenEOS billing screens always in EUR`

### Task 10: SumUp settings

**Files:** Modify `src/components/integrations/sumup-integration.tsx:57-109,287-308`
- [ ] **Step 1:** After `saveCredentials` succeeds, automatically call `sumupApi.testConnection(organizationId)`; on `SUMUP_CURRENCY_MISMATCH` show the API message prominently (not a toast) next to the credentials, keep the credentials saved. Refetch the org afterwards (checklist uses the stored merchant currency).
- [ ] **Step 2:** Unit-test the pure "next action after save" helper; e2e `e2e/integrations` SumUp spec (mocked API) asserts the test call follows a save.
- [ ] **Step 3: Commit** `feat: SumUp currency check runs on save`

### Task 11: Print template designer output

**Files:** Modify `(d)/printers/templates/[id]/utils/template-generator.ts:84-102,169,178-239,304`, `default-templates.ts`, `palette-items.ts:38`
- [ ] **Step 1: Failing tests** (`tests/unit/template-generator.spec.ts`, new): generated receipt contains the API's `CURRENCY_DEFAULT` line (copy from `openeos-api/src/modules/print-jobs/builtin-templates.ts`), uses `|currency(currency.ascii)` everywhere, has the `rounding_amount` row before the total, uses `tax_label`, has a `vat_number` header line, prints per-rate `tax_lines` with gross for `MWST`, and contains no `tax_rate|default("19")`.
- [ ] **Step 2–4:** Run → implement (mirror the API built-in receipt's blocks) → run. Existing `print-template-waiter.spec.ts`, `tse.spec.ts` stay green.
- [ ] **Step 5: Commit** `feat: template designer emits currency-aware receipts`

### Task 12: Super-admin — VAT rates page

**Files:** Create `(d)/admin/tax-rates/page.tsx`, `components/admin-tax-rates-container.tsx`, `src/hooks/use-admin-tax-rates.ts`; Modify `src/config/navigation.ts:32-110` (`{labelKey:'adminTaxRates', href:'/admin/tax-rates', icon}`), `src/lib/api-client.ts` (`adminApi.listTaxRates`, `createTaxRate({country, rate, labelKey, validFrom})`, `closeTaxRate(id, {validTo})`), messages (`admin.taxRates.*`, `apiErrors.TAX_RATE_INVALID`)
- [ ] **Step 1:** Page lists rates grouped by country (rate, label, valid from/to, open/closed); "Nachfolger anlegen" form (no edit/delete — API forbids); "Schliessen" with date. Follow `admin/tse` page structure.
- [ ] **Step 2:** Unit test for the grouping/sorting helper; e2e smoke (mocked API) that the page renders and the create call sends the right body.
- [ ] **Step 3: Commit** `feat: admin page for VAT rates`

### Task 13: Final verification

- [ ] `pnpm lint && pnpm typecheck && pnpm test:unit && pnpm test:e2e` (cap workers if the machine is short on memory: `--workers=2`).
- [ ] Manual smoke against the API branch running locally with a DE org (everything as before) and a CH org (CHF everywhere, 0.05 totals, SumUp amount = quote, Rundung line, review flag resolve).
- [ ] Push to fork, open a draft PR; state in the PR that it requires the CHF API to be deployed first (design §7 rollout order: API → printer agent → web and shop), so no fallback for a missing quote endpoint is built.

## Follow-ups (not in this plan)

- **TWINT on the SumUp Solo reader:** SumUp's changelog says Solo readers in Switzerland offer TWINT via the Cloud API when `payment_type` is omitted (developer.sumup.com/changelog/solo-twint); one report says SumUp must enable TWINT on the account. The till already uses the Cloud API reader checkout — evaluate as the "direct TWINT integration" the product owner mentioned.
- Card-overcharge handling (excess booked as tip enters waiter card-tip payouts) awaits the owner's decision (API execution log, final-review challenge 1).
