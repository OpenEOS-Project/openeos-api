# OpenEOS provider plugins (protocol v1)

Some integrations are not part of the open-source core. They run as
separate services ("plugins") next to the API and are reached over the
internal network via HTTP/JSON. The core only knows a generic interface
(for example `TseProvider`) and talks to whatever plugin is configured.

| Plugin kind      | Core env vars                                         | Core interface        |
| ---------------- | ----------------------------------------------------- | --------------------- |
| Cloud TSE        | `TSE_PLUGIN_URL`, `TSE_PLUGIN_SECRET`                 | `TseProvider`         |
| Kassenmeldung    | `KASSENMELDUNG_PLUGIN_URL`, `KASSENMELDUNG_PLUGIN_SECRET` | defined by the core module that uses it |

Without the variables the feature is simply not available (self-hosted
default). Plugins are closed-source products of the hosted service; anyone
can write their own plugin against this protocol.

## 1. Transport

- Plain HTTP on an internal network (Docker network, never exposed through
  the reverse proxy). TLS is optional (`https://` base URLs work).
- Base URL per plugin, e.g. `TSE_PLUGIN_URL=http://openeos-tse-plugin:8080`.
  All paths are versioned: `/v1/...`. The core appends paths to the base URL.
- JSON in both directions (`Content-Type: application/json; charset=utf-8`),
  except binary payloads (section 8).
- Field names are `camelCase`. Timestamps: Unix seconds (number) where they
  come from a device/authority (TSE log time), otherwise ISO 8601 strings.
  Unknown response fields must be ignored by the core (additive changes are
  not breaking).

## 2. Authentication

Every request except `GET /v1/health` carries the shared secret:

```
Authorization: Bearer <PLUGIN_SECRET>
```

- One secret per plugin (`TSE_PLUGIN_SECRET`, `KASSENMELDUNG_PLUGIN_SECRET`),
  at least 32 random bytes (`openssl rand -hex 32`). The plugin is
  configured with the same value (`PLUGIN_SECRET`).
- The plugin compares in constant time and answers `401` with error code
  `E_PLUGIN_UNAUTHORIZED` on mismatch. `GET /v1/health` may be called without
  the header (container health checks) but must not reveal secrets; with a
  valid header it may return more detail.
- Rotation: the plugin may accept a comma-separated list of secrets
  (`PLUGIN_SECRET=new,old`) during a rollout.

Per-call credentials of the upstream system that the core stores (e.g. the
access token of a single TSE) are sent in dedicated headers (see the
plugin-specific section), never in the URL.

## 3. Request ids and logging

- The core sends `X-Request-Id: <uuid>` on every call. The plugin logs it,
  echoes it in the response header and forwards it upstream if the upstream
  supports it.
- If the upstream returns its own request/correlation id, the plugin returns
  it as `X-Upstream-Request-Id` (and in error bodies as `upstreamRequestId`).
  The core stores the upstream id where it needs one for support cases
  (e.g. `tse_transactions.start_request_id`); otherwise its own id.
- `X-Upstream-Duration-Ms` (optional): time spent upstream.
- **Never log secrets**: no `Authorization` header, no credential headers
  (`X-Tse-Token` …), no upstream passwords/tokens, no request bodies that
  contain personal or tax data. Log: method, path (with ids), status, error
  code, durations, request ids.

## 4. Health

`GET /v1/health` → `200`

```json
{
  "name": "tse-example",
  "kind": "tse",
  "version": "1.4.2",
  "protocol": 1,
  "capabilities": ["usage_report", "deactivated_info"],
  "ready": true,
  "checks": { "config": "ok", "upstream": "ok" }
}
```

- `name`: short provider id, stored by the core (e.g. `tse_units.provider`,
  max 20 chars).
- `kind`: `tse` | `kassenmeldung`.
- `protocol`: highest protocol major version supported.
- `capabilities`: optional features (plugin-specific lists below). The core
  only calls optional endpoints if the capability is listed; plugins answer
  `501 E_NOT_SUPPORTED` otherwise.
- `ready: false` (still `200`) when configuration is incomplete; the core
  then reports the feature as unavailable. Use `503` only if the process
  itself is unhealthy. The health check must be cheap (no paid upstream calls).

## 5. Errors

Every non-2xx response has this body:

```json
{
  "error": {
    "code": "E_TSE_DISABLED",
    "kind": "request",
    "message": "TSE is disabled",
    "retryable": false,
    "operation": "startTransaction",
    "upstreamStatus": 400,
    "upstreamRequestId": "8d1c…"
  }
}
```

- `code`: stable machine code (`E_…`, max 60 chars). Plugin-specific code
  lists below; unknown codes must be tolerated by the core.
- `kind` decides how the core reacts; the HTTP status mirrors it:

| kind            | HTTP | meaning                                                     |
| --------------- | ---- | ----------------------------------------------------------- |
| `auth`          | 401  | upstream credentials wrong/revoked (`E_PLUGIN_UNAUTHORIZED` = plugin secret wrong) |
| `not_found`     | 404  | job / device / resource unknown upstream                    |
| `request`       | 400/409 | business error, a retry does not help                    |
| `validation`    | 422  | request does not match the schema (bug in the caller)       |
| `unavailable`   | 503  | upstream down, maintenance, rate limit, network error       |
| `timeout`       | 504  | no upstream answer within the deadline (outcome unknown!)   |
| `not_supported` | 501  | endpoint/capability not offered by this plugin              |
| `internal`      | 500  | bug or unexpected upstream response                         |

- `retryable`: a later retry may succeed (`unavailable`, `timeout`).
- Messages are short, English, without secrets or personal data.
- If the core cannot reach the plugin at all it treats this like
  `unavailable` (`E_NETWORK`); if the plugin does not answer within the
  deadline like `timeout` (`E_TIMEOUT`).

## 6. Timeouts and retries

- The core sets the deadline per call and tells the plugin:
  `X-Timeout-Ms: 5000`. The plugin must finish (success or `timeout`
  error) a bit before that (recommended: deadline − 250 ms for the upstream
  call). Without the header the plugin uses its own default.
- The core's HTTP timeout equals the deadline; a missing answer becomes
  `E_TIMEOUT`.
- **The plugin does not retry non-idempotent upstream calls** (signing,
  creating devices, submissions). It may retry idempotent reads once if the
  deadline allows. Retry policy for business operations stays in the core
  (it knows budgets, outages and receipts).
- Keep-alive connections from plugin to upstream are strongly recommended
  (signing latency).

## 7. Idempotency

- Operations that create billable or legally relevant objects accept
  `Idempotency-Key: <string ≤ 100 chars>` (the core uses its own row id,
  e.g. the `tse_units.id`).
- A plugin that receives the same key again within 24 h for the same
  endpoint returns the stored first response (status + body) instead of
  repeating the upstream call. An in-memory store is acceptable for a
  single-instance plugin; the core additionally persists returned job ids
  before it continues, so a lost key cache only matters for crashes between
  the upstream call and the response.
- Endpoints that require the header say so; others ignore it.

## 8. Binary payloads (PDF, TAR …)

- Downloads are streamed, never base64 in JSON:
  `200`, `Content-Type: application/x-tar` / `application/pdf` /
  `application/octet-stream`, `Content-Length` if known,
  `Content-Disposition: attachment; filename="…"` optional,
  `X-Content-Sha256: <hex>` optional.
- The core writes to a temporary file, hashes while streaming (SHA-256),
  checks `Content-Length`/`X-Content-Sha256` if present and only then
  renames the file. A broken stream = failed download, the core retries
  later. Errors before the first byte use the JSON error format.
- Uploads from core to plugin (e.g. a PDF attachment): small files
  (≤ 1 MB) may be sent as base64 in a JSON field ending in `Base64`
  (`"pdfBase64": "…"`); larger files as `application/octet-stream` body with
  metadata in query/headers.

## 9. Versioning

- `/v1` is stable: only additive changes (new endpoints, new optional
  fields, new codes, new capabilities).
- Breaking changes get `/v2`; a plugin may serve both for a transition.
- Deployment order: plugin first (it must accept old and new core
  requests), then the API.

---

## TSE plugin (`kind: "tse"`)

Implements the core interface `TseProvider`
(`src/modules/tse/provider/tse-provider.ts`). The plugin holds the
platform-level upstream credentials (vendor/credit account, product
type) in its own env. Per-TSE credentials are created by the plugin,
returned **once** to the core, stored encrypted by the core
(`tse_units.access_token_enc`) and sent back on every TSE call:

```
X-Tse-Serial: <serialNumber>
X-Tse-Token:  <accessToken>
```

The plugin does not need its own database.

Capabilities: `usage_report` (`GET /v1/usage`), `deactivated_info`
(`GET /v1/tse?deactivated=true` works for disabled TSEs without the token,
e.g. via a vendor API), `credit_info` (`GET /v1/credit`).

### Endpoints

| Method & path | Body / query | Response |
| --- | --- | --- |
| `POST /v1/tses` (Idempotency-Key required) | `{ "metadata": "≤512 bytes" }` | `202 { "creationId", "productType" }` |
| `GET /v1/tses/creations/:creationId` | – | `{ "status": "pending"\|"success"\|"failure", "serialNumber", "accessToken", "errorCode", "errorMessage" }` — success with token is returned at most once by some upstreams; afterwards `404 E_JOB_NOT_FOUND` |
| `GET /v1/tse` | creds; `?deactivated=true` | `TseInfo` (below) |
| `POST /v1/tse/disable` | creds | `204` — permanent; `400 E_TSE_DISABLED` if already disabled |
| `GET /v1/tse/clients` | creds | `{ "items": ["OEOS-…"] }` |
| `POST /v1/tse/clients` | creds; `{ "clientId" }` | `204`; `409 E_CLIENT_ALREADY_REGISTERED` |
| `DELETE /v1/tse/clients/:clientId` | creds | `204` |
| `POST /v1/tse/transactions` | creds; `{ "clientId", "processType", "processData" }` | `TransactionResponse` (start) |
| `POST /v1/tse/transactions/:number/update` | same | `TransactionResponse` |
| `POST /v1/tse/transactions/:number/finish` | same | `TransactionResponse` |
| `GET /v1/tse/transactions/started` | creds | `{ "items": [12, 13] }` (transaction numbers) |
| `GET /v1/tse/clients/:clientId/last-transaction` | creds | `TransactionResponse` (expensive, recovery only) |
| `GET /v1/tse/exports` | creds | `{ "items": [ExportStatus] }` |
| `POST /v1/tse/exports` | creds | `202 { "id" }`; `409 E_EXPORT_ALREADY_IN_PROGRESS` / `E_EXPORT_RESULT_PENDING` |
| `GET /v1/tse/exports/:id` | creds | `ExportStatus` |
| `GET /v1/tse/exports/:id/file` | creds | TAR stream (section 8) |
| `DELETE /v1/tse/exports/:id` | creds | `204` (permanent; only after the core stored the file); `404 E_JOB_NOT_FOUND` if gone |
| `GET /v1/usage?year=&month=` | – | `UsageReport` (capability `usage_report`) |
| `GET /v1/credit` | – | `{ "state", "remainingTses", "validProductTypes" }` (capability `credit_info`) |

`processData` is plain UTF-8 text (DSFinV-K process data); the plugin
encodes it for the upstream. `processType` e.g. `Kassenbeleg-V1`.

Types:

```ts
interface TransactionResponse {
  transactionNumber: number;
  signatureCreationTime: number; // unix seconds, TSE log time
  signatureCounter: number;
  signatureValue: string; // base64
}
interface ExportStatus {
  id: string;
  createdAt: number | null; // unix seconds
  status: 'pending' | 'success' | 'failure';
  downloadable: boolean; // file can be fetched via /file
  filename: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}
interface TseInfo {
  serialNumber: string; // hex
  certificationId: string | null; // BSI-K-TR-…
  publicKey: string | null; // base64
  certificate: string | null; // DER base64, first cert of the chain
  signatureAlgorithm: string | null;
  logTimeFormat: string | null;
  healthState: string | null; // starting|started|stopped|defect
  initializationState: string | null; // uninitialized|initialized|disabled
  createdAt: number | null; deactivatedAt: number | null;
  certificateExpirationDate: number | null;
  storageCapacity: number | null; storageUsed: number | null;
  numStartedTransactions: number | null; maxStartedTransactions: number | null;
  createdSignatures: number | null;
  numRegisteredClients: number | null; maxRegisteredClients: number | null;
  maxUpdateDelay: number | null; softwareVersion: string | null;
  productType: string | null; creditClientId: string | null;
  transactionSignaturesPerMonth: Record<string, number>;
  productTypeUsage: object | null; // provider-specific quota info, shown in the UI
  metadata: string | null;
}
interface UsageReport {
  createdTses: { tseSerialNumber: string; productType: string }[];
  activeTses: { tseSerialNumber: string; productType: string; autoTopUps: number | null }[];
  deactivatedTses: { tseSerialNumber: string; productType: string }[];
}
```

Error codes the core reacts to: `E_TSE_DISABLED`,
`E_CLIENT_ALREADY_REGISTERED`, `E_EXPORT_ALREADY_IN_PROGRESS`,
`E_EXPORT_RESULT_PENDING`, `E_JOB_NOT_FOUND`, `E_CREDIT_TOKEN_TERMINATED`,
`E_PRODUCT_TYPE_INVALID`, `E_CREDIT_TOKEN_TSE_LIMIT_REACHED`,
`E_TSE_DEFECT` (unavailable, not retryable), `E_TIMEOUT`, `E_NETWORK`.
Others are stored and shown as-is.

Recommended deadlines (set by the core via `X-Timeout-Ms`): transactions
5 s (bounded by the sign budget), administration 15 s, export file
download 10 min.

---

## Kassenmeldung plugin (`kind: "kassenmeldung"`)

Endpoints are defined together with the core module that uses them and
must follow sections 1–9 (auth, `/v1`, error format, idempotency for
submissions, binary handling for PDF receipts/protocols). Document them in
this file under this heading.
