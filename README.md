# EaseTravel

EaseTravel is an unofficial NSW public transport app for disruption alerts on regular train and metro commutes.

## Local development

Requires Node.js 24 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
docker compose up -d
pnpm --filter @easetravel/api exec prisma generate
pnpm --filter @easetravel/api exec prisma migrate deploy
pnpm dev
```

Open the [web app](http://127.0.0.1:3000) and check the API process:

```sh
curl --fail --silent http://127.0.0.1:3001/health/live
```

The endpoint returns HTTP 200 with `{"status":"ok"}`. Use `/health/ready` to check PostgreSQL and Redis.

```sh
pnpm typecheck
pnpm build
```

## Import GTFS stations

After completing the local setup above, run from the repository root with an extracted `stops.txt` from one GTFS feed:

```sh
pnpm --filter @easetravel/api import:stations ./path/to/stops.txt
```

Only rows with `location_type=1` are imported. The command uses `stop_id` as the station key and `stop_name` as its name. It reports how many stations were inserted or updated, how many were unchanged, and how many non-station rows were skipped. Rerunning the same file makes no changes, and stations absent from the file stay in the database.
