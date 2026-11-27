# EaseTravel

EaseTravel is an unofficial NSW public transport app for disruption alerts on regular train and metro commutes.

## Local development

Requires Node.js 24 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the [web app](http://127.0.0.1:3000) and check the API process:

```sh
curl --fail --silent http://127.0.0.1:3001/health/live
```

The endpoint returns HTTP 200 with `{"status":"ok"}`. It checks process liveness only. The database and queue readiness check belongs to the next foundation change.

```sh
pnpm typecheck
pnpm build
```
