# CHF Support — Printer Agent Implementation Plan (2 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `openeos-printer-agent` format money from the currency the API sends with every job, and bring its built-in templates in line with the API's (Rundung row, MWST label/number, per-rate gross for Swiss receipts) — without changing a single byte of German output.

**Architecture:** `|currency` becomes a Jinja `pass_context` filter that reads the job's `currency` descriptor; a plain helper keeps the formatting logic testable. The three money templates are re-synced from the API's built-ins. Golden files captured *before* any change pin German output.

**Tech Stack:** Python ≥3.11, Jinja2 ≥3.1.6 <4, pytest (`python -m pytest`), ruff (line 120, E/F/W/I), mypy strict.

**Spec:** `openeos-api/docs/superpowers/specs/2026-12-05-chf-support-design.md` §6. API contract: `openeos-api` branch `docs/chf-support-design` (commit `150796d` or later): `src/common/currency/format-money.ts` (formatting rules), `src/modules/print-jobs/builtin-templates.ts` (templates to mirror). Follow-ups: `docs/superpowers/plans/2026-12-05-chf-support-api-execution-log.md` ("Carry to agent plan").

**Repo:** `/home/joschi/git/github.com/OpenEOS-Project/openeos-printer-agent` (remotes `origin` = OpenEOS-Project, `fork` = joschi36). Work on a feature branch; never push to main.

## Global Constraints

- German output byte-identical for every built-in template, every width, with and without the `currency` key (EUR descriptor: ascii `EUR`, decimal `,`, group `.`, symbol after → `1.234,50 EUR`).
- CHF descriptor: ascii `CHF`, decimal `.`, group `'`, symbol first → `CHF 1'234.50`; negative: `CHF -3.60` (minus on the number, not the symbol) and `-3,60 EUR`.
- Printers use CP437: output must stay ASCII (use `currency.ascii`, never `symbol`/`short`). No `currency_short` filter (dropped, design §6).
- Old API versions send no `currency`: output must be exactly today's.
- The positional `symbol` argument keeps working (API templates call `|currency(currency.ascii)`); when a descriptor mapping is present it wins.
- A non-mapping `currency` value (string/None) falls back to the positional symbol or EUR — never prints an amount without a unit.
- mypy strict and ruff must pass (`python -m ruff check .`, `python -m ruff format --check .`, `python -m mypy src`).

## Review Focus

1. Job queued by an old API (no `currency`, no `rounding_amount`, no `tax_label`) rendered by the new agent → identical to today. → golden test in Task 1/3.
2. `currency` present but a string (API bug or legacy) → amount still carries a unit (`EUR`/symbol arg). → Task 2 test.
3. 32-column (58 mm) CHF receipt with large amounts and a negative refund line → no line wider than `cols`. → Task 3 width test.
4. CH registered receipt with two VAT rates → one line per rate with its gross, no `19` anywhere. → Task 3 test.
5. Server template (pushed by the API) still overrides built-ins and renders with the new filter. → Task 2 test via `update_server_templates`.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/money_format.py` (new) | `format_money(value, *, symbol, decimal_sep, group_sep, symbol_first, decimals) -> str` — pure |
| `src/template_engine.py` | `currency` filter becomes `pass_context`; registers it |
| `src/templates/receipt.jinja2`, `refund_receipt.jinja2`, `order_ticket.jinja2` | re-synced with the API built-ins |
| `tests/golden/` (new) | captured golden outputs (`*.txt`) + payload fixtures (`*.json`) |
| `tests/test_money_format.py`, `tests/test_golden_templates.py` (new) | unit + golden tests |

### Task 1: Capture German golden files (before any code change)

**Files:**
- Create: `tests/golden/payloads/*.json`, `tests/golden/de/*.txt`, `tests/test_golden_templates.py`, `tests/golden/capture.py` (script)

**Interfaces:**
- Produces: `GOLDEN_CASES: list[tuple[str, str, int]]` (template name, payload file, columns) in `tests/test_golden_templates.py`; helper `render_case(template, payload, columns) -> str`.

- [ ] **Step 1: Write DE payload fixtures** — build from `tests/conftest.py` `sample_print_job`: `receipt_de_vat.json` (two rates 19/7 with `tax_lines`), `receipt_de_exempt.json` (`vat_exempt_notice`), `receipt_de_tokens.json` (tokens + change), `refund_de.json`, `order_ticket_de.json`; each also in a `_nocurrency` variant (no `currency` key) and a `_eur` variant (`currency` = EUR descriptor).
- [ ] **Step 2: Write `tests/golden/capture.py`** that renders every case at columns 32, 42, 48 with the *current* engine and writes `tests/golden/de/<template>__<payload>__<cols>.txt`.
- [ ] **Step 3: Run it on the unchanged code** — `python tests/golden/capture.py` — and commit the golden files.
- [ ] **Step 4: Write `test_de_golden_byte_identical`** (parametrized over all cases incl. `_eur` variants): `assert render_case(...) == (GOLDEN / name).read_text()`.
- [ ] **Step 5: Run** `python -m pytest tests/test_golden_templates.py -q` — Expected: PASS (captures equal current output).
- [ ] **Step 6: Commit** `test: golden files for German template output`

### Task 2: Context-aware `|currency`

**Files:**
- Create: `src/money_format.py`, `tests/test_money_format.py`
- Modify: `src/template_engine.py:5,46-54,79`, `tests/test_template_engine.py:5,20-28`

**Interfaces:**
- Produces:
```python
def format_money(value: float | int | str, *, symbol: str = "EUR", decimal_sep: str = ",",
                 group_sep: str = ".", symbol_first: bool = False, decimals: int = 2) -> str
@pass_context
def _filter_currency(ctx: Context, value: Any, symbol: str | None = None, decimals: int = 2) -> str
```
  `_filter_currency`: if `ctx.get("currency")` is a mapping → use its `ascii`, `format.decimalSeparator`, `format.groupSeparator`, `format.symbolFirst`, `minorUnits`; else `format_money(value, symbol=symbol or "EUR")` with German separators. Non-numeric input → `str(value)` (today's behaviour).

- [ ] **Step 1: Failing tests** (`tests/test_money_format.py`):
```python
assert format_money(10.5) == "10,50 EUR"
assert format_money(1234.56) == "1.234,56 EUR"
assert format_money(0) == "0,00 EUR"
assert format_money(-3.6) == "-3,60 EUR"
assert format_money(1234.5, symbol="CHF", decimal_sep=".", group_sep="'", symbol_first=True) == "CHF 1'234.50"
assert format_money(-3.6, symbol="CHF", decimal_sep=".", group_sep="'", symbol_first=True) == "CHF -3.60"
assert format_money(-0.001) == "0,00 EUR"  # no "-0,00"
```
  Filter tests (render `{{ 12.5|currency }}` etc. through `TemplateEngine`): no `currency` → `12,50 EUR`; `|currency("CHF")` without descriptor → `12,50 CHF` (old-API behaviour); CHF descriptor + `|currency(currency.ascii)` → `CHF 12.50`; `currency="CHF"` (string) → `12,50 EUR`; server template pushed via `update_server_templates` uses the new filter.
- [ ] **Step 2: Run** `python -m pytest tests/test_money_format.py tests/test_template_engine.py -q` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `format_money` (port the rounding/negative rules of the API's `format-money.ts`: format `abs(value)` rounded half-up to `decimals`, group thousands, prefix `-` to the number) and the filter; update `TestFilters` to import `format_money` for the plain cases.
- [ ] **Step 4: Run** the tests above + `tests/test_golden_templates.py` — Expected: PASS (German golden unchanged).
- [ ] **Step 5: Run** `python -m ruff check . && python -m ruff format --check . && python -m mypy src` — Expected: clean.
- [ ] **Step 6: Commit** `feat: currency filter reads the job's currency descriptor`

### Task 3: Re-sync built-in money templates with the API

**Files:**
- Modify: `src/templates/receipt.jinja2`, `refund_receipt.jinja2`, `order_ticket.jinja2`
- Test: `tests/test_golden_templates.py`, `tests/test_template_engine.py`

**Interfaces:**
- Consumes: Task 2 filter. Source of truth: the `RECEIPT_TEMPLATE`, `REFUND_RECEIPT_TEMPLATE`, `ORDER_TICKET_TEMPLATE` strings in `openeos-api/src/modules/print-jobs/builtin-templates.ts` (branch `docs/chf-support-design`): copy their Jinja bodies verbatim (the API file states the agent built-ins are kept identical). This brings: `CURRENCY_DEFAULT` guard line, `|currency(currency.ascii)`, `Rundung:` row above the total when `rounding_amount` ≠ 0, `tax_label` (`MwSt`/`MWST`) instead of hardcoded `MwSt`, `organization.vat_number` header line, per-rate gross for MWST receipts, and removes `tax_rate|default("19")` (receipt.jinja2:84).

- [ ] **Step 1: Write CH payload fixtures** `receipt_ch_registered.json` (CHF descriptor, `tax_label: "MWST"`, `organization.vat_number: "CHE-123.456.789 MWST"`, `tax_lines` 8.1 % gross 10.02 / 2.6 % gross 2.33, `rounding_amount: -0.02`), `receipt_ch_unregistered.json` (CHF, no tax keys), `refund_ch.json` (negative amounts).
- [ ] **Step 2: Failing tests:**
  - `test_ch_registered_receipt`: contains `CHE-123.456.789 MWST` exactly once (header), `enth. MWST 8.1% auf CHF 10.02:` (match the API template wording), `Rundung:` directly above `GESAMT:`, `CHF` totals, no `19`, no `EUR`.
  - `test_ch_unregistered_receipt`: no line contains `MWST`, `MwSt`, `UStG`, `CHE-`.
  - `test_ch_widths`: for 32/42/48 columns and all CH fixtures, every line ≤ `cols` (Review Focus 3).
  - `test_old_api_job_unchanged`: `_nocurrency` DE fixtures equal the Task 1 golden files (Review Focus 1).
- [ ] **Step 3: Run** — Expected: FAIL.
- [ ] **Step 4: Copy the three template bodies** from the API source (adapt only the Jinja macro/`cols` header if the agent's differs — the golden DE test decides).
- [ ] **Step 5: Run** `python -m pytest -q` — Expected: PASS, DE golden byte-identical.
- [ ] **Step 6: Commit** `feat: built-in templates mirror API (Rundung, MWST, per-rate gross)`

### Task 4: Final verification and release notes

- [ ] Run `python -m pytest -q --cov=src`, `python -m ruff check .`, `python -m ruff format --check .`, `python -m mypy src` — all green.
- [ ] Add a CHANGELOG/README note: "Formats amounts from the job's currency (CHF support). Requires no API change; older APIs print as before."
- [ ] Bump `src/version.py` minor version (0.4.0 → 0.5.0) only if the repo's release practice does so in feature PRs (check git log); otherwise leave for the release.
- [ ] Commit `chore: CHF support notes`; push branch to `fork`, open a draft PR.
