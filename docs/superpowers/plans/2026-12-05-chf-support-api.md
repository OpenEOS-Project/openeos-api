# CHF Support — API Implementation Plan (1 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `openeos-api` the single source for currency (EUR/CHF registry), 5-Rappen rounding, database-backed VAT rates with Swiss rules, and Swiss receipt content — backwards compatible for EUR/DE orgs.

**Architecture:** A pure `src/common/currency/` module (registry, country→currency rules, formatting, rounding) and a pure `src/common/vat/` module (country VAT rules) feed services; a new `tax_rates` table with a `TaxRatesService` replaces the hardcoded `tax-rates.ts`. Orders gain `rounding_amount`; every place that builds or adjusts `orders.total` calls one helper. Clients receive the currency definition through `OrganizationViewService.derived()`, print-job data and the public shop endpoint.

**Tech Stack:** NestJS, TypeORM (Postgres), Jest (`*.spec.ts`; `*.db.spec.ts` run only with `TEST_ORDERS_DATABASE_URL`), `@nestjs/schedule`.

**Spec:** `docs/superpowers/specs/2026-12-05-chf-support-design.md` (approved) and `docs/superpowers/specs/2026-12-05-ch-vat-research.md`. Section numbers (§) below refer to the design.

**Follow-up plans:** 2 printer agent, 3 web, 4 shop — written after this one; they consume the interfaces marked **Produces (client contract)** here.

## Global Constraints

- EUR orgs: no visible change except € fixes. EUR `roundingStep` = 0.01 ⇒ `rounding_amount` always 0; DSFinV-K/TSE output byte-identical (existing golden specs must stay green unmodified).
- Registry ships exactly `EUR` and `CHF`. CHF: symbol `CHF`, short `Fr.`, ascii `CHF`, step `0.05`, format `CHF 1'234.50`. EUR: symbol `€`, short `€`, ascii `EUR`, step `0.01`, format `1.234,50 €`.
- Country→currency: `DE`,`AT` → `EUR`; `CH` → `CHF`; no country → `EUR`. Super-admin may set any registry code (exception, audit-logged).
- Rounding: round-half-up to step on the payable amount before tip; every payment method; 12.32→12.30, 12.33→12.35, 12.325→12.35.
- Platform billing (OpenEOS charging orgs) is always `EUR`.
- CH VAT seed: 8.1 `standard`, 2.6 `reduced` from 2024-01-01; 3.8 `special` from 2024-01-01 `valid_to` 2028-01-01; CH has no 0 % rate — category `exempt`, never print a rate. Active with the release.
- CH rules: Pfand outside VAT (own line, no VAT); both token kinds allowed (multi = Wertgutschein, single = Leistungsgutschein); tips outside VAT (v1: all tips are staff tips).
- § 19 UStG notice only for country `DE`. CH VAT number format `CHE-123.456.789 MWST|TVA|IVA`.
- The "External" payment method (§6d) is out of scope.
- Error messages stay German like the codebase; amounts in them go through `formatMoney`.

## Review Focus

1. **Batch with several orders and a cashier discount** — the greedy `distributeDiscount` can leave per-order totals off-step; each order must be re-rounded after the discount, and the batch total must equal the sum of rounded orders. → test in Task 11.
2. **Order edited after payment started** (item cancelled at the till on a partly paid CHF order) — recalculation must re-round and never produce a negative or off-step open balance. → test in Task 11.
3. **Partial refunds that don't divide into 0.05** (refund 1 of 3 items at 4.30 on an order with rounding) — each refund rounded, last refund absorbs remainder, `refunded_amount` never exceeds `total − tip`. → test in Task 13.
4. **VAT rate boundary at the org's local midnight** (CH org in `Europe/Zurich`, 2027-12-31 23:30 local = 22:30 UTC) — 3.8 % still allowed then, not allowed at 2028-01-01 00:10 local. → test in Task 7.
5. **Print job queued before deploy** (job data without `currency`) — templates must render EUR as today, not crash. → test in Task 15.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/common/currency/currencies.ts` | `CurrencyDefinition`, `CURRENCIES`, `currencyOf(code)` |
| `src/common/currency/country-currency.ts` | `allowedCurrencies(country)`, `defaultCurrency(country)` |
| `src/common/currency/format-money.ts` | `formatMoney(amount, currency, form)` |
| `src/common/currency/rounding.ts` | `roundToStep`, `isOnStep`, `splitToStep` |
| `src/common/currency/rounding-vectors.json` | shared test vectors (copied verbatim into web) |
| `src/common/currency/org-currency.ts` | `orgCurrency(org)` resolving settings → definition |
| `src/common/vat/country-vat-rules.ts` | `CountryVatRules`, `vatRulesFor(country)` |
| `src/database/entities/tax-rate.entity.ts` | `TaxRate` entity |
| `src/modules/tax-rates/*` | `TaxRatesService`, org + admin controllers, succession job |
| `src/modules/orders/order-totals.ts` | `applyOrderRounding(order, currency)` |
| migrations `18445…` | `tax_rates` + seed, `orders.rounding_amount`, org currency alignment |

---

### Task 1: Currency registry, country mapping, formatting

**Files:**
- Create: `src/common/currency/currencies.ts`, `country-currency.ts`, `format-money.ts`, `org-currency.ts`, `index.ts`
- Test: `src/common/currency/currency.spec.ts`

**Interfaces:**
- Produces (client contract):
```ts
export interface CurrencyDefinition {
  code: string; minorUnits: number; symbol: string; short: string; ascii: string;
  roundingStep: number;
  format: { decimalSeparator: string; groupSeparator: string; symbolFirst: boolean };
}
export const CURRENCIES: Readonly<Record<string, CurrencyDefinition>>;
export function currencyOf(code: string | null | undefined): CurrencyDefinition; // unknown/null → EUR
export function allowedCurrencies(country: string | null | undefined): string[];
export function defaultCurrency(country: string | null | undefined): string;
export type MoneyForm = 'symbol' | 'short' | 'ascii';
export function formatMoney(amount: number | string, currency: CurrencyDefinition, form?: MoneyForm): string; // default 'symbol'
export function orgCurrency(org: { settings?: { currency?: string } | null } | null | undefined): CurrencyDefinition;
```

- [ ] **Step 1: Write failing tests** in `currency.spec.ts`:
```ts
expect(formatMoney(1234.5, currencyOf('EUR'))).toBe('1.234,50 €');
expect(formatMoney(1234.5, currencyOf('EUR'), 'ascii')).toBe('1.234,50 EUR');
expect(formatMoney(1234.5, currencyOf('CHF'))).toBe("CHF 1'234.50");
expect(formatMoney(12.5, currencyOf('CHF'), 'short')).toBe('Fr. 12.50');
expect(formatMoney(-3.6, currencyOf('CHF'))).toBe('CHF -3.60');
expect(formatMoney(-3.6, currencyOf('EUR'))).toBe('-3,60 €');
expect(currencyOf('USD').code).toBe('EUR');           // not in registry → EUR
expect(allowedCurrencies('DE')).toEqual(['EUR']);
expect(allowedCurrencies('at')).toEqual(['EUR']);
expect(allowedCurrencies('CH')).toEqual(['CHF']);
expect(allowedCurrencies(null)).toEqual(['EUR']);
expect(defaultCurrency('CH')).toBe('CHF');
expect(orgCurrency({ settings: { currency: 'CHF' } }).roundingStep).toBe(0.05);
```
- [ ] **Step 2: Run** `pnpm test src/common/currency` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement.** `formatMoney` formats `Math.abs` with fixed `minorUnits`, groups thousands with `format.groupSeparator`, prefixes `-` to the number (not the symbol), places symbol by `symbolFirst` with one space. No `Intl` (output must be identical across Node versions). Countries not in the map (e.g. `FR`) → `['EUR']`.
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(currency): registry, country mapping and formatMoney`

### Task 2: Rounding helpers and shared vectors

**Files:**
- Create: `src/common/currency/rounding.ts`, `src/common/currency/rounding-vectors.json`
- Test: `src/common/currency/rounding.spec.ts`

**Interfaces:**
- Produces (client contract; web copies `rounding-vectors.json` byte-identical):
```ts
export function roundToStep(amount: number, step: number): number;  // half-up, result to 2 decimals
export function isOnStep(amount: number, step: number): boolean;     // integer-cents check
export function splitToStep(parts: number[], total: number, step: number): number[];
// each part rounded to step except the last, which takes total − sum(others); sum === total
```

- [ ] **Step 1: Write `rounding-vectors.json`** — `{ "roundToStep": [[12.32,0.05,12.30],[12.33,0.05,12.35],[12.325,0.05,12.35],[12.375,0.05,12.40],[0.02,0.05,0],[0.03,0.05,0.05],[-12.33,0.05,-12.35],[12.34,0.01,12.34]], "splitToStep": [[[4.32,4.32,3.66],12.30,0.05,[4.30,4.30,3.70]],[[6.17,6.17],12.35,0.05,[6.15,6.20]]] }` (negative: half-away-from-zero, so refunds mirror sales).
- [ ] **Step 2: Write failing test** iterating every vector with `toBe`, plus `isOnStep(12.35,0.05) === true`, `isOnStep(12.32,0.05) === false`, `isOnStep(0.1+0.2,0.05) === false`, `isOnStep(0.15+0.2,0.05) === true` (float safety).
- [ ] **Step 3: Run** — FAIL. **Step 4: Implement** in integer cents (`Math.round(x*100)`). **Step 5: Run** — PASS.
- [ ] **Step 6: Commit** `feat(currency): rounding helpers with shared vectors`

### Task 3: Org currency rules, lock, country coupling, super-admin override, data migration

**Files:**
- Modify: `src/modules/organizations/settings/organization-settings-update.ts:42-45` (`currency` check), `src/modules/organizations/organizations.service.ts` (create: default currency from country; update: lock), `src/modules/organizations/country/country.service.ts` (`setCountryOnce` and support change set currency)
- Modify: `src/modules/admin/admin.controller.ts`, `admin.service.ts` — `PATCH /admin/organizations/:id/currency`
- Modify: `src/common/constants/error-codes.ts` — add `CURRENCY_NOT_ALLOWED`, `CURRENCY_LOCKED`
- Create: migration `src/database/migrations/1844500000000-AlignOrganizationCurrency.ts`
- Test: `organization-settings-update.spec.ts`, `organization-currency.spec.ts` (new, service-level with mocked repos), `country.service.spec.ts`

**Interfaces:**
- Consumes: `allowedCurrencies`, `defaultCurrency`, `CURRENCIES` (Task 1)
- Produces: `OrganizationsService.hasMoneyMovement(orgId): Promise<boolean>` — true if any non-test payment, token transaction, Pfand return or cashbook entry exists.

- [ ] **Step 1: Failing tests:**
  - `currency check rejects codes outside the registry` — `'USD'` → error `'currency'`.
  - `org admin cannot set CHF for a DE org` → 400 `CURRENCY_NOT_ALLOWED`.
  - `org admin cannot change currency after money movement` → 409 `CURRENCY_LOCKED`; test payments only → allowed.
  - `create with country CH defaults settings.currency to CHF`; `create with country DE and currency CHF` → 400.
  - `setCountryOnce('CH') sets currency CHF when no money movement`; with money movement → 409 `CURRENCY_LOCKED` (country not set).
  - `support country change without matching currency is refused` (support path in `country.service.ts:153`) unless the call carries the matching currency.
  - `super-admin override sets any registry currency and writes an admin audit log entry` (`AdminAuditLog`, action `organization_currency_override`).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Org admin path validates `allowedCurrencies(org.country).includes(code)`; an org whose current currency came from a super-admin override keeps it (store `settings.currencyOverride = true` on override; validation skips the country check while it is set).
- [ ] **Step 4: Migration** `up`: `UPDATE organizations SET settings = jsonb_set(settings,'{currency}', to_jsonb(CASE upper(country) WHEN 'CH' THEN 'CHF' ELSE 'EUR' END)) WHERE coalesce(settings->>'currency','') <> CASE upper(coalesce(country,'')) WHEN 'CH' THEN 'CHF' ELSE 'EUR' END`; log affected ids. Plus a read-only query in the migration's comment header listing past `event_billing` / invoices rows with currency ≠ EUR for manual review. `down`: no-op (documented).
- [ ] **Step 5: Run** unit tests — PASS; run `pnpm build`.
- [ ] **Step 6: Commit** `feat(org): currency follows country, lock and super-admin override`

### Task 4: Currency definition in client payloads

**Files:**
- Modify: `src/modules/organizations/organization-view.service.ts` (`derivedFields`) and its view type
- Modify: `src/modules/events/events-shop-public.controller.ts:87-121`
- Modify: `src/modules/print-jobs/order-print.service.ts` (every job data object; same place `organizationPrintBlock` is added, lines ~261, ~690)
- Test: `organization-view.spec.ts`, `order-print.service.spec.ts` (or the existing print data spec), `events-shop-public` spec

**Interfaces:**
- Consumes: `orgCurrency` (Task 1)
- Produces (client contract): org views and the device org payload gain `currency: CurrencyDefinition`; public shop event payload gains `currencyDefinition: CurrencyDefinition` (keep existing `currency` code field); every print job `data` gains `currency: CurrencyDefinition` (snake-free keys as in the interface — the agent reads `currency.ascii`, `currency.format.decimalSeparator`, …).

- [ ] **Step 1: Failing tests:** derived view of a CHF org has `currency.code === 'CHF'` and `currency.roundingStep === 0.05`; org without currency → `'EUR'`; receipt job data for a CHF org has `currency.ascii === 'CHF'`; shop public payload has `currencyDefinition.short === 'Fr.'`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(currency): send currency definition to dashboard, devices, shop and print jobs`

### Task 5: Platform billing pinned to EUR

**Files:**
- Modify: `src/modules/events/event-billing.service.ts` (~825, ~840, ~960), `stripe-invoice.service.ts:219`, `event-unlock-cancellation.service.ts` (~442, ~652), `src/modules/legal/booking-confirmation.service.ts:86`
- Create: `src/common/currency/platform-currency.ts` — `export const PLATFORM_CURRENCY = 'EUR'`
- Test: `stripe-invoice.spec.ts`, `event-unlock-cancellation.spec.ts`, `event-billing` spec

- [ ] **Step 1: Failing tests:** for an org with `settings.currency = 'CHF'`, the Stripe invoice/checkout is created with `currency: 'eur'`, the booking confirmation and unlock-cancellation payloads carry `currency: 'EUR'`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Replace** each `organization.settings?.currency || 'EUR'` in these four files with `PLATFORM_CURRENCY`. `event-notifications.service.ts:346` (sales stats) stays org currency — leave it. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `fix(billing): OpenEOS platform billing always in EUR`

### Task 6: Money in messages, emails, receipts and PDFs

**Files:**
- Modify (replace `toFixed(2).replace('.', ',') + ' €'`/`' €'` patterns with `formatMoney(x, orgCurrency(org))`): `waiters/waiter-cash-audit.service.ts:312,362`, `pfand-types/pfand-returns.service.ts:183`, `tokens/token-transactions.service.ts:340,400`, `tokens/token-rules.ts:355,366`, `products/products.service.ts:608`, `payments/payments-batch.service.ts:466,487`, `refunds/refunds.service.ts:893,1231`, `email/email.service.ts:680,845,1392`, `agent-tools/tools/catalog.tools.ts:760-761`, `receipts/receipt-document.ts:128,151`, `receipts/hospitality.ts:417`, `webhooks/webhook-payloads.ts:59`, `online-orders/online-orders.service.ts:670,876`
- Create: `src/common/currency/no-euro-literals.spec.ts`

**Interfaces:**
- Consumes: `formatMoney`, `orgCurrency` (Task 1). Functions that only had the amount gain an `org` or `currency` parameter; pure helpers (e.g. `token-rules.ts`) take `currency: CurrencyDefinition`.

- [ ] **Step 1: Write the guard spec** — scans `src/**/*.ts` (excluding `*.spec.ts`, `dsfinvk/**`, `tse/**`, `changelog.data.ts`, comments) and fails on the regexes `/toFixed\(2\)\.replace\('\.', ','\)/` and `/\$\{[^}]+\} €/` and `/currency: 'EUR'/` outside `src/common/currency/**`. Expect it to list the files above.
- [ ] **Step 2: Run** — FAIL (lists offenders).
- [ ] **Step 3: Add one behavioural test per area** (CHF org): token change error message contains `CHF 2.00`; refund max message contains `CHF 5.00`; webhook payload `currency === 'CHF'`; receipt PDF total renders `CHF 12.50`; EUR org same messages unchanged (`2,00 €`).
- [ ] **Step 4: Replace** the patterns. Log lines (`this.logger.log`) use the ISO code: `${amount.toFixed(2)} ${currency.code}`.
- [ ] **Step 5: Run** `pnpm test` — PASS (existing EUR snapshots must stay unchanged).
- [ ] **Step 6: Commit** `fix(currency): format money in messages, emails and receipts by org currency`

### Task 7: `tax_rates` table, seed and `TaxRatesService`

**Files:**
- Create: `src/database/entities/tax-rate.entity.ts`, migration `1844510000000-CreateTaxRates.ts` (create + seed), `src/modules/tax-rates/tax-rates.module.ts`, `tax-rates.service.ts`, `tax-rates.controller.ts`
- Modify: `src/modules/products/products.service.ts:762-778`, `assistant/menu-import/menu-import.service.ts:290`, `organization-view.service.ts` (`derived()` adds `taxRates`)
- Delete: `src/common/constants/tax-rates.ts` (after consumers move)
- Test: `tax-rates.service.spec.ts`, `tax-rates.db.spec.ts`, update `products-upsert.spec.ts:226-232`

**Interfaces:**
- Produces (client contract):
```ts
export type TaxLabelKey = 'standard' | 'reduced' | 'special' | 'zero' | 'zeroNotTaxable' | 'exempt';
export interface TaxRateOption { rate: number; labelKey: TaxLabelKey }
// TaxRatesService
allowedFor(org: { country?: string | null; settings?: { vatExempt?: boolean; timezone?: string } | null }, at?: Date): Promise<TaxRateOption[]>;
standardRateFor(org, at?: Date): Promise<number>;     // 0 when exempt/unknown country
// GET /organizations/:id/tax-rates → { data: TaxRateOption[] }   (org members)
// derived(): taxRates: TaxRateOption[]
```
- Entity columns: `id uuid`, `country char(2)`, `rate decimal(5,2)`, `label_key varchar(20)`, `valid_from date`, `valid_to date null` (exclusive), `created_at`, unique `(country, label_key, valid_from)`.

- [ ] **Step 1: Failing tests (service, repo mocked with seed rows):**
  - DE taxable → `[{19,'standard'},{7,'reduced'},{0,'zeroNotTaxable'}]` (identical to today, order preserved).
  - any country with `vatExempt !== false` → `[{0,'zero'}]`; CH exempt → `[{0,'zero'}]` too (non-registered CH org: products are 0 and print nothing — Task 10 handles printing).
  - CH taxable at 2026-12-05 → `[{8.1,'standard'},{2.6,'reduced'},{3.8,'special'},{0,'exempt'}]`.
  - Review Focus 4: CH org `timezone 'Europe/Zurich'`: at `2027-12-31T22:30Z` includes 3.8; at `2028-01-01T00:10+01:00` excludes it.
  - unknown country taxable → `[{0,'zero'}]`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** entity, migration with seed (DE rows `valid_from 2007-01-01`; CH rows per Global Constraints; CH `exempt` row rate 0 `valid_from 2024-01-01`), service (local date via org timezone, default `Europe/Berlin`), controller, `derived()`. Move `products.service.allowedTaxRates` and menu-import to the service.
- [ ] **Step 4: Run** unit tests and `TEST_ORDERS_DATABASE_URL=… pnpm test tax-rates.db` (migration + seed + query) — PASS.
- [ ] **Step 5: Commit** `feat(vat): tax rates from the database with validity dates`

### Task 8: Super-admin rate maintenance and rate succession job

**Files:**
- Create: `src/modules/tax-rates/tax-rates-admin.controller.ts`, `tax-rate-succession.job.ts`
- Test: `tax-rates-admin.spec.ts`, `tax-rate-succession.job.spec.ts`

**Interfaces:**
- Produces: `GET /admin/tax-rates`, `POST /admin/tax-rates` (`{country, rate, labelKey, validFrom}` — closes the current open row of the same country+label with `valid_to = validFrom`), `POST /admin/tax-rates/:id/close` (`{validTo}`). No update/delete. Super-admin guard as in `admin.controller.ts`; `AdminAuditLog` entry per change.
- Job: `@Cron(CronExpression.EVERY_HOUR)` `TaxRateSuccessionJob.run(now = new Date())`.

- [ ] **Step 1: Failing tests:**
  - creating CH standard 8.5 from 2030-01-01 closes the 8.1 row with `valid_to 2030-01-01`; creating with `validFrom` in the past → 400.
  - job at a moment where a CH org's local date ≥ successor `valid_from`: products, Pfand types and token types of that org with `taxRate`/`vatRate` = old rate and same label move to the new rate; order items untouched; one org audit log entry per org (action `tax_rate_succeeded`); running twice changes nothing (idempotent); a DE org is untouched.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `feat(vat): admin maintenance and automatic rate succession`

### Task 9: Country VAT rules in the tax computation

**Files:**
- Create: `src/common/vat/country-vat-rules.ts`
- Modify: `src/modules/print-jobs/receipt-tax.util.ts` (`buildReceiptTax`, `orderTaxTotal`), `src/common/utils/pfand-policy.ts`, `src/modules/pfand-types/dto/create-pfand-type.dto.ts:14,35`, `pfand-types.service` (rate validation), `src/modules/refunds/refund-calc.ts:341,366`, `src/modules/tokens/token-rules.ts` (help/validation text per country), `assistant/menu-import/menu-extraction.schema.ts:110,180`, `assistant/menu-import/dto/apply-menu-import.dto.ts:92`, `database/entities/menu-import.entity.ts:43`, `agent-tools/tools/catalog.tools.ts:149,241,732-736`
- Test: `receipt-tax.util.spec.ts` (extend), `pfand-types` spec, `refund-calc.spec.ts`, `menu-import` spec

**Interfaces:**
- Produces:
```ts
export interface CountryVatRules { pfandTaxable: boolean; tipsTaxable: boolean; exemptPrintsRate: boolean }
export function vatRulesFor(country: string | null | undefined): CountryVatRules;
// DE (and default): { pfandTaxable: true, tipsTaxable: true /* TrinkgeldAG as today */, exemptPrintsRate: true }
// CH: { pfandTaxable: false, tipsTaxable: false, exemptPrintsRate: false }
buildReceiptTax(items, discountAmount, vatExempt, tip, serviceFee, rules?: CountryVatRules, rounding?: number): ReceiptTax;
orderTaxTotal(items, discountAmount, vatExempt, serviceFee, rules?: CountryVatRules, rounding?: number): number;
```
  `rules` defaults to DE rules so every existing caller/golden test is unchanged.

- [ ] **Step 1: Failing tests:**
  - CH rules: order beer 5.00 @8.1 + Pfand 2.00 → one tax line rate 8.1 gross 5.00 (Pfand excluded); DE same input → Pfand at its type's rate as today.
  - CH: tip `toClub: true` → not taxed; DE unchanged.
  - CH: item at rate 0 with label `exempt` → no tax line for rate 0 (`tax_lines` omits it; `tax_rate` not set to 0).
  - Pfand type for CH org: `vatRate` must be null/omitted; any value → 400; DE accepts only rates from `TaxRatesService.allowedFor`.
  - `refund-calc` fallback without goods uses `standardRateFor(org)` (DE → 19, CH → 8.1); with CH rules tips-only refund → 0 VAT.
  - service-fee tax rate default (`receipt-tax.util.ts`, `serviceFeeTaxRate` null) uses `standardRateFor(org)`; built-in template fallback `tax_rate|default("19")` is removed (templates print only `tax_lines` / `tax_rate` from data).
  - token type create for a CH org without `kind` → `multi_purpose`; `single_purpose` with a single rate allowed; CH help text names *Wertgutschein*/*Leistungsgutschein* and ESTV Example 4.
  - menu-import schema accepts the org's allowed rates (CH: 8.1, 2.6, 0); prompt text for CH says "Speisen/alkoholfreie Getränke vor Ort 8.1, reiner Take-away 2.6, Alkohol immer 8.1; 3.8 nie" (exact copy in the CH prompt variant).
- [ ] **Step 2–4:** Run (FAIL) → implement (pass `vatRulesFor(org.country)` from every caller of `buildReceiptTax`/`orderTaxTotal`: `orders.service.ts:1840`, `device-api.controller.ts:2239`, `payments-batch.service.ts:418`, `order-print.service.ts:707`, receipts) → run (PASS, DSFinV-K specs unchanged).
- [ ] **Step 5: Commit** `feat(vat): country VAT rules (Swiss Pfand, tips, exempt)`

### Task 10: Swiss receipt content

**Files:**
- Modify: `src/modules/print-jobs/receipt-tax.util.ts:66-79` (`vatExemptNotice(vatExempt, country)`), `src/modules/receipts/receipt-blocks.ts:141-142`, `print-jobs/builtin-templates.ts` (notice + MWST label + header VAT number), `print-jobs/receipt-labels.ts` (`organizationPrintBlock` adds `vat_number`), `events/purchase-master-data.ts:49-54` (`isValidVatId(value, country)`), organization settings `vatId` check
- Test: `receipt-tax.util.spec.ts`, `builtin-templates.spec.ts`, `purchase-master-data.spec.ts`

**Interfaces:**
- Produces: `vatExemptNotice(vatExempt: boolean | undefined, country: string | null | undefined)`; print data `organization.vat_number?: string` (only when org is VAT-registered and has `vatId`); print data `tax_label: 'MwSt' | 'MWST'` (CH → `MWST`).

- [ ] **Step 1: Failing tests:**
  - `vatExemptNotice(true,'CH')` → `{}`; `('DE')` → notice as today.
  - `isValidVatId('CHE-123.456.789 MWST','CH')` true; `'CHE-123.456.789 TVA'` true; `'CHE-123.456.789 VAT'` false; `'CHE123456789'` false; DE ids unchanged.
  - receipt template render (CH, VAT-registered): header contains `CHE-123.456.789 MWST`; tax line `enth. MWST 8.1%:`; CH non-registered: no line containing `MWST`, `MwSt` or `UStG`.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `feat(receipts): Swiss receipt content (no § 19 notice, MWST number)`

### Task 11: Order rounding (`rounding_amount`)

**Files:**
- Create: `src/modules/orders/order-totals.ts`, migration `1844520000000-AddOrderRoundingAmount.ts`
- Modify: `src/database/entities/order.entity.ts` (column `rounding_amount decimal(10,2) default 0`), `orders/orders.service.ts:1811-1860`, `devices/device-api.controller.ts:2195-2245`, `online-orders/online-orders.service.ts:516-517`, `payments/payments-batch.service.ts:398-445,712`, `events/events-shop-checkout.controller.ts:266-372,674`
- Test: `order-totals.spec.ts`, `payments-batch` spec, `orders.service` spec

**Interfaces:**
- Consumes: `roundToStep` (Task 2), `orgCurrency` (Task 1), `buildReceiptTax(..., rounding)` (Task 9)
- Produces:
```ts
export function payableBeforeRounding(o: Pick<Order,'subtotal'|'discountAmount'|'pfandTotal'|'serviceFee'>): number;
export function applyOrderRounding(order: Order, currency: CurrencyDefinition): void;
// sets order.roundingAmount = roundToStep(p, step) − p and order.total = p + roundingAmount + tipAmount
```
  Tax: rounding allocated to the largest VAT share (`buildReceiptTax` `rounding` param adds it to the gross of the rate with the largest gross, like discount remainders in `refund-calc.ts:178`).

- [ ] **Step 1: Failing tests:**
  - CHF order items 12.33 → `roundingAmount 0.02`, `total 12.35`; with tip 1.00 → `total 13.35`, rounding still 0.02.
  - EUR order 12.33 → `roundingAmount 0`, `total 12.33` (no-op).
  - tax: CHF items 10.00 @8.1 + 2.33 @2.6, rounding 0.02 → 8.1 line gross 10.02.
  - Review Focus 1: batch of 3 CHF orders (4.30, 4.30, 3.70) with cashier discount 0.50 → each order re-rounded after `distributeDiscount`, every `order.total` on step, sum of totals = batch due.
  - Review Focus 2: partly paid CHF order, cancel an item → total re-rounded, open balance `total − paidAmount` on step and ≥ 0.
  - online/shop order: total includes rounding; shop checkout charges `order.total`.
- [ ] **Step 2–4:** Run (FAIL) → implement (call `applyOrderRounding` at the end of every total computation listed in Files; batch path recomputes after discount and before tip) → run (PASS).
- [ ] **Step 5: Commit** `feat(orders): 5-Rappen rounding line on CHF orders`

### Task 12: Step validation for prices and inputs

**Files:**
- Create: `src/common/currency/assert-on-step.ts`
- Modify: products (price, variant prices) create/update/upsert/CSV import, Pfand types (`amount`), token types (`unitValue`), event service fee (flat), discount vouchers (fixed `amount`), `payments/dto/batch-payment.dto.ts` handling (`amountReceived`, `tipAmount`, `discountAmount`, free-amount split parts) in `payments-batch.service.ts` and `split-payment.ts`, device order tip
- Modify: `error-codes.ts` — `AMOUNT_NOT_ON_STEP`
- Test: `assert-on-step.spec.ts`, plus one case per entry point in its existing spec

**Interfaces:**
- Produces: `assertOnStep(amount: number, currency: CurrencyDefinition, field: string): void` → throws 400 `{ code: 'AMOUNT_NOT_ON_STEP', params: { field, step } }`, message `«field» muss ein Vielfaches von CHF 0.05 sein.`

- [ ] **Step 1: Failing tests:** CHF org product price 4.32 → 400 `AMOUNT_NOT_ON_STEP` field `price`; 4.35 ok; EUR org 4.32 ok; batch `amountReceived 20.02` CHF → 400; `tipAmount 0.50` ok; voucher 3.03 CHF → 400; CSV import row `4,32` CHF → row error.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `feat(currency): CHF prices and payment inputs in 0.05 steps`

### Task 13: Split-by-items payments and refunds with rounding

**Files:**
- Modify: `src/modules/payments/split-payment.ts` (`planSplitPayment`), `src/modules/refunds/refund-calc.ts`, `refunds.service.ts:~919`
- Test: `split-payment.spec.ts`, `refund-calc.spec.ts`, `refunds` spec

**Interfaces:**
- Consumes: `splitToStep`, `roundToStep` (Task 2)

- [ ] **Step 1: Failing tests:**
  - CHF order 12.30 (items 4.32, 4.32, 3.66, rounding −0.02): pay items 1 → part 4.30; then item 2 → 4.30; last item settles → 3.70; parts sum 12.30; none rejected as "above open balance".
  - Review Focus 3: CHF order total 12.30 refund item 4.32 → refund 4.30; second → 4.30; third (last) → 3.70; `refunded_amount` = 12.30, never above `total − tip`.
  - EUR: unchanged amounts (4.32, 4.32, 3.66).
- [ ] **Step 2–4:** Run (FAIL) → implement (part that settles the order / last refund takes the remainder) → run (PASS).
- [ ] **Step 5: Commit** `feat(payments): rounding-aware split and refund amounts`

### Task 14: Server-quoted payable total and post-charge mismatch

**Files:**
- Modify: `src/modules/payments/dto/batch-payment.dto.ts` (`expectedTotal?: number`), `payments-batch.service.ts`, `devices/device-api.controller.ts` (new `POST /device/orders/quote` returning `{ data: { orders: [{id, total, roundingAmount}], due, tip, currency } }` for `{orderIds, discountAmount?, tipAmount?}` without persisting)
- Modify: `error-codes.ts` — `PAYABLE_TOTAL_MISMATCH`
- Test: `payments-batch` spec, `device-api` quote spec

**Interfaces:**
- Produces (client contract): quote endpoint above; batch DTO `expectedTotal`. Behaviour: cash (and any not-yet-charged method) with `expectedTotal ≠ server due` → 409 `PAYABLE_TOTAL_MISMATCH` with `params.due`; `sumup_terminal`/`card` (already charged) → booked with the charged amount, payment `metadata.totalMismatch = { expected, due }`, org audit log `payment_total_mismatch`, order flagged (`metadata.reviewRequired = true`).

- [ ] **Step 1: Failing tests:** quote for CHF orders equals what the batch then books; cash with stale `expectedTotal` → 409; SumUp payment with mismatch → 201, payment saved with `metadata.totalMismatch`, audit entry written; no `expectedTotal` (old till) → behaves as today.
- [ ] **Step 2–4:** Run (FAIL) → implement (quote reuses the batch computation in a non-persisting mode — extract `computeBatch(orders, dto, currency)` from `payments-batch.service.ts`) → run (PASS).
- [ ] **Step 5: Commit** `feat(payments): server-quoted totals; never reject charged cards`

### Task 15: Built-in templates and org-template patching

**Files:**
- Modify: `src/modules/print-jobs/builtin-templates.ts` (all `|currency` calls, `Rundung` row, MWST label/number from Task 10), add `withCurrency(source)`, `withRoundingRow(source)` used by `agentTemplateMap` (`:859-878`)
- Test: `builtin-templates.spec.ts`

**Interfaces:**
- Produces (agent contract): templates call `|currency(currency.ascii)` after `{% set currency = currency|default({'ascii':'EUR','short':'EUR','format':{'decimalSeparator':',','groupSeparator':'.','symbolFirst':False}}) %}` at the top; narrow layouts use `{% if 'currency_short' is filter %}…|currency_short{% else %}…|currency(currency.ascii){% endif %}`; data key `rounding_amount` (number), row `Rundung:` printed when ≠ 0, directly above the total row.

- [ ] **Step 1: Failing tests** (render with a Jinja-compatible check already used in `builtin-templates.spec.ts`; if it only does string checks, assert on the source):
  - every built-in template source contains the `currency|default(` guard and no bare `|currency }}`/`|currency)` without argument.
  - Review Focus 5: render receipt with data lacking `currency` → `GESAMT:` row ends with `EUR` (agent fallback path).
  - `agentTemplateMap` on an org-generated template `{{ total|currency }}` → patched to `{{ total|currency(currency.ascii) }}` and gains the `Rundung` row before `GESAMT`; a template already containing `rounding_amount` is not patched twice.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `feat(print): currency-aware templates with Rundung row`

### Task 16: SumUp currency

**Files:**
- Modify: `devices/device-api.controller.ts:1571`, `devices/dto/sumup-checkout.dto.ts:12` (deprecate `currency`), `sumup/sumup-api.service.ts:387-391` (`minor_unit` from registry), `sumup/sumup.service.ts` (connect/test: fetch merchant profile, compare currency), `event-notifications/event-checklist.ts` (checklist item)
- Modify: `error-codes.ts` — `SUMUP_CURRENCY_MISMATCH`
- Test: `sumup.service` spec, `sumup-integration-guard.spec.ts`, `event-checklist` spec

- Also modify: `events/events-shop-public.controller.ts` — public shop event payload gains `organizationCountry: string | null` (for the shop's TWINT badge, design §6a).

- [ ] **Step 1: Failing tests:** public shop payload of a CH org has `organizationCountry === 'CH'` (DE org `'DE'`, no country `null`); reader checkout for a CHF org sends `currency: 'CHF'` even if the body says `EUR`; connecting a SumUp account whose merchant profile currency is EUR to a CHF org → 400 `SUMUP_CURRENCY_MISMATCH` (message names both currencies); checklist shows a blocking item when stored profile currency ≠ org currency.
- [ ] **Step 2–4:** Run (FAIL) → implement (merchant profile endpoint `GET /v0.1/me` → `merchant_profile.currency`? verify the field in SumUp docs; store `settings.sumup.merchantCurrency`) → run (PASS).
- [ ] **Step 5: Commit** `feat(sumup): server-side currency and merchant currency check`

### Task 17: Machine-facing contracts, exports and reports

**Files:**
- Modify: `mcp/mcp-server.factory.ts:23`, `mcp/mcp-docs.ts:32`, `agent-tools/tools/catalog.tools.ts` (`multipleOf` from currency step), `products/product-csv.ts:118` (strip registry symbols/codes), `orders/orders-export.service.ts:257-262` (columns `rounding_amount`, `currency`), webhook order payload (`rounding_amount`), `reports/reports.service.ts` and `dsfinvk/cashbook.service.ts` read paths (rounding total figure), Pfand report per event (collected, refunded, net) for CH orgs
- Test: corresponding specs

- [ ] **Step 1: Failing tests:** MCP instructions for a CHF org say `Money is CHF (0.05 steps)`; CSV import parses `CHF 4.50`, `Fr. 4.50`, `4.50`; orders CSV has `rounding_amount` column (EUR rows `0.00`); webhook payload contains `rounding_amount`; report for a CHF event returns `roundingTotal` and `pfand: { collected, refunded, net }`; EUR reports unchanged apart from `roundingTotal: 0`.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `feat: currency-aware MCP, agent tools, exports and reports`

### Task 18: Final verification

- [ ] Run `pnpm lint && pnpm build && pnpm test` — all green; golden DSFinV-K/TSE specs unmodified (`git diff --stat origin/main -- src/modules/dsfinvk src/modules/tse` shows only intended non-golden changes, no fixture edits).
- [ ] Run DB specs with `TEST_ORDERS_DATABASE_URL` (tax-rates, tokens, dsfinvk, online-prepayment, pfand-returns) — green.
- [ ] Regenerate OpenAPI (`docs/openapi*.{json,yaml}`) with the project's existing script and commit.
- [ ] Commit `chore: openapi for CHF support`.
