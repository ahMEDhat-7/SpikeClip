# Azure Staging Deployment Assurance (2026-12-31)

This record captures the **verified** state of the Azure staging deployment, its
security/cost controls, and the browser verification performed against the live
public IP `https://51.107.74.80`. It is a staging assurance record, **not** a
production GO decision: the production gates in `docs/GO-LIVE-CHECKLIST.md`
still apply.

## 1. Inventory (Azure CLI verified)

| Item | Value |
|---|---|
| Subscription | `520cb806-eedc-4ddc-9c01-1b0c928a71d7` — "Azure for Students", quota `AzureForStudents_2018-01-01`, spending limit On, free-tier promotion until `2027-03-01` |
| Tenant | `78449091-f69f-475f-bde5-27266a6c8550` |
| Resource group | `spikeclip-staging-ch` (`switzerlandnorth`) |
| VM | `spikeclip-staging-vm`, `Standard_D2s_v3`, 7.8 GiB RAM, 64 GiB `StandardSSD_LRS`, static public IP `51.107.74.80`, created `2026-12-30T19:51:31Z` |
| Container stack | Docker Compose: `postgres`, `redis`, `api`, `worker-{network,compute,render,package,maintenance}`, `web`, `nginx` — 10 healthy containers |
| NSG | `spikeclip-staging-vmNSG`: TCP 22 pinned to `197.33.24.190/32`, 80 (ACME HTTP-01) and 443 open |
| Managed identity | System-assigned on the VM, `Storage Blob Data Contributor` scoped to the single `backups` container on `spikeclipbakch` |
| Offsite backups | Storage account `spikeclipbakch` (LRS, public blob access off, shared key access off, HTTPS only, TLS 1.2, 7-day soft delete), container `backups`, 30-day lifecycle rule |

## 2. Security hardening (verified on VM)

- SSH: `PermitRootLogin no`, `PasswordAuthentication no`, source IP pinned in NSG.
- Host: `ufw` active (22/80/443), `fail2ban` active, `unattended-upgrades` active, `.env` mode `600`.
- Redis: `maxmemory-policy noeviction` (BullMQ requirement).
- Runtime sizing measured at idle: host 1.2 GiB / 7.8 GiB used; each worker ~80–92 MiB against its 512 MiB compose limit, API 93 MiB / 1 GiB, web 88 MiB / 512 MiB, Postgres 71 MiB / 512 MiB. Total compose limits ~5.3 GiB leave ~2.5 GiB headroom on the 7.8 GiB VM — no VM upsize needed.
- Metrics: `/api/metrics` returns 401 without bearer `METRICS_TOKEN`, 401 with a wrong token, 200 with the valid token; token passed to `api` through the explicit compose env list (workers inherit via `extends`).
- Renderer fingerprint: `CONTAINER_IMAGE_DIGEST` derived from the pulled API image's `.RepoDigests` and fail-closed in `cd.yml` (`sha256:<64 hex>`).
- TLS: Let's Encrypt shortlived IP certificate (SAN `IP Address:51.107.74.80`, ~160 h validity), installed by `scripts/bootstrap-ip-https.sh`, renewed by `spikeclip-certbot-renew.timer` every 6 hours. Port 80 must stay open for HTTP-01 renewal.
- OIDC deploy identity: principal `7e6869c5-b193-418b-8b57-c042bf84acb0` has only `Virtual Machine Contributor` on `spikeclip-staging-ch`.

## 3. Deployment and recovery

- CI/CD: `.github/workflows/cd.yml` builds/publishes prebuilt images, auto-starts the VM when deallocated, injects the real image digest (derived from the pulled image's `RepoDigests`), recreates nginx to refresh upstream DNS, and rolls back to the previous 40-hex image tag if the health gate fails. Verified end-to-end by the CD run that deployed `e6ac4ae` (PR #83): container health 200, digest `sha256:bf3667c1…` recorded in the VM `.env`.
- Power schedule: `.github/workflows/staging-power.yml` deallocates the VM at 22:00 UTC Mon–Fri + Sun and starts it at 06:00 UTC Mon–Fri (~52% compute hours saved); deployments start it automatically and `workflow_dispatch` allows manual override.
- Local backups: `scripts/backup-db.sh` runs nightly at 02:30 UTC (`/var/backups/spikeclip`), with `scripts/backup-drill.sh` PASS (30 tables, identical schema and row counts after restore).
- Offsite backups: `scripts/offsite-backup.sh` + `scripts/backup-offsite.py` run nightly at 02:45 UTC; upload the latest DB dump and a `spikeclip_clips_data` volume tarball to `spikeclipbakch/backups` using the VM managed identity (no storage key or SAS on the host). Verified after disabling shared-key access; 30-day retention via Azure Blob lifecycle policy.
- Monitoring: `.github/workflows/staging-health.yml` runs `scripts/staging-health-check.sh` via run-command every 6 h (disk ≥70%, cert expiring in <3 days, unhealthy containers, readiness, 5xx count, queue waiting >20) and skips when the VM is deallocated by the power schedule. No Log Analytics ingestion.
- Disk cleanup performed: Docker image/build cache prune freed ~27 GiB (68% → 24%); current usage ~26%. A weekly Sunday 03:30 UTC cron (`spikeclip-prune-images.sh`) prunes images older than 72 h to keep disk headroom for renders and backups.

## 4. Live browser verification (Playwright MCP + Chrome DevTools MCP)

- Public pages (`/`, `/features`, `/pricing`, `/about`, `/login`) return 200; Arabic RTL (`/ar`, `dir=rtl`, `lang=ar`, Arabic UI and navigation) and locale persistence to `/ar/login` verified.
- Sign-up/sign-in: **fixed** two deployment bugs found during live testing — bootstrap wrote HTTP origins while nginx serves HTTPS (Better Auth 403 `Invalid origin`), and Better Auth's `__Secure-` session cookie prefix on HTTPS was not read by the web proxy (`apps/web/src/lib/session-cookie.ts` now accepts both forms). Sign-up now returns 200, `/api/me` returns the user, and `/ar/projects` loads authenticated with **0 console errors**.
- Project creation via UI succeeded (`/ar/projects/<uuid>`), including settings modal, rights confirmation checkbox, source form, production stage list, usage panel and cost estimate display.
- Invalid YouTube URL produced an actionable API error (`400`, "Invalid YouTube URL. Must be a supported HTTPS YouTube link with a valid video ID.").
- Vercel analytics gating (`VERCEL === "1"`) removed the four `/_vercel/*/script.js` 404/MIME console errors.
- Lighthouse desktop after fixes: Accessibility 95 (9 color-contrast failures in hero/nav), Best Practices 92 (`errors-in-console` = expected unauthenticated `/api/me` 401), SEO 100, Agentic Browsing 100; 50 passed / 5 failed.

## 5. Azure for Students credit facts

- Actual CostManagement usage 2026-12-30/31: $0.685 + $1.734 ≈ **$2.42** for ~1.5 days of a running D2s v3.
- Observed compute meter: 11 h = $1.452 (~$0.132/h → ~$3.17/day, ~$95/month at 24/7).
- With the nightly/weekend power schedule (~48 h/week billed), projected compute ≈ $45/month + ~$12/month managed disk and static IP ≈ **$57/month**, inside the $100 student monthly credit. Keep the VM deallocated overnight and avoid always-on Log Analytics ingestion or additional paid Azure services.

## 6. Accepted staging deviations (documented, not hidden)

1. `NODE_ENV=staging` on the VM — bypasses the strict production env contract; real `CONTAINER_IMAGE_DIGEST`, `METRICS_TOKEN` and `TOKEN_ENCRYPTION_KEY` are set anyway.
2. IP-only HTTPS (no domain) — shortlived 160 h certificate with 6 h renewal; no HSTS `includeSubDomains`/preload. Port 80 stays open for ACME.
3. `STORAGE_DRIVER=local` — object storage is Docker volumes (`clips_data`, `minio_data`), not a separate MinIO service; storage is covered by local + offsite Blob backups.
4. No `RESEND_API_KEY`, `ASR_*`, `LLM_*`, `SENTRY_DSN`, Google OAuth, Stripe, or `MAX_MONTHLY_COST_USD` configured on staging — email delivery, provider-backed analysis, error reporting and the monthly spend cap are unconfigured for this staging box.
5. Lighthouse Best Practices 92 due to the expected `/api/me` 401 on anonymous page load; accessibility contrast issues remain (9 nodes).
6. Production GO gates still open: legal YouTube acquisition sign-off, real provider/email/budget config, benchmark run on this VM, budget-cap 402 demo, Arabic/English render QA, full authorized end-to-end pipeline smoke, retention sweep observation, and a forced CD rollback demo.
