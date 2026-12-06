# SDD ledger — plan: docs/superpowers/plans/2026-12-05-chf-support-api.md

Spec: docs/superpowers/specs/2026-12-05-chf-support-design.md (+ 2026-12-05-ch-vat-research.md)
Worktree: openeos-api/.claude/worktrees/chf-support-design, branch worktree-chf-support-design (push target: fork docs/chf-support-design)
Start commit: ab135af

## Pre-flight scan

| Pair / task | Shared file or interface | Finding |
|---|---|---|
| T1→T2..T17 | currency/index.ts exports (currencyOf, orgCurrency, formatMoney, allowedCurrencies) | consistent names/types |
| T2→T11,T13 | roundToStep, splitToStep | consistent |
| T5↔T6 | PLATFORM_CURRENCY in src/common/currency; T6 guard regex `currency: 'EUR'` | guard also hits DTO swagger examples (create/update-organization.dto `example: { currency: 'EUR' }`) → R1 |
| T7→T9 | TaxRatesService.standardRateFor | consistent |
| T9↔T11 | buildReceiptTax/orderTaxTotal `rounding?` param | T9 declares, T11 tests → R2 |
| T9↔T10↔T15 | builtin-templates.ts | sequential edits, no conflict |
| T4↔T7 | organization-view.service derived() | sequential, no conflict |
| T11↔T14 | payments-batch.service.ts | sequential, no conflict |
| T12↔T13 | split-payment.ts | sequential, no conflict |
| T3/T7/T11 | migration timestamps 1844500000000 < 1844510000000 < 1844520000000 (latest existing 1844400000000) | ok |
| T1 self | -3.60 formatting vs "prefix - to number" | agrees |
| T2 self | vectors vs half-away-from-zero | agrees |
| T11 self | 10.00@8.1 + 2.33@2.6 → +0.02 on 8.1 line | agrees |
| T13 self | "items 4.32, 4.32, 3.66, rounding −0.02" sums to 12.30 (rounding 0) | defect → R3 |
| T14 self | route `POST /device/orders/quote` | must match existing device controller prefix → R4 |
| T16 self | "verify the field in SumUp docs" | → R5 |
| other tasks self | text consistent | ok |

Ruling R1: T6 guard ignores lines containing `example` (swagger/DTO examples) — they document the API, not money output — cost if wrong: one missed literal in an example.
Ruling R2: T9 adds `rules` (and `rounding = 0` default no-op is allowed); T11 implements and tests rounding allocation — keeps T9 reviewable alone — cost: none.
Ruling R3: T13 test data uses items 4.32, 4.32, 3.68 (sum 12.32 → total 12.30, rounding −0.02); expected parts/refunds 4.30, 4.30, 3.70 — the plan's intended case — cost: none.
Ruling R4: T14 quote route uses the device controller's existing route prefix + `/orders/quote` — cost: web plan must use the actual path.
Ruling R5: T16 implementer first checks what sumup-api.service already calls; uses a merchant-profile currency field it can confirm (code or SumUp docs); if unconfirmable, the check skips with a logged warning and is reported as a concern — cost: mismatch detected only at first payment.

## Environment
- No global pnpm: use `export npm_config_cache=$TMPDIR/npm-cache; npx -y pnpm@10 …` or `./node_modules/.bin/jest`, `./node_modules/.bin/tsc`, `./node_modules/.bin/eslint`, `./node_modules/.bin/nest build`.
- Baseline (ab135af): Test Suites 233 passed, 30 skipped; Tests 2704 passed, 307 skipped. bcrypt native build skipped (ignored build scripts).
- No TEST_ORDERS_DATABASE_URL available → *.db.spec.ts skip; DB tests are written but run later.
- Untracked sandbox dotfiles at worktree root (.bashrc etc.) — stage files by name, never `git add -A` / `git add .`.
- Commits need signing → run `git commit` outside the sandbox (dangerouslyDisableSandbox) — implementers: if commit fails with gitsign key error, report it; controller commits.

## Tasks
Process note: implementers stage only; controller commits (signed, unsandboxed) before the review package.
Task 1: dispatched (BASE ab135af, implementer agent a8a895b247e187291, sonnet)
Task 1: implementer DONE, committed 9cc3f44; review dispatched (agent a15658df92448df07, sonnet)
Ruling (T1 ⚠️ EUR identical): existing API literals use ASCII space before € — formatMoney matches; former Intl de-DE paths (receipt-document.ts) used U+00A0 — visually identical, accepted — cost: byte diff in PDFs only.
Minor parked (T1): shallow freeze, NaN untested, extra edge tests — polish, no action.
Task 1: complete (commits ab135af..9cc3f44, review clean)
Task 2: dispatched (BASE 9cc3f44, sonnet, agent ac55c5f27946b9ca1)
Ruling (T2): plan assertion isOnStep(0.1+0.2,0.05)===false was wrong (0.30 on step) — accepted implementer's `true` + off-step replacement case — cost: none.
Task 2: committed ebe8a19; review dispatched (sonnet)
Minor parked (T2): double rounding for steps like 0.10, zero-step guard, splitToStep negative last part undocumented — irrelevant for 0.05/0.01; revisit if a third currency adds another step.
Task 2: complete (commits 9cc3f44..ebe8a19, review clean)
Task 3: dispatched (BASE ebe8a19, sonnet, agent a7ac45f85f4b37fcc)
Task 3: committed 0e7604f (15 files, +915); review dispatched (opus — larger integration diff)
Task 3 review: Needs fixes — Important: org admin can store settings.currencyOverride via POST /organizations (free-form create settings).
Ruling (T3 ⚠️ support country change has no money-movement lock): intended — design says support must set the matching currency in the same step; support path is the audited exception (audit records before/after) — cost: support can change currency after money movement, visible in audit.
Ruling (T3 ⚠️ TDD order on create/update/hasMoneyMovement): accepted; tests exist and pass; DB-level proof deferred to DB spec run.
Task 3: minor (deferred): update-path lock race window (check outside tx)
Task 3: minor (deferred): hasMoneyMovement counts failed/pending payments (safe side; document or filter)
Task 3: minor (deferred): create error params.currency JSON-quoted
Task 3: minor (deferred): currencyOverride never cleared even when override picks an allowed currency
Task 3: minor (deferred): admin override saves whole entity, audit not in same tx
Task 3: minor (deferred): test-payment test only mocks; needs a DB spec for hasMoneyMovement
Task 3: minor (deferred): currencyNotAllowed error built 3x (shared helper)
Task 3: fix round 1/5 (1 addressed, 0 open — create drops client currencyOverride; commits 0e7604f..58c0f2e)
Task 3: complete (commits ebe8a19..58c0f2e, review clean after 1 fix round)
Task 4: dispatched (BASE 58c0f2e, sonnet, agent adf4835bfadcc765d)
Task 4: committed 7412f60; review dispatched (sonnet)
Task 4: minor (deferred): create() extra org lookup (select id,settings only); create() branches untested; spec noise (void printJobRepository, casts)
Task 4: complete (commits 58c0f2e..7412f60, review clean)
Task 5: dispatched (BASE 7412f60, sonnet, agent a3c900c70107a7f32)
Task 5: committed a1b74a9; review dispatched (sonnet)
Task 5: minor (deferred): possible unused `organization` var in unlock-cancellation; audit/email paths at event-billing :167/:183 untested
Task 5: complete (commits 7412f60..a1b74a9, review clean)
Task 6: dispatched (BASE a1b74a9, sonnet; carries Ruling R1; agent a5bc3cb6fb4416c1b)
Ruling (T6): EUR thousands grouping now "1.234,50 €" (was "1234,50 €" in literal messages) — standard German format, Intl paths already grouped — cost: tiny visible change for EUR amounts ≥1000 in messages.
Task 6: committed b5da586 (20 files); review dispatched (opus)
Task 6 review: Needs fixes — Important: (1) hospitality.ts:363-364 Summe USt row euro() without s.currency; (2) allowlisted files show German-formatted money to CH (event-notification-mails local Intl de-DE formatMoney, waiter-settlements tableLabel, waiter-export Soll bar).
Task 6: minor (deferred): guard regex blind spots (' €', }€, } EUR, replace(/\./))
Task 6: minor (deferred): receiptPayload `currency` string vs withCurrency object same key
Task 6: minor (deferred): optional currency params defaulting to EUR (make required)
Task 6: minor (deferred): dispatcher/SumUp/payments-batch/waiter-cash-audit/catalog message wiring untested
Task 6: minor (deferred): catalog.tools heavy org lookup; products CSV import org lookup on dry run
Task 6: minor (deferred): receipt-document ASCII space vs NBSP wrapping in PDFs
Task 6: fix round 1 committed a7604c2 (10 files); scoped re-review dispatched (sonnet)
Task 6: fix round 1/5 (2 addressed, 0 open — hospitality Summe USt currency; allowlisted files via formatMoney/formatAmount; commits b5da586..a7604c2)
Task 6: minor (deferred): settlementPrintData/summaryPrintData optional currency default EUR (make required); no CHF wiring test for settlement print / waiter CSV; formatCount in event mails uses de-DE grouping for counts
Task 6: complete (commits a1b74a9..a7604c2, review clean after 1 fix round)
Task 7: dispatched (BASE a7604c2, sonnet)
User instruction (2026-12-05): review critical stuff with Fable 5.2 → task reviews for T7, T9, T10, T11, T12, T13, T14, T15, T16 use model `fable`; final whole-branch review uses `fable` (covers completed T1–T6). T8, T17 reviews: sonnet. Scoped re-reviews of fix rounds on critical tasks: fable too.
Task 7: committed 9528d0d (20 files, agent aaf1ef7592f91eb14); review dispatched (fable)
Docs: b7c12a3 TWINT badge (spec 6a, plan T16 adds organizationCountry to public shop payload) — user request.
Task 7: ⚠️ carried to T18: migrations + tax-rates.db spec never run against Postgres (no DB here, CI doesn't set TEST_ORDERS_DATABASE_URL) — must run before merge.
Task 7: minor (deferred): valid_from boundary untested in unit spec; derived() returns [] silently without service; stale comment device-api.controller.ts:267-271; LABEL_ORDER duplicates TAX_LABEL_KEYS + no CHECK on label_key (relevant to T8); String(row.validFrom) fake defensiveness; entity export under wrong heading; empty tax_rates in sync-only dev DBs
Task 7: complete (commits a7604c2..9528d0d, review clean)
Task 8: dispatched (BASE b7c12a3, sonnet)
User instruction (2026-12-05): implementers use model `opus` from now on (T9+ and fresh fix-round implementers); T8 implementer stays sonnet (already running; rounds 1-3 resume it). Saved to project memory (subagent-models.md).
User instruction (2026-12-05): "review fable 5.2 for complex stuff" → T8 and T17 reviews also fable (supersedes sonnet). All remaining task reviews, scoped re-reviews of them, and the final review: fable.
Global: rule moved to ~/.claude/CLAUDE.md (user: "all projects"); project memory entry removed.
Task 8: committed b58eb3f (10 files, agent addcf7b358c517b6a); review dispatched (fable)
Task 8 review: Needs fixes — Critical: create uses `validTo: null` where → throws under invalidWhereValuesBehavior (500 always), fake hid it. Important: (1) job re-applies all past successions forever (A→B→A rewrites hourly, rate-only matching drift); (2) create with no open row has no overlap/gap check (seeded CH special 3.8 closed 2028-01-01).
Task 8: fix round 1 committed b54f8a7 (5 files); scoped re-review dispatched (fable)
Task 8: fix round 1/5 (3 addressed, 0 open — no null where-value + fakes reject null + DB spec; collapse-per-label succession; overlap reject/gap bridge; commits b58eb3f..b54f8a7)
Task 8: minor (deferred): label tie-break when same rate ended under two labels (first in TAX_LABEL_KEYS wins); job loads full orgs of every country with tax rows hourly; job spec find fakes don't reject null; rejection tests assert only exception type; CH rows keep 3.8 after 2028-01-01 until successor (product validation/UI must cope); commit subject says IsNull but code uses find+filter
Task 8: complete (commits b7c12a3..b54f8a7, review clean after 1 fix round); ⚠️ DB spec create/close → T18
Task 9: dispatched (BASE b54f8a7, opus, agent a248fe8c3ae17e15d)
Task 9: committed a3ab4f4 (38 files); review dispatched (fable)
Task 9 review: Needs fixes — Critical: Pfand-type validation via allowedFor → exempt DE / no-country orgs only [0], web form always sends 19 → 400 on create/edit; stored 0 stays after VAT switch. Important: standardRateFor returns 0 for no-country orgs → service fee/tip VAT dropped for VAT-liable country-less orgs, receipt vs stored total diverge.
Ruling (T9, plan-text conflict): brief said "allowed by the country rules"/"standard rate of the org's country" literally via allowedFor/standardRateFor; spec anti-goal "no visible change for EUR/DE" is binding → (a) Pfand-type rate validation for non-CH: country's rates ignoring vatExempt; no/unknown country → legacy [19,7,0], default 19; CH: rate hidden (null/0). (b) one helper "country standard rate" ignoring vatExempt, legacy 19 for no/unknown country, used for service-fee default, tip-refund fallback, legacy fee print — cost: none for DE; CH unchanged.
Ruling (T9, spec gap found in review minor 1): design says `special` 3.8 % is hidden from products → products validation (T7 allowedTaxRates) and menu-import schema/validation exclude `special` — cost: CH accommodation sellers can't pick 3.8 on products (intended).
Task 9: minor (deferred): products.service:638-645 creates Pfand types via repo with entity default 19 (CH shows 19, tax-safe); tipFallbackRate duplicates tipByRate weights; redundant vatRulesFor/org lookups; tokenKindHelp unused + defaultTokenKind constant; @Optional TaxRatesService silent 19 fallback; redundant @ValidateIf; dropped-rate products reported "unvollständig"
Task 9: fix round 1 committed 1c15545 (17 files); scoped re-review dispatched (fable)
Task 9: fix round 1/5 (3 addressed, 0 open — DE Pfand validation ignoring vatExempt + legacy [19,7,0]; countryStandardRate helper at 3 sites; `special` hidden from products/menu import; commits a3ab4f4..1c15545)
Task 9: minor (deferred): countryStandardRate returns 19 when a known country has no valid standard row (admin misconfig); menu-import apply-time special filter untested; seeded specs use new Date() → stop exercising 3.8 filter after 2028; unused vatExempt param in order-print spec
Carry to T17: Pfand vatRate Swagger text (create-pfand-type.dto.ts:29) + create_pfand_type tool text (catalog.tools.ts:731) say "one of org's rates (GET tax-rates)" — wrong for exempt DE (endpoint [0], service accepts 19/7/0).
Carry to web plan: web Pfand form hardcodes 19/7/0 and always sends vatRate → CH Pfand create/edit 400 until the field is hidden for CH.
Task 9: complete (commits b54f8a7..1c15545, review clean after 1 fix round)
Task 10: dispatched (BASE 1c15545, opus, agent a0359a911961ae0c5)
Task 10: committed 07a08f1 (19 files); review dispatched (fable)
Task 10 review: Needs fixes — Important: CH token receipts use German VAT wording (registered: "8.1 % USt", "Par. 3 Abs. 15 UStG", order receipt token notes "USt mit dieser Einloesung"; non-registered: "Mehrzweck-Gutschein, nicht steuerbar"), order-print.service.ts:1352-1366, receipt-tax.util.ts:351-356.
Task 10: minor (deferred): test title "nothing about VAT" omits MWST; three "is CH" helpers (receiptTaxLabel, usesSwissVatNumber, isSwiss); receiptVatNumber prints invalid stored value as-is + org creation vatId unvalidated; stale byte-identical comment builtin-templates.ts:9-11 (until agent repo updated); template spec source-only
Task 10: fix round 1 committed 8c6a7d3 (4 files); scoped re-review dispatched (fable)
Task 10: fix round 1/5 (1 addressed, 0 open — Swiss token wording; commits 07a08f1..8c6a7d3)
Task 10: minor (deferred): receiptTokenBlock country optional default DE (single caller passes it); Swiss detection via receiptTaxLabel()==='MWST' duplicated; reprint after VAT-status change can show MWST line on now-unregistered CH org (pre-existing pattern, DE same)
Task 10: complete (commits 1c15545..8c6a7d3, review clean after 1 fix round)
Task 11: dispatched (BASE 8c6a7d3, opus, agent a74ad1fae8a34c56b)
Task 11: committed 0d62df7 (16 files, migration 1844540000000); review dispatched (fable)
Carry to T13: refund-calc.orderComposition puts rounding on largest goods rate vs tax rule allowing fee rate — align. (superseded: aligned in T11 fix round 1, see ruling)
Task 11 review: Needs fixes — Important: restricted (single-purpose/article-restricted) tokens can't cover positive rounding → tokens-only settlement of CHF order throws TOKEN_NOT_ELIGIBLE (payments-batch dueCents rounded vs item openCents unrounded; allocateTokens puts rounding in `other`).
Ruling (T11, spec deviation): design says rounding VAT follows "the same rule refund-calc uses" → buildReceiptTax's rounding allocation adopts orderComposition's goods-only largest-rate rule (first in item order on ties, as orderComposition) via a shared helper used only for the rounding portion; orderComposition itself unchanged (feeds TSE) — cost: none for DE (rounding 0).
Ruling (T11, token sales not rounded): no productive CHF orgs exist → no legacy off-step CHF token types; T12 unitValue validation keeps token sales on step — accepted without code — cost: an admin-created off-step CHF token type before T12 deploy (impossible in practice).
Task 11: minor (deferred): refunds notifyOrder lacks roundingAmount (till stale after cancellation); silent EUR default currency params in refunds.service/device-api (make required; cancelItems/cancelOrder/createRefund wiring untested); float === tie-break in receipt-tax.util:194 (moot after ruling if helper compares cents); batch discount recompute vs subtract (comment/assert); shop rounding unbounded (clamp < step); order-totals wraps roundToStep for cents (export toCents); payableBeforeRounding used to sum subtotal
Carry to T17: ORDER_EXAMPLE (orders.openapi.ts) lacks roundingAmount.
Task 11: fix round 1 committed 44adc09 (8 files); scoped re-review dispatched (fable)
Task 11: fix round 1/5 (2 addressed, 0 open — rounding bucket for eligible tokens; shared goods-only rounding rate helper, orderComposition behaviour-identical (400k random inputs); commits 0d62df7..44adc09)
Ruling (T11, accepted knowingly): residual TOKEN_NOT_ELIGIBLE in mixed-rate orders paid only with ≥2 restricted token types where slack sits on the non-largest-rate single-purpose type — narrow, fails before booking, workaround 1.00 cash — cost: rare cashier friction.
Carry to T13: tie-break order dependence — payments-batch loads items without ORDER BY (payments-batch.service.ts:394-396) vs receipt createdAt ASC → load items ORDER BY createdAt ASC (and same in other loaders feeding roundingRateOf) — do NOT change orderComposition's rule.
Task 11: minor (deferred): two comments still say "zum groessten Anteil" (receipt-tax.util.ts:284, order-print.service.ts:734); fee-only order rounding gets no tax (no path creates it); restricted tokens can't cover per-item discount remainder (pre-existing, EUR too)
Task 11: complete (commits 8c6a7d3..44adc09, review clean after 1 fix round)
Task 12: dispatched (BASE 44adc09, opus, agent ac7f74c79ad3fb242)
Task 12: committed 26e3a64 (30 files); review dispatched (fable)
Carry to T13: /payments/split amountReceived not step-validated (till derives it from off-step item sums) — validate once item parts are rounded; free-amount "exactly settles the order" exception can be dropped once parts are rounded.
Carry to T17: CSV import can't parse "CHF 4.35" (already in T17 brief).
Ruling (T12): update echoing a stored legacy off-step value is rejected (no "changed values only" compare) — no productive CHF orgs exist, so legacy off-step CHF values can't exist; same for legacy off-step token types/fixed vouchers — cost: friction only after a manual currency switch with existing off-step data.
Carry to T14: payments-batch step check on tip/discount (payments-batch.service.ts:320) also rejects already-charged methods (sumup_terminal/card) — design says charged cards never rejected → T14 must book+flag instead of 400 for charged methods.
Task 12: minor (deferred): check order step-before-method-allowed (400 vs 403); extra org lookups + repeated "load org → orgCurrency" (4x); CSV off-step row matching existing product in skip mode → error not skip; CSV row matching legacy off-step Pfand rejected; private assertOnStep shadows import (discount-vouchers); doc comment "0 zaehlen nicht"; messages carry DTO keys; upsert_products preview lacks step check (T17); brittle positional-undefined specs
Task 12: complete (commits 44adc09..26e3a64, review clean)
Task 13: dispatched (BASE 26e3a64, opus; carries R3 + T11/T12 carries; agent a3f597e2f35dfdd7e)
Task 13: committed c07cdc9 (9 files); review dispatched (fable)
Carry to web plan: till must charge the server-booked split part (not the raw item sum).
Task 13 review: Needs fixes — Important: (1) inItemOrder sort of refund input to orderComposition changes DE refund VAT/TSE composition in discount-remainder ties (reproduced: 19%/7% flip) — fix: sort only when stepCents > 1; DE spec pinning tie case. (2) refund `amount` mode not step-checked → off-step CHF refunds, last item refund throws REFUND_EXCEEDS_REFUNDABLE.
Ruling (T13, deviation): split rule is cumulative floor (part = floor(P_after) − floor(P_before), settling part takes remainder), not "item sum rounded" — forced by carried finding 1 + R3; parts deviate −4..+6 ct from item sum — accepted — cost: Task 2 splitToStep vectors don't describe server booking; web till must send item sum and charge the booked amount (or quote the part) → carry to web plan.
Task 13: minor (deferred): 0.05 left open after cancelling unpaid rest (partly paid, no unpaid item; payable as free amount); settling assumption breaks when item added after settlement with positive rounding (PAYMENT_EXCEEDS_REMAINING, clean); tokens can't cover up to 4 ct floor rest (TOKEN_NOT_ELIGIBLE, same class as T11 ruling); per-rate drift in item refunds (total nets, per-rate doesn't); admin OrderItemPayment.amount rows unrounded + stale SplitPlan comment; floorToStep duplicated; inItemOrder comparator non-transitive without ids; test gaps (CHF multi-qty parts, refunds with discount, partial-qty refunds); legacy off-step Pfand/fee/discount → settling part off-step
Note: reviewer scratch dir /var/tmp/claude-1000/t13-review/ left (delete denied) — told user.
Task 13: fix round 1 committed 28a3943 (3 files); scoped re-review dispatched (fable)
Task 13: fix round 1/5 (2 addressed, 0 open — DE refund order guard stepCents>1 + DE tie spec; amount-mode step check; commits c07cdc9..28a3943)
Task 13: minor (deferred): DE tie spec covers only `before` composition site, not `after` (partial cancellation); payments.controller refund-single-payment passes computed refundable as amount mode → step error possible on off-step legacy CHF payment; repeated orgCurrency(organization) calls
Task 13: complete (commits 26e3a64..28a3943, review clean after 1 fix round)
Task 14: dispatched (BASE 28a3943, opus; carries R4 + T12 carry; agent acfc11add4f612b49)
Task 14: committed 451332a (13 files, migration 1844550000000 orders.metadata); review dispatched (fable)
Quote route (for web plan): POST /api/device-api/orders/quote → {data:{orders:[{id,total,roundingAmount}],due,tip,tokenAmount,currency}}; due incl. tip excl. tokens; till charges due and sends it as expectedTotal.
Ruling (T14 concern 4): create-and-pay in one call has nothing to quote → till computes with shared rounding helper + vectors and sends payment.expectedTotal; mismatch after charge booked+flagged — cost: client-side rounding duplication (vectors keep it identical).
Task 14 review: Needs fixes — Critical: retry of undercharged card save double-books (partly_paid treated open, no providerTransactionId dedupe; web fallback payBatch triggers it). Important: (2) create-and-pay assertOrderInputsOnStep 400 for charged card, no controller-level create-and-pay mismatch test; (3) reviewRequired not queryable/clearable, payment_total_mismatch audit only super-admin + 90-day retention.
Ruling (T14): excess-as-tip on card overcharge accepted as flagged fallback (TSE consistent, CH outside VAT) — surface to user in final summary for sign-off — cost: guest money booked as tip until refunded when cause was cancellation.
Task 14: minor (deferred): tokens+charged card can still 400 TOKEN_OVERPAYMENT (allocateTenders ignores charged); expectedTotal 0 on card → success with no payment + flagged unpaid order; client-sent payment metadata.totalMismatch survives (strip key); orderUpdated event shape reviewRequired top-level vs entity metadata; later mismatch overwrites earlier order metadata.totalMismatch; quote spec positional constructor index; BatchQuoteDto repeats validators
Task 14: fix round 1 committed c31255b (16 files); scoped re-review dispatched (fable)
Task 14: fix round 1/5 (3 addressed, 0 open — idempotent replay requestId→tx→undercharge; create-and-pay charged flagging; reviewRequired filter/stats/resolve/retention; commits 451332a..c31255b)
Ruling (T14, load-bearing for web plan): re-review case 1 (requestId match outranks different tx/method → genuine second charge dropped with 201) becomes Important once web till sends requestId → fix round 2: requestId replay only if request doesn't contradict (same method; tx ids equal or absent on one side); expose `replayed: true` in payBatch/create-and-pay responses; persistent order event when a repeat is ignored; check id-based replays (rules 1/2) before ORDER_ALREADY_PAID so multi-order retries replay instead of 409; trim-consistent tx id compare — cost: one more small round.
Task 14: fix round 2 committed 7bb307e (7 files); scoped re-review dispatched (fable). Create-and-pay field named `paymentReplayed` (accepted).
Task 14: fix round 2/5 (5 addressed, 1 new Important — partial-overlap replay fires when overlapping order fully paid; create-and-pay commits new unpaid order with success + kitchen ticket without TSE; commits c31255b..7bb307e)
Task 14: fix round 3 committed b5f29aa (4 files); scoped re-review dispatched (fable)
Task 14: fix round 3/5 (round-2 Important addressed; 1 new Important — booked tx id re-sent for uncovered order set double-books when overlapped order part-paid; plus out-of-scope sibling: create-and-pay retry w/o clientRequestId same tx creates 2nd order; commits 7bb307e..b5f29aa)
Ruling (T14 round 4): fresh implementer on fable (rounds 4-5 rule). Rule: provider tx id lookup org-wide (charged methods); found + request ⊆ booking → replay; found + not covered → 409 (new code, e.g. PAYMENT_TRANSACTION_ALREADY_BOOKED), nothing booked, create-and-pay rolls back — cost: a till re-sending a tx for other orders gets 409 (correct: charge already booked).
Task 14: fix round 4 (fresh fable implementer a98461e34c69a3aef) committed 82c1792 (9 files) after usage-guard pause; org-wide tx lookup + 409 PAYMENT_TRANSACTION_ALREADY_BOOKED + advisory lock (org, tx) + partial index on payments.provider_transaction_id (migration 1844550000000).
Ruling (T14 round 4 concern 2): org-wide tx rule also for `card` kept — openeos-web sends providerTransactionId only for SumUp (pay-result.ts:42, token-sheet sumup); manual card never carries an id, so no genuine charge can be rejected by the current till; API clients sending card ids must send unique ids (document in DTO) — cost: a third-party client typing reused receipt numbers gets 409.
Task 14: round 4 scoped re-review dispatched (fable).
Task 14: fix round 4/5 (finding + sibling addressed, probes re-run 7+ variants clean; commits b5f29aa..82c1792)
Task 14: minor (deferred): org-wide tx lookup ignores payment method (sumup_online/cash rows with same id block); rule currency-independent (EUR/DE SumUp reuse for other orders → 409, one-charge-one-request unaffected); PAYMENT_TRANSACTION_ALREADY_BOOKED has no `reason` (web keys on reason ORDER_ALREADY_PAID); dashboard POST /organizations/:id/payments can store booked id; REFUNDED payments not found by lookup (pre-existing)
Carry to T18 (MUST before merge): regenerate docs/openapi.json — CI runs `pnpm docs:check` (.github/workflows/build-push.yml:107).
Carry to web plan: handle/translate PAYMENT_TRANSACTION_ALREADY_BOOKED and PAYABLE_TOTAL_MISMATCH.
Task 14: complete (commits 28a3943..82c1792, review clean after 4 fix rounds); pushed to fork docs/chf-support-design at 82c1792.
Task 15: dispatched (BASE 82c1792, opus, agent a1f7649dcb25f2cde)
Task 15: committed 097331e (7 files); review dispatched (fable)
Ruling (T15): Rundung row on order ticket accepted (ticket total must match charge); no Rundung row on refund receipts accepted (refund lines include rounding).
Task 15 review: Needs fixes — Important: org-designed receipts of VAT-registered CH orgs print no MWST number (patchOwnTemplate carries label only; design §4b requires number in org-template send-time patch).
Ruling (T15 minor 4): drop `money_short`/`currency_short` usage from API templates — Fr. and CHF same width (no gain), and it makes EUR byte-identity on new agents depend on agent mapping — cost: none (user's "Fr. when short is needed" not needed since no width saved; registry keeps `short` for web/shop).
Ruling (T15 minor 3): legacy pre-2026-10-03 org templates with single-line `tax_rate|default("19")` can print "MWST 19%" for registered CH orgs with 2 rates — no CH orgs exist yet, so every CH org template comes from the current generator (has tax_lines) → accepted; add a pre-go-live check (no CH org template lacks tax_lines) to the rollout notes — cost: none in practice.
Task 15: minor (deferred): org-template string patches can corrupt non-generator templates (multi-line expr splice, `|currency ("CHF")` with space, own `currency` var, silent misses for total|float|currency etc., withCurrency not limited to Jinja tags) — harden (balanced-tag check, lookahead (?!\w|\s*\(), skip when source assigns currency) + check stored generatedTemplate values; CURRENCY_DEFAULT only covers undefined (null/string currency → no unit); Rundung row right-justified above centred total in org templates; tests are source-string pins only (render evidence only in reports)
Task 15: fix round 1 committed 6568777 (2 files); scoped re-review dispatched (fable)
Task 15: fix round 1/5 (2 addressed, 0 open — MWST number send-time patch for org receipts; short currency form removed; 480 DE renders byte-identical; commits 097331e..6568777)
Task 15: minor (deferred): withVatNumber lands inside a user visibility condition on the header field; placement heuristics (spacer/footer-only org refs); untested unclosed-if / outer-endif branches
Carry to T18: update design §6 (spec lines ~339-343) and API plan T15 text — API templates no longer use currency_short / `is filter`; agent plan must not mirror the short form.
Task 15: complete (commits 82c1792..6568777, review clean after 1 fix round)
Task 16: dispatched (BASE 6568777, opus; carries R5 + TWINT organizationCountry; agent a3e1754476eac886a)
Task 16: committed 12c938f (18 files); review dispatched (fable). Merchant currency: GET /v1/merchants/{code} → default_currency (from @sumup/sdk types), skip+warn if unavailable.
Carry to web plan: web still sends sumup checkout `currency: 'EUR'` (now ignored) — remove.
Carry to web plan (binding): call POST test-connection after every successful SumUp credential save and show SUMUP_CURRENCY_MISMATCH; today the check only runs on the optional "Test" button (sumup-integration.tsx:62-109).
Task 16: minor (deferred): merchantCurrency plantable via POST /organizations settings spread (only affects own checklist); failure log lacks cause for non-HTTP errors + logs twice; raw UPDATE thinly tested, lacks updated_at/deleted_at guard; stale transformer safety note (organization-settings.transformer.ts:16-17); refunds 2 decimals + "Betrag in Euro" comments; registry minorUnits test can't distinguish literal 2; stored value can go stale
Task 16: complete (commits 6568777..12c938f, review clean). SumUp merchant endpoint confirmed: developer.sumup.com/api/merchants/get default_currency.
Task 17: dispatched (BASE 12c938f, opus; carries T9/T11/T12 items; agent acdc8201df1074a4a)
Task 17: committed b45521b (30 files); review dispatched (fable, focused tests --maxWorkers=1 only). Rulings: webhook `amounts.roundingAmount` (camelCase) and CSV `Rundung`/`Währung` accepted; tool schema multipleOf 0.01 accepted (step enforced in previews/services).
Task 17: minor (deferred): cashbook roundingTotal over-counts across devices/days and mixed tenders (doc wording; cash count not affected); @Optional TaxRatesService in reports silent 19; fee fallback "as of today" re-rates historic DE rows if DE standard changes; roundingCentsByRate cast + no-goods edge; upsert_products step check before unchanged-diff; parser strictness on stockQuantity/sortOrder (1e3 → 0/null); orders CSV columns inserted mid-row (positional consumers shift); shop mail amount/€ can wrap (nowrap); tests prove wiring not SQL
Ruling (T17): tokenKindHelp not served by API — web plan shows CH token help via its own i18n (Wertgutschein/Leistungsgutschein, ESTV Example 4); remove unused export in final cleanup if final review agrees — cost: none.
Task 17: complete (commits 12c938f..b45521b, review clean)
T18 results: lint clean; nest build ok; unit 268 suites / 3149 passed; migrations (incl. 5 new) ran on podman postgres:16 (127.0.0.1:5545, container openeos-chf-verify; redis openeos-chf-verify-redis :6380) — seed + columns + index verified; OpenAPI regenerated (4 files, uncommitted) and docs:check passes; DB specs 30/32 files pass (291 tests); 5 failures: 3 pre-existing on ab135af (2 tse-auto-activation, operating-mode "DE legacy club picks cashless"), 2 REGRESSIONS: (a) AlignOrganizationCurrency adds currency EUR to orgs without key; (b) support country change w/o currency refused (operating-mode "country set once by club, then only by support"). Design §6 doc updated (no short form). Final whole-branch review dispatched (fable) on ab135af..b45521b.
FINAL REVIEW (fable): With fixes. Blockers: migration effective-currency compare; operating-mode test update (support country change must carry currency — code correct per design); commit OpenAPI. Important: migration bypasses currency lock (skip orgs w/ money movement); SumUp reader checkout step check; silent EUR/DE default params; template patch balanced-tag guard; mixed-rate CH receipts lack per-rate gross (design §4b/research §6); stale splitToStep contract; hasMoneyMovement DB spec; CHF refund tests w/ discount/partial qty.
Ruling (final): fix wave = blockers + Important 1,2,3,4,6,7,8 + Important 5 CH-only (gross per rate on CH receipts; DE byte-identical) + challenge 3 (neutralise legacy tax_rate default "19" in send-time patch for CH orgs only) + challenge 4 (CSV columns appended at end) + must-fix minors (CURRENCY_DEFAULT mapping guard, strip client metadata.totalMismatch, `reason` on PAYMENT_TRANSACTION_ALREADY_BOOKED/PAYABLE_TOTAL_MISMATCH, remove tokenKindHelp + _country param, remove findReplayByUndercharge? → NO, keep: it's the documented safety net for id-less cards; park). Challenge 1 (overcharge excess → waiter card-tip payout) → OWNER DECISION, surfaced to user with the pending sign-off; code unchanged. Challenge 5 → recorded: org-wide tx rule is an accepted EUR/DE exception (reused SumUp id now 409 instead of double-booking).
Ruling (final): other final-review minors parked (see review); before-deploy checklist goes into design §7 rollout notes.
FINAL FIX WAVE committed cd8cd8e (52 files, agent aeb162903f39b90a8): unit 3169 passed; DB specs 299 passed, 3 failed = exactly the 3 pre-existing on ab135af; OpenAPI regenerated + design doc (§6, before-deploy checklist) committed 192f445; docs:check passes. Scoped re-review of b45521b..cd8cd8e dispatched (fable).
Note: fix agent's temp files under /var/tmp/claude-1000 (base/, tpl/, *.py, *.txt) could not be deleted (rm denied) — tell user.
Task 18: started — lint/build/test capped; DB specs via throwaway podman Postgres; openapi regen; design §6 doc fix; final whole-branch review (fable).
INCIDENT 2026-12-06: user reports machine OOM-killed. /tmp (tmpfs 16G) only 56M, not ours; our scratch is /var/tmp/claude-1000 (4.9G, disk). Likely cause: full jest runs with default workers (1 per core, ts-jest 1-2 GB each) + parallel reviewer runs. RULE from now: every jest invocation in dispatches uses `--maxWorkers=2`; only one full-suite run at a time; reviewers run focused specs only with `--maxWorkers=1`. If T17 implementer died, re-dispatch with the cap.
Carry to web plan: template generator should emit a `vat_number` header line (send-time patch covers it meanwhile; patch line lands inside a user-added visibility condition if the header field is wrapped).
Carry to agent plan: `currency_short` must fall back to ascii when `short` isn't cp437-encodable (EUR '€'); used for item amounts on <42-col printers.
Task 14: minor (deferred): settleExisting paymentReplayed from status alone (paid by something else → mislabels a different charge); subset cash retry change only if last payment's order requested; commit subject says "exact" but code is subset; legacy batches without batchOrderIds + all orders open → re-booked (unreachable for pre-branch data)
Task 14: minor (deferred): replay responses lack payments[].tse/tseTransactions (no second TSE tx, correct); payment_repeat_ignored written on every retry for every requested order incl. orders outside stored booking; tx-id test also changes expectedTotal (tx condition alone not pinned); new tx id on fully paid order still 409 for charged card + create-and-pay clientRequestId retry on paid order drops payment without event (pre-existing)
Task 14: minor (deferred): rule 3 (card without ids, stored undercharge) unbounded in time + `later` guard untested; resolve reads metadata outside tx (narrow race); dev/staging DBs that ran earlier 1844550000000 lack payment_review_resolved (re-run migration); no index on orders.metadata; test_card 400 has no explicit controller test
Carry to web plan: till sends `requestId` on batch payments (idempotency key; create-and-pay uses clientRequestId); dashboard filter reviewRequired + resolve button (POST /organizations/:organizationId/orders/:orderId/review/resolve) + stats count.
Carry to web plan: create-and-pay path sends payment.expectedTotal; dashboard review hint for orders.metadata.reviewRequired / totalMismatch.
Ruling (T11): implementer's extra rule accepted — single-purpose token covers rounding only when rounding sits on the token's rate (keeps withoutSinglePurposeTax correct) — cost: possible dead end in multi-rate orders, re-review checks.
Carry to T13: item-split parts each rounded up (4.35+4.35 paid) then cancel unpaid item → total below paid → ORDER_PAID_REFUND_REQUIRED for unpaid item; T13 splitToStep remainder logic must keep paid ≤ re-rounded total.
Carry to T17: shop confirmation e-mail lacks rounding row (CHF lines vs charged total ≤0.02).
Carry to T12: token sales aren't orders → stay on step only via unitValue validation.
Ruling (T10): CH buyback footnote "Ruecktausch Wertgutschein: kein Umsatz." accepted for registered CH only; non-registered CH prints no footnote — cost: wording may need Treuhänder polish later.
Carry to agent plan + T15: agent built-in templates need tax_label/vat_number lines; org-designed templates print "MwSt" (T15 patch).
Carry to web plan: rates endpoint / org view / device payload still list `special` 3.8 for CH → web product form must hide `special` (API rejects it on product writes).
Carry to agent plan: openeos-printer-agent/src/templates/receipt.jinja2 still has tax_rate default("19").
Carry to T17: reports.service VAT report counts CH tips as taxable + SQL 19% service-fee fallback; tokenKindHelp not served by any endpoint (web plan / T17).
T18 plan note: docker + podman available → start a throwaway postgres container (rootless podman) and run all *.db.spec.ts with TEST_ORDERS_DATABASE_URL (covers T3 hasMoneyMovement, T7 migration/seed, T8 create/close).
Task 8: minor (deferred): vacuous order-items assertion; missing boundary tests (validFrom==today, ==open.validFrom); no lock on open row in create (concurrent creates → two open rows); duplicate key → 500 not 400; validFrom==today lag + Berlin "today"; job loads full orgs for far-future successions; no notifyMenuRefresh after job moves products; constant placement; stale module comment; DTOs in controller file + duplicated date regex + client() duplication
