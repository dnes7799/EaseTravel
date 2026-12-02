import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client } from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import { readServices, readStops } from './catalog';
import { naturalNumber, readArchive, required, stopTime, type StaticFeed } from './feed';

type CopyRow = Array<string | number | boolean | null>;

async function* copyText(rows: Iterable<CopyRow> | AsyncIterable<CopyRow>) {
  let chunk = '';
  for await (const row of rows) {
    chunk += row.map((value) => value === null ? '\\N' : String(value)
      .replaceAll('\\', '\\\\').replaceAll('\t', '\\t')
      .replaceAll('\n', '\\n').replaceAll('\r', '\\r')).join('\t') + '\n';
    if (chunk.length >= 64 * 1024) {
      yield chunk;
      chunk = '';
    }
  }
  if (chunk) yield chunk;
}

async function copyRows(client: Client, command: string, rows: Iterable<CopyRow> | AsyncIterable<CopyRow>) {
  const destination = client.query(copyFrom(command));
  await pipeline(Readable.from(copyText(rows), { objectMode: false }), destination);
  return destination.rowCount;
}

async function* routes(feed: StaticFeed, feedId: string) {
  for await (const row of feed.rows('routes.txt')) {
    const id = required(row, 'route_id');
    const shortName = row.route_short_name || '';
    const longName = row.route_long_name || '';
    if (!shortName && !longName) throw new Error('Missing route name for ' + id);
    yield [feedId, id, shortName, longName, naturalNumber(required(row, 'route_type'), 'route_type')];
  }
}

async function* trips(feed: StaticFeed, feedId: string) {
  for await (const row of feed.rows('trips.txt')) {
    yield [
      feedId, required(row, 'trip_id'), required(row, 'route_id'),
      required(row, 'service_id'), row.trip_headsign || null,
    ];
  }
}

async function* stopTimes(feed: StaticFeed, feedId: string) {
  for await (const row of feed.rows('stop_times.txt')) {
    const pickup = naturalNumber(row.pickup_type || '0', 'pickup_type');
    const dropOff = naturalNumber(row.drop_off_type || '0', 'drop_off_type');
    if (pickup > 3 || dropOff > 3) throw new Error('Invalid pickup or drop-off type');
    const arrival = stopTime(row.arrival_time);
    const departure = stopTime(row.departure_time);
    if (arrival !== null && departure !== null && arrival > departure) {
      throw new Error('Arrival follows departure for trip ' + row.trip_id + ', stop ' + row.stop_id);
    }
    yield [
      feedId, required(row, 'trip_id'), naturalNumber(required(row, 'stop_sequence'), 'stop_sequence'),
      required(row, 'stop_id'), arrival, departure, pickup, dropOff,
    ];
  }
}

async function storeFeed(client: Client, feed: StaticFeed, feedId: string, digest: string) {
  let agencyCount = 0;
  for await (const agency of feed.rows('agency.txt')) {
    if (agency.agency_timezone !== 'Australia/Sydney') {
      throw new Error('This importer expects GTFS agencies in the Australia/Sydney timezone');
    }
    agencyCount++;
  }
  if (!agencyCount) throw new Error('agency.txt contains no agencies');

  const stops = await readStops(feed);
  const { services, exceptions } = await readServices(feed);
  const stations = stops.filter((stop) => stop.locationType === 1);
  await client.query('DELETE FROM gtfs_feeds WHERE id = $1', [feedId]);
  await client.query('INSERT INTO gtfs_feeds (id, sha256) VALUES ($1, $2)', [feedId, digest]);
  await client.query(
    'INSERT INTO stations (stop_id, name) ' +
    'SELECT id, name FROM jsonb_to_recordset($1::jsonb) AS input(id text, name text) ORDER BY id ' +
    'ON CONFLICT (stop_id) DO UPDATE SET name = EXCLUDED.name WHERE stations.name IS DISTINCT FROM EXCLUDED.name',
    [JSON.stringify(stations.map(({ id, name }) => ({ id, name })))],
  );
  await copyRows(client, 'COPY gtfs_stops (feed_id, id, name, location_type, parent_stop_id, station_id) FROM STDIN',
    stops.map((stop) => [feedId, stop.id, stop.name, stop.locationType, stop.parentId, stop.stationId]));
  await copyRows(client, 'COPY gtfs_services (feed_id, id, start_date, end_date, weekdays) FROM STDIN',
    [...services.values()].map((service) => [
      feedId, service.id, service.start, service.end, '{' + service.weekdays.join(',') + '}',
    ]));
  await copyRows(client, 'COPY gtfs_service_exceptions (feed_id, service_id, date, added) FROM STDIN',
    exceptions.map(({ serviceId, date, added }) => [feedId, serviceId, date, added]));

  const routeCount = await copyRows(client,
    'COPY gtfs_routes (feed_id, id, short_name, long_name, type) FROM STDIN', routes(feed, feedId));
  const tripCount = await copyRows(client,
    'COPY gtfs_trips (feed_id, id, route_id, service_id, headsign) FROM STDIN', trips(feed, feedId));
  const stopTimeCount = await copyRows(client,
    'COPY gtfs_stop_times (feed_id, trip_id, stop_sequence, stop_id, arrival_seconds, departure_seconds, pickup_type, drop_off_type) FROM STDIN',
    stopTimes(feed, feedId));
  if (!routeCount || !tripCount || !stopTimeCount) {
    throw new Error('GTFS feed must contain routes, trips, and stop times');
  }
  return { stations: stations.length, stops: stops.length, routes: routeCount, trips: tripCount, stopTimes: stopTimeCount };
}

async function main() {
  const [feedId, filePath, ...extra] = process.argv.slice(2);
  if (!feedId || !/^[a-z0-9][a-z0-9-]*$/.test(feedId) || !filePath || extra.length) {
    throw new Error('Usage: pnpm --filter @easetravel/api import:gtfs <feed-id> <gtfs.zip>');
  }
  const connectionString = process.env.DATABASE_URL;
  const url = connectionString ? URL.parse(connectionString) : null;
  if (!url?.hostname || !['postgresql:', 'postgres:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), filePath);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  const digest = hash.digest('hex');

  const client = new Client({ connectionString, connectionTimeoutMillis: 5_000 });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('easetravel-static-gtfs'))");
    const existing = await client.query<{ sha256: string }>('SELECT sha256 FROM gtfs_feeds WHERE id = $1', [feedId]);
    if (existing.rows[0]?.sha256 === digest) {
      await client.query('COMMIT');
      console.log('GTFS feed ' + feedId + ' is already current.');
      return;
    }
    const counts = await readArchive(path, (feed) => storeFeed(client, feed, feedId, digest));
    await client.query('COMMIT');
    console.log('Imported GTFS feed ' + feedId + ':', counts);
  } finally {
    // Closing the connection rolls back an incomplete import.
    await client.end();
  }
}

void main().catch((error: unknown) => {
  console.error('GTFS import failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
