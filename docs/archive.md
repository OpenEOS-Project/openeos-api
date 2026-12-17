# Long-term archive (S3-compatible object storage)

Fiscal files that must be retained for years are written to the private
storage of the API (`PRIVATE_STORAGE_DIR`, in the container `/app/private`).
The optional long-term archive copies them, checksum-verified and
write-protected, into any S3-compatible object storage (IONOS, AWS S3,
Hetzner, MinIO, Ceph RGW, …). It is **off by default**: without the
`ARCHIVE_S3_*` variables nothing changes.

## 1. What is archived

| Kind (`archive_objects.kind`) | Source | Local file | Key in the bucket |
| --- | --- | --- | --- |
| `tse_export` | `tse_exports` (status `downloaded`) | `<TSE_EXPORT_DIR>/<org>/<serial>/<period>_<random>.tar` | `<prefix>tse-exports/<org>/<serial>/…tar` |
| `dsfinvk_closing` | `cash_point_closings.export_file_path` | `<TSE_EXPORT_DIR>/<org>/dsfinvk/Z<nr>_<date>_<random>.zip` | `<prefix>tse-exports/<org>/dsfinvk/…zip` |
| `tax_office_receipt` | `tax_office_notifications.receipt_path` (not `test_mode`) | `<PRIVATE_STORAGE_DIR>/tax-office-notifications/<org>/<id>-<random>.pdf` | `<prefix>tax-office-notifications/<org>/…pdf` |

`TSE_EXPORT_DIR` defaults to `<PRIVATE_STORAGE_DIR>/tse-exports`. The key
mirrors the local layout, so a restore is a plain `aws s3 sync` back into
the private storage.

Not archived: assistant menu imports (`menu-imports/`, deleted after 24 h).
Signed TSE transactions, cash book entries and the DSFinV-K source rows
live in the database and are covered by the database backup.

The TSE plugin keeps no files: it streams exports to the core
(docs/plugins.md, section 8), the core stores them.

## 2. How it works

Every 10 minutes one API instance (Redis cron lock `archive-sync`):

1. **Discovers** source rows with a stored file and no `archive_objects`
   row and inserts one (`pending`). This is also the **backfill**: files
   that existed before the archive was switched on are picked up in batches
   of 500 per kind and run.
2. **Uploads** due rows (max. 100 per run):
   - reads the local file and compares SHA-256 (and size) with the value
     recorded when the file was created. A mismatch is never uploaded; the
     row becomes `failed` and an error is logged.
   - `HEAD` on the key: if the object already exists with the same SHA-256
     (upload succeeded, database update was lost) it is adopted.
   - `PUT` with `Content-MD5`, signed payload hash (SigV4), metadata
     (`x-amz-meta-sha256`, `kind`, `organization-id`, `source-id`,
     `event-id`, `period-from`, `period-to`) and Object Lock
     (`x-amz-object-lock-mode`, `x-amz-object-lock-retain-until-date`).
   - `HEAD` again to verify size and checksum; then the row becomes
     `uploaded` with `uploaded_at`, `retain_until`, `lock_mode`,
     `version_id`, `etag`. `tse_exports` and `cash_point_closings` get
     `archived_at` and `archive_ref = s3://<bucket>/<key>` (or
     `s3:archive_objects/<id>` if that exceeds 255 characters).
   - Errors (network, 5xx, 403 …) keep the row `pending` and retry with
     backoff (5 min, doubling, max. 12 h); from the 5th attempt the log line
     is an error.
3. **Removes local copies** only with `ARCHIVE_KEEP_LOCAL=false`, after a
   fresh `HEAD` confirms the object, and for TSE exports only once the
   export was deleted at the TSE provider (`remote_deleted_at`).

Nothing is ever deleted from the bucket by the API.

**Retention date.** § 147 Abs. 4 AO: the period starts at the end of the
calendar year (German time) the record belongs to (TSE export: end of the
export period, DSFinV-K: business date, Kassenmeldung: submission). Objects
are locked until 1 January of `year + ARCHIVE_RETENTION_YEARS + 1`, e.g. a
TSE export of December 2026 with 10 years until 2037-01-01.

**Downloads** (TSE export, TSE ZIP bundle, DSFinV-K closing, Kassenmeldung
receipt) read the local file first. If it is missing, the API fetches the
archived copy, checks its SHA-256 and serves it. `downloadable` in the TSE
export list is also `true` when only the archived copy exists.

## 3. Configuration

| Variable | Meaning | Default |
| --- | --- | --- |
| `ARCHIVE_S3_ENDPOINT` | S3 endpoint URL, e.g. `https://s3.eu-central-1.ionoscloud.com` | – (archive off) |
| `ARCHIVE_S3_REGION` | Signing region as listed by the provider (IONOS: `de` for `s3.eu-central-1.ionoscloud.com`, `eu-central-4` for `s3.eu-central-4.ionoscloud.com`, …) | `us-east-1` |
| `ARCHIVE_S3_BUCKET` | Bucket name | – |
| `ARCHIVE_S3_ACCESS_KEY_ID` | Access key | – |
| `ARCHIVE_S3_SECRET_ACCESS_KEY` | Secret key (never logged) | – |
| `ARCHIVE_S3_FORCE_PATH_STYLE` | `true`: `https://host/bucket/key` (MinIO, local stores). `false`: `https://bucket.host/key` | `false` |
| `ARCHIVE_S3_PREFIX` | Optional key prefix, e.g. `prod/` (one bucket for several installations) | empty |
| `ARCHIVE_RETENTION_YEARS` | Years after the end of the calendar year (1–30) | `RETENTION_FISCAL_ARCHIVE_YEARS`, else 10 |
| `ARCHIVE_OBJECT_LOCK` | `compliance`, `governance` or `off` (no lock headers; a bucket default retention still applies) | `governance` |
| `ARCHIVE_KEEP_LOCAL` | `false`: delete the local copy after a verified upload | `true` |

Endpoint, bucket and both keys must be set together; half a configuration
stops the start with an error, so a typo cannot silently switch the archive
off. At start the API logs the bucket and checks the bucket's Object Lock
configuration (error in the log if a lock mode is configured but the bucket
has none — uploads would fail with `InvalidRequest`).

**Lock modes.** `compliance`: nobody, not even the root account or the
provider, can shorten the retention or delete the object version until the
date — the right mode for GoBD production use. `governance`: the same, but
a user with the special permission (`s3:BypassGovernanceRetention`) can
override it — good for a trial period. Test with `governance` (or a
separate test bucket), switch to `compliance` for production. Objects keep
the mode they were uploaded with.

## 4. Operations: setting up the bucket (IONOS example)

1. **Create the bucket with Object Lock enabled.** Object Lock can only be
   switched on when the bucket is created; it cannot be added later and
   cannot be switched off. It turns on versioning automatically.
   - IONOS DCD → *Object Storage* → *Create bucket*, region Frankfurt
     (user-owned bucket: endpoint `s3.eu-central-1.ionoscloud.com`,
     region `de`; contract-owned bucket: `s3.eu-central-4.ionoscloud.com`,
     region `eu-central-4`; Berlin: `eu-central-2` / `eu-central-3`) — set
     `ARCHIVE_S3_ENDPOINT`/`ARCHIVE_S3_REGION` to that pair. Tick
     *Object Lock*.
   - or with the AWS CLI:
     ```sh
     aws s3api create-bucket --bucket openeos-archive \
       --object-lock-enabled-for-bucket \
       --endpoint-url https://s3.eu-central-1.ionoscloud.com
     ```
2. **Default retention (optional, recommended as a safety net):** mode
   `COMPLIANCE`, e.g. 10 years. The API sets an explicit per-object date,
   the default only applies to objects uploaded without one. The DCD
   allows up to 365 days; set longer values via the API:
   ```sh
   aws s3api put-object-lock-configuration --bucket openeos-archive \
     --object-lock-configuration '{"ObjectLockEnabled":"Enabled","Rule":{"DefaultRetention":{"Mode":"COMPLIANCE","Years":10}}}' \
     --endpoint-url https://s3.eu-central-1.ionoscloud.com
   ```
3. **Access key for the API only**, with as few rights as the provider
   allows: `s3:PutObject`, `s3:GetObject`, `s3:GetObjectRetention`,
   `s3:GetBucketObjectLockConfiguration`, `s3:ListBucket` (for HEAD on
   missing keys) — no `s3:DeleteObject`, no
   `s3:BypassGovernanceRetention`, no bucket policy rights. On IONOS use a
   bucket policy that limits the key's user accordingly. Keep the root
   credentials out of the server.
4. **No lifecycle rule that deletes or expires current versions.**
   Lifecycle cannot remove locked versions anyway, but a rule could create
   delete markers that hide objects. If you add one, limit it to
   *noncurrent versions* older than the retention period, or to incomplete
   multipart uploads. Do not enable replication *from* this bucket (IONOS:
   not possible with Object Lock).
5. **Encryption:** IONOS encrypts at rest (SSE-S3). The archive does not
   add client-side encryption; access is limited by the key.
6. Set the variables in the API `.env` (see `.env.prod.example`) and
   restart. Watch the log for `Archive storage on: …` and
   `Archive run: … uploaded`. The first run backfills all existing files.
7. **Monitoring:** `GET /api/admin/tse/alerts` (super admin) returns `data.archive` with counts per status, the oldest waiting upload, the last upload and up to 20 rows needing attention. Or in SQL: `SELECT status, count(*) FROM archive_objects GROUP BY 1;`
   — `failed` rows need a human (`last_error`); `pending` rows with many
   `attempts` mean the store is unreachable or the key lacks rights.

**Costs/size:** a TSE export is ~1 KiB per TSE log message (one sale =
start + finish = ~2 KiB; a table order with separate payment ~4 KiB). A
festival with 5,000 sales is ~10–20 MB of TSE exports plus a few hundred
KiB of DSFinV-K ZIPs — the archive stays small; storage costs are
dominated by the minimum price, not by volume.

**Restore:** `aws s3 sync s3://<bucket>/<prefix>tse-exports/ <PRIVATE_STORAGE_DIR>/tse-exports/`
(and `tax-office-notifications/`), owner uid 1001. The database rows keep
their relative paths, so nothing else needs changing.

**Legal hold / longer retention:** if a tax audit extends the retention
(§ 147 Abs. 3 Satz 5 AO), extend the date of the affected objects
(`put-object-retention`, extending is allowed in compliance mode) or set a
legal hold. Shortening is not possible.

## 5. Notes

- The local private storage keeps working as before and stays in the
  server backup. With `ARCHIVE_KEEP_LOCAL=true` (default) the archive is an
  additional, immutable copy at a second location.
- Switching the archive off later stops uploads and the download fallback;
  rows and objects stay.
- Changing the bucket or prefix later does not move existing objects; rows
  keep their old `object_key`/`bucket`.
