# Local first, cloud later

No cloud services have been created or deployed by this package. Test all four portals locally first. This is a fictional banking demo, not a production financial platform.

All pages and their APIs are served by one Node application:

- `/customer/` and `/api/*`
- `/employee/` and `/api/employee/*`
- `/manager/` and `/api/manager/*`
- `/admin/` and `/api/admin/*`

Use one HTTPS hostname. Do not upload only `public/` to static hosting: authentication and database operations require the backend. Portals communicate through backend PostgreSQL reads and writes. Documents and sessions are in PostgreSQL, so containers do not need an upload disk.

## Stage 1 — local Docker

Install Docker Desktop with Linux containers on your laptop. Stop the local Node server to release port 3000. Add a strong `DOCKER_DB_PASSWORD` to your local `.env` (not `.env.example`). Then:

```powershell
docker compose config --quiet
docker compose up --build -d
docker compose logs migrate
docker compose exec app node src/bootstrap.js admin@example.test Bank Admin
```

Open http://localhost:3000/admin/. The Compose database is separate from your Windows PostgreSQL database. It uses a named volume; stopping containers does not delete it.

```powershell
docker compose logs app
docker compose down
```

Do not use `down -v` unless you intend to permanently delete the container database. Compose intentionally uses development cookies for local HTTP; cloud must use production mode and HTTPS.

## Stage 2 — Azure managed PostgreSQL and container image

Later, create Azure Database for PostgreSQL Flexible Server, a database named `core_banking_v3`, and Azure Container Registry. Choose costs, region, networking and backups before provisioning. Use a dedicated application database user rather than the administrative account; use a separate privileged identity for migrations when hardening the deployment.

Build and push the same app image, using the actual registry name:

```powershell
docker build -t YOUR_REGISTRY/core-bank:3.0.0 .
docker push YOUR_REGISTRY/core-bank:3.0.0
```

Use `DATABASE_URL` or the `DB_*` variables for managed PostgreSQL. Set `DB_SSL=true`; the application uses certificate verification. If a custom certificate authority is required, mount its PEM file and set `DB_SSL_CA_FILE`. Do not put `sslmode`, `sslcert`, `sslkey`, or `sslrootcert` in DATABASE_URL when using the explicit TLS configuration, since connection-string SSL fields can replace it.

Set `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3000`, and `APP_ORIGIN=https://YOUR_HOST` without a trailing slash. Configure the exact trusted reverse-proxy hop count rather than trusting every proxy. Secure cookies require HTTPS. Configure ingress request size to at least 3 MB for base64-encoded 2 MB uploads.

Azure App Service/Container Apps can host this image without Kubernetes. If demonstrating Kubernetes is a project requirement, proceed to AKS below; do not deploy two independent systems accidentally.

## Stage 3 — Kubernetes / AKS

The manifests are templates; substitute registry image, hostname, ingress class and proxy setting to match your cluster. A managed PostgreSQL service stays outside Kubernetes. Required infrastructure: cluster access, registry pull permission, ingress controller, DNS and TLS certificate. These are not automatically provisioned by the YAML.

1. Edit `deploy/k8s/config.yaml` with the actual hostname. Edit the image in `app.yaml` and `migrate.yaml`. Edit the host and ingress class in `ingress.yaml`.
2. Apply the namespace/config. Prepare `database-secret.env` privately from the example (never commit it).
3. Create the secret and run the migration job before the application:

```powershell
kubectl apply -f deploy/k8s/config.yaml
kubectl -n core-bank create secret generic bank-db --from-env-file=database-secret.env
kubectl apply -f deploy/k8s/migrate.yaml
kubectl -n core-bank wait --for=condition=complete job/bank-migrate-v3 --timeout=180s
kubectl -n core-bank logs job/bank-migrate-v3
kubectl apply -f deploy/k8s/app.yaml
kubectl -n core-bank rollout status deployment/core-bank
```

4. Create the bootstrap admin if the database is fresh:

```powershell
kubectl -n core-bank exec deployment/core-bank -- node src/bootstrap.js admin@example.test Bank Admin
```

5. Provision `bank-tls` with your certificate workflow, point DNS at the ingress, then apply `ingress.yaml`. The supplied annotations are for an nginx ingress; adjust for the chosen controller. Never expose HTTP production login as a workaround for TLS.

6. Verify HTTPS, all four logins, private document download, readiness, one complete workflow, and persistence after a pod restart. Keep the deployment at one replica for this demo: the login limiter is process-local. Add a shared rate-limit store/edge enforcement and test concurrent writes before scaling horizontally. Sessions themselves are already database-backed.

For future releases, use a new image tag and a newly named migration Job. Never edit an applied migration. Back up the database first, run additive migrations, and then roll out the application. Reverting an image does not undo its schema changes.

## Checks before any real use

The demo does not provide real identity verification, malware scanning, OTP/MFA, external payments, account recovery, legal KYC compliance, full accounting/reconciliation, automated interest accrual or real card processing. Harden upload processing, backups and restores, secret rotation, audit retention, monitoring, authorization, rate limits and network access before any deployment beyond a fictional demonstration. Do not upload real identity documents.

## Official references used

- Docker Node.js guide: https://docs.docker.com/guides/nodejs/
- PostgreSQL driver TLS: https://node-postgres.com/features/ssl
- Kubernetes probes: https://kubernetes.io/docs/concepts/workloads/pods/probes/
- Azure PostgreSQL overview: https://learn.microsoft.com/azure/postgresql/flexible-server/overview
- AKS overview: https://learn.microsoft.com/azure/aks/what-is-aks
