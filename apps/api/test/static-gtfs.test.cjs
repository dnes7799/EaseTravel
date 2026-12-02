require('reflect-metadata');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { cp, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { Client } = require('pg');

test('static GTFS import, parent station search, and directional Sydney schedules', async (t) => {
  const database = 'easetravel_gtfs_test_' + randomUUID().replaceAll('-', '');
  const originalUrl = process.env.DATABASE_URL;
  const admin = new Client({ connectionString: originalUrl });
  await admin.connect();
  let app;
  let created = false;
  t.after(async () => {
    try {
      await app?.close();
      if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
    } finally {
      await admin.end();
    }
  });
  await admin.query('CREATE DATABASE ' + database);
  created = true;

  const url = new URL(originalUrl);
  url.pathname = '/' + database;
  process.env.DATABASE_URL = url.href;
  t.after(() => { process.env.DATABASE_URL = originalUrl; });
  execFileSync('prisma', ['migrate', 'deploy']);

  const temp = await mkdtemp(join(tmpdir(), 'easetravel-static-test-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const fixture = join(temp, 'feed');
  await cp(join(__dirname, 'fixtures', 'static-gtfs'), fixture, { recursive: true });
  async function zip(filename) {
    const path = join(temp, filename);
    execFileSync('zip', ['-q', path, ...await readdir(fixture)], { cwd: fixture });
    return path;
  }
  function runImport(path, feedId = 'fixture') {
    return execFileSync(process.execPath, [
      '-r', 'ts-node/register', join(dirname(__dirname), 'src', 'static-gtfs', 'import-feed.ts'),
      feedId, path,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  }

  const archive = await zip('static fixture.zip');
  assert.match(runImport(archive), /stopTimes: 12/);
  assert.match(runImport(archive), /already current/);
  const { AppModule } = require('../src/app.module.ts');
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();

  async function api(path, params) {
    const response = await fetch(base + path + '?' + new URLSearchParams(params));
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }
  const trips = (params) => api('/v1/trips', {
    origin: 'parramatta', destination: 'town-hall', date: '2026-12-03', from: '07:00', to: '08:00',
    ...params,
  });
  const tripIds = (data) => data.trips.map(({ tripId }) => tripId);

  assert.deepEqual(await api('/v1/stations', { query: 'pArra' }), [
    { stopId: 'parramatta', name: 'Parramatta Station' },
  ]);
  assert.deepEqual(await api('/v1/stations', { query: '%' }), []);

  const outbound = await trips({});
  assert.equal(outbound.timezone, 'Australia/Sydney');
  assert.deepEqual(tripIds(outbound), ['outbound']);
  assert.equal(outbound.trips[0].originPlatformId, 'parra-1');
  assert.equal(outbound.trips[0].destinationPlatformId, 'town-1');
  assert.deepEqual(tripIds(await trips({ origin: 'town-hall', destination: 'parramatta' })), ['reverse']);
  assert.deepEqual(tripIds(await trips({ from: '07:35', to: '08:00', origin: 'town-hall', destination: 'parramatta' })), []);
  assert.deepEqual(tripIds(await trips({ date: '2026-12-04' })), ['special']);
  assert.deepEqual(tripIds(await trips({ date: '2026-12-05' })), []);

  const overnight = await trips({ date: '2026-12-04', from: '01:00', to: '02:00' });
  assert.deepEqual(tripIds(overnight), ['overnight']);
  assert.equal(overnight.trips[0].serviceDate, '2026-12-03');
  assert.equal(overnight.trips[0].departureTime, '2026-12-03T14:10:00.000Z');
  assert.deepEqual(tripIds(await trips({ from: '23:00', to: '02:00' })), ['overnight']);
  const daylightSaving = await trips({ date: '2026-10-04', from: '03:00', to: '04:00' });
  assert.deepEqual(tripIds(daylightSaving), ['dst']);
  assert.equal(daylightSaving.trips[0].departureTime, '2026-10-03T16:30:00.000Z');

  const bad = await fetch(base + '/v1/trips?' + new URLSearchParams({
    origin: 'parramatta', destination: 'town-hall', date: '2026-02-30', from: '07:00', to: '08:00',
  }));
  assert.equal(bad.status, 400);

  const stopsPath = join(fixture, 'stops.txt');
  const timesPath = join(fixture, 'stop_times.txt');
  const times = await readFile(timesPath, 'utf8');
  await writeFile(stopsPath, (await readFile(stopsPath, 'utf8')).replace('Town Hall Station', 'Town Hall Interchange'));
  await writeFile(timesPath, times.replace('parra-1,1', 'missing-platform,1'));
  const invalidArchive = await zip('invalid.zip');
  assert.throws(() => runImport(invalidArchive), (error) => /foreign key constraint/.test(String(error.stderr)));
  assert.deepEqual(tripIds(await trips({})), ['outbound']);
  assert.deepEqual(await api('/v1/stations', { query: 'town' }), [
    { stopId: 'town-hall', name: 'Town Hall Station' },
  ]);

  await writeFile(timesPath, times);
  const updatedArchive = await zip('updated.zip');
  assert.match(runImport(updatedArchive), /stopTimes: 12/);
  assert.match(runImport(updatedArchive), /already current/);
  assert.deepEqual(await api('/v1/stations', { query: 'town' }), [
    { stopId: 'town-hall', name: 'Town Hall Interchange' },
  ]);
});
