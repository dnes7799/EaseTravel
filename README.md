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

## Import static rail timetables

Download the Sydney Trains and Metro static GTFS ZIPs from Transport for NSW. The importer uses the files in each ZIP to load parent stations, platforms, routes, trips, stop times, and service dates. [TfNSW developer documentation](https://opendata.transport.nsw.gov.au/developers/documentation)

```sh
pnpm --filter @easetravel/api import:gtfs sydneytrains ./sydneytrains.zip
pnpm --filter @easetravel/api import:gtfs metro ./metro.zip
```

Use the same feed ID for each refresh. Each import replaces that feed's timetable in a single transaction. Importing an identical archive skips the write. Shared TfNSW station IDs appear once in search, while platforms, routes, and trips retain their feed IDs. The importer handles scheduled service in the Australia/Sydney timezone.

Search parent stations by a case-insensitive name prefix. The response includes up to 20 station IDs and names.

```sh
curl --fail --silent --get http://127.0.0.1:3001/v1/stations \
  --data-urlencode 'query=Parramatta'
```

Send these requests to the NestJS API on port 3001. Use the IDs from station search to look up direct scheduled trips. A trip must board at the origin and reach the destination later in the same trip. The local departure window includes its start and excludes its end. An end time earlier than the start means the window crosses midnight.

```sh
curl --fail --silent --get http://127.0.0.1:3001/v1/trips \
  --data-urlencode 'origin=215020' \
  --data-urlencode 'destination=200060' \
  --data-urlencode "date=$(TZ=Australia/Sydney date +%F)" \
  --data-urlencode 'from=07:00' \
  --data-urlencode 'to=09:00'
```

Use a date covered by the imported timetable. The response includes up to 50 boardings, with route, platform, service date, and UTC arrival and departure timestamps. The service date can be the previous local day for an after-midnight departure. Calendar date exceptions take precedence over the weekly schedule.

Run the offline integration fixture with PostgreSQL running and the `zip` command available. The test creates and drops its own database using the configured development database role.

```sh
pnpm --filter @easetravel/api test:static-gtfs
```
