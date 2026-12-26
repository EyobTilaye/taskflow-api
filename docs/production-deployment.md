# Production Deployment

This document describes how to deploy TaskFlow to production: separate API and
worker processes, private Postgres/Redis, TLS ingress, readiness/liveness
probes, resource limits, and secrets sourced from a secret manager (never
default dev credentials).

## Deployment topology

| Component | Runtime | Scaling | Notes |
| --- | --- | --- | --- |
| API | `node dist/server.js` | 1+ replicas | Serves HTTP (`/api/v1`, `/metrics`, `/health/*`). Never starts BullMQ workers. |
| Worker | `node dist/worker.js` | 1+ replicas | Consumes `emails`, `webhooks`, `project-metrics`, `maintenance`. No HTTP server except the optional `/metrics` listener on `WORKER_METRICS_PORT`. |
| PostgreSQL 17 | Managed / private | Primary + read replicas | Source of truth. Migrations run out-of-band via `npx prisma migrate deploy` from a release job, never from the container command. |
| Redis 7 | Managed / private | Primary (+ replica) | Membership cache, rate-limit counters, BullMQ backend. Fail-closed: Redis unavailability returns `503 SERVICE_UNAVAILABLE` on auth routes. |

The API and worker are separate deployable units so each can be scaled,
probed, and resourced independently. Do not run the worker inside the API
container; the worker image is the same image but starts `dist/worker.js`.

## Container image

The multi-stage `Dockerfile`:

- `deps` stage: `npm ci` (all dependencies).
- `build` stage: `npx prisma generate && npm run build` (compiles to `dist/`).
- `runtime` stage: `node:22-alpine`, production deps only (`npm ci --omit=dev`), non-root `node` user, exposes port `3000`.

Build and push:

```bash
docker buildx build --push \
  --tag ghcr.io/<owner>/taskflow-api:<sha> \
  --tag ghcr.io/<owner>/taskflow-api:latest-dev \
  .
```

The image healthcheck probes `GET /health/live` on `PORT`. Run migrations
out-of-band before rolling out; never bake `prisma migrate deploy` into the
container command.

## Kubernetes manifests

Minimal production manifests. Replace `<owner>`, `<namespace>`, and secret
references with your cluster values. Secrets must come from a secret manager
(Sealed Secrets, External Secrets, AWS Secrets Manager, GCP Secret Manager,
etc.) — never committed to git.

### Namespace and secret

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: taskflow
---
apiVersion: v1
kind: Secret
metadata:
  name: taskflow-env
  namespace: taskflow
type: Opaque
stringData:
  DATABASE_URL: "postgresql://...@prod-db:5432/taskflow?sslmode=verify-full"
  REDIS_URL: "rediss://prod-redis:6379"
  JWT_ACCESS_SECRET: "<32+ char non-placeholder secret>"
  JWT_REFRESH_SECRET: "<32+ char non-placeholder secret, differs from access>"
  WEBHOOK_ENCRYPTION_KEY: "<base64-encoded 32-byte key>"
  MAIL_FROM: "noreply@example.com"
  MAIL_API_KEY: "<provider secret>"
  METRICS_TOKEN: "<16+ char non-placeholder token>"
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel-collector:4318"
  SENTRY_DSN: "https://<key>@o<org>.ingest.sentry.io/<project>"
  # Only set when running production with real mail:
  # MAIL_PROVIDER=resend  (or ses)
```

Do not include `NODE_ENV=production` with placeholder JWT secrets — boot will
fail fast. Rotate secrets through your secret manager and redeploy.

### API Deployment

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: taskflow-api
  namespace: taskflow
spec:
  replicas: 2
  selector:
    matchLabels:
      app: taskflow-api
  template:
    metadata:
      labels:
        app: taskflow-api
    spec:
      containers:
        - name: api
          image: ghcr.io/<owner>/taskflow-api:<sha>
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 3000
              name: http
          envFrom:
            - secretRef:
                name: taskflow-env
          env:
            - name: NODE_ENV
              value: "production"
            - name: PORT
              value: "3000"
            - name: RATE_LIMIT_STORE
              value: "redis"
            - name: OTEL_ENABLED
              value: "true"
            - name: OTEL_SERVICE_NAME
              value: "taskflow-api"
            - name: METRICS_ENABLED
              value: "true"
          resources:
            requests:
              cpu: 250m
              memory: 256Mi
            limits:
              cpu: 1000m
              memory: 512Mi
          livenessProbe:
            httpGet:
              path: /health/live
              port: http
            initialDelaySeconds: 10
            periodSeconds: 10
            timeoutSeconds: 5
            failureThreshold: 3
          readinessProbe:
            httpGet:
              path: /health/ready
              port: http
            initialDelaySeconds: 5
            periodSeconds: 5
            timeoutSeconds: 3
            failureThreshold: 3
          startupProbe:
            httpGet:
              path: /health/live
              port: http
            initialDelaySeconds: 5
            periodSeconds: 3
            failureThreshold: 30
          securityContext:
            runAsNonRoot: true
            runAsUser: 1000
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
          terminationMessagePath: /dev/termination-log
      terminationGracePeriodSeconds: 30
```

### Worker Deployment

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: taskflow-worker
  namespace: taskflow
spec:
  replicas: 1
  selector:
    matchLabels:
      app: taskflow-worker
  template:
    metadata:
      labels:
        app: taskflow-worker
    spec:
      containers:
        - name: worker
          image: ghcr.io/<owner>/taskflow-api:<sha>
          imagePullPolicy: IfNotPresent
          command: ["node", "dist/worker.js"]
          envFrom:
            - secretRef:
                name: taskflow-env
          env:
            - name: NODE_ENV
              value: "production"
            - name: QUEUE_ENABLED
              value: "true"
            - name: OTEL_ENABLED
              value: "true"
            - name: OTEL_SERVICE_NAME
              value: "taskflow-worker"
            - name: METRICS_ENABLED
              value: "true"
            - name: WORKER_METRICS_PORT
              value: "9464"
          resources:
            requests:
              cpu: 250m
              memory: 256Mi
            limits:
              cpu: 1000m
              memory: 512Mi
          livenessProbe:
            exec:
              command: ["node", "-e", "process.exit(0)"]
            initialDelaySeconds: 15
            periodSeconds: 15
            timeoutSeconds: 5
            failureThreshold: 3
          readinessProbe:
            exec:
              command: ["sh", "-c", "redis-cli -h ${REDIS_URL#*://} ping >/dev/null 2>&1"]
            initialDelaySeconds: 5
            periodSeconds: 5
            timeoutSeconds: 3
            failureThreshold: 3
          securityContext:
            runAsNonRoot: true
            runAsUser: 1000
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
```

### Service and TLS ingress

```yaml
apiVersion: v1
kind: Service
metadata:
  name: taskflow-api
  namespace: taskflow
spec:
  selector:
    app: taskflow-api
  ports:
    - port: 80
      targetPort: http
      name: http
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: taskflow-ingress
  namespace: taskflow
  annotations:
    kubernetes.io/ingress.class: nginx
    nginx.ingress.kubernetes.io/ssl-redirect: "true"
    nginx.ingress.kubernetes.io/proxy-body-size: "10m"
    cert-manager.io/cluster-issuer: letsencrypt-prod
spec:
  tls:
    - hosts:
        - api.example.com
      secretName: taskflow-tls
  rules:
    - host: api.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: taskflow-api
                port:
                  number: 80
```

TLS is terminated at the ingress; the API receives `X-Forwarded-Proto` and
`TRUST_PROXY` must reflect your ingress hop count (default `1`).

### Worker metrics service (optional scrape target)

```yaml
apiVersion: v1
kind: Service
metadata:
  name: taskflow-worker-metrics
  namespace: taskflow
spec:
  selector:
    app: taskflow-worker
  ports:
    - port: 9464
      targetPort: 9464
      name: metrics
```

Scrape `http://taskflow-worker-metrics:9464/metrics` with `METRICS_TOKEN`
bearer auth; see docs/operations.md for the metric reference.

## ECS / Compose-prod notes

For ECS, run the same image as two task definitions (`taskflow-api` and
`taskflow-worker`, the latter overriding `command` to `node dist/worker.js`),
behind an Application Load Balancer with TLS, pulling secrets from Secrets
Manager and parameter store. Health checks hit `/health/live` and
`/health/ready`.

For Docker Compose in production, extend `docker-compose.yml` with an `api`
service (image + env_file + ports + healthcheck) separate from the `worker`
service, bind Postgres/Redis to private networks only, and set `NODE_ENV=production`
with real secrets — never `replace-me` JWT secrets or `console` mail.

## No default dev credentials

Production boot fails when any of the following are missing, short, or a
placeholder: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (distinct, 32+ chars),
`WEBHOOK_ENCRYPTION_KEY` (valid base64 32-byte key), `MAIL_PROVIDER` (not
`console`), `MAIL_FROM`, `MAIL_API_KEY`. `RATE_LIMIT_STORE` must be `redis`.
If metrics are enabled, `METRICS_TOKEN` (16+ chars, non-placeholder) is
required and `/metrics` returns `404` without it. Trace export requires
`OTEL_ENABLED=true` plus a valid `OTEL_EXPORTER_OTLP_ENDPOINT`.

## Migration policy

TaskFlow uses Prisma migrations (`expand/contract` where practical) applied
out-of-band by a release job before the API/worker rollout:

1. **Backup before migrate:** take a verified logical/physical backup of the
   production database. See the restore procedure below.
2. **Review the migration:** inspect `prisma/migrations/<ts>_*/migration.sql`
   before applying; prefer backward-compatible changes (add columns/tables,
   backfill, then drop) so the previous code version can still run during a
   rolling rollout.
3. **Apply:** run `npx prisma migrate deploy` against the production database
   with `DATABASE_URL` from the secret manager.
4. **Rollout:** roll API and worker replicas after migration succeeds.
5. **Rollback / forward:** if migration fails, fix forward or revert the
   migration commit and re-deploy the previous image; do not manually edit
   applied migrations (`prisma/migrations` are append-only).

### Backup and restore procedure

```bash
# Logical backup (custom format, restorable with pg_restore)
PGPASSWORD=<password> pg_dump -h <host> -U <user> -d taskflow \
  -Fc -f taskflow-$(date +%Y%m%d%H%M%S).dump

# Restore into a fresh database
createdb -h <host> -U <user> taskflow_restore
PGPASSWORD=<password> pg_restore -h <host> -U <user> -d taskflow_restore -1 taskflow-<ts>.dump
npx prisma migrate deploy --schema prisma/schema.prisma \
  --database-url postgresql://<user>:<password>@<host>:5432/taskflow_restore
```

Verify a restore can complete before relying on backups in production; schedule
regular backups and test restores periodically. Record the last successful
backup age as an alert signal (docs/operations.md alert thresholds).
