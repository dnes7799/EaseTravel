import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { parse } from 'csv-parse/sync';
import { PrismaClient, type Station } from './generated/prisma/client';

type GtfsStop = {
  stop_id: string;
  stop_name: string;
  location_type: string;
};

type CsvRecord = {
  record: GtfsStop;
  info: { lines: number };
};

function parseStations(input: Buffer) {
  const rows = parse<CsvRecord, GtfsStop>(input, {
    bom: true,
    columns: ( columns) => {
      if (new Set(columns).size !== columns.length) {
        throw new Error('stops.txt contains duplicate column names');
      }
      if (!['stop_id', 'stop_name', 'location_type'].every((column) => columns.includes(column))) {
        throw new Error('stops.txt requires stop_id, stop_name, and location_type columns');
      }
      return columns;
    },
    info: true,
    skip_empty_lines: true,
    trim: true,
  });

  const seenIds = new Set<string>();
  const stations: Station[] = [];
  for (const { record, info } of rows) {
    const stopId = record.stop_id;
    if (!stopId.trim()) {
      throw new Error(`Line ${info.lines}: stop_id is blank`);
    }
    if (seenIds.has(stopId)) {
      throw new Error(`Line ${info.lines}: duplicate stop_id ${JSON.stringify(stopId)}`);
    }
    seenIds.add(stopId);

    const locationType = record.location_type;
    if (!/^[0-4]?$/.test(locationType)) {
      throw new Error(`Line ${info.lines}: invalid location_type ${JSON.stringify(locationType)}`);
    }
    if (locationType !== '1') continue;

    const name = record.stop_name.trim();
    if (!name) {
      throw new Error(`Line ${info.lines}: station stop_name is blank`);
    }
    stations.push({ stopId, name });
  }

  if (stations.length === 0) {
    throw new Error('stops.txt contains no station rows (location_type=1)');
  }
  return { stations, skipped: rows.length - stations.length };
}

async function importStations() {
  const [filePath, ...extraArgs] = process.argv.slice(2);
  if (!filePath || extraArgs.length > 0) {
    throw new Error('Usage: pnpm --filter @easetravel/api import:stations <path-to-stops.txt>');
  }

  const input = await readFile(resolve(process.env.INIT_CWD ?? process.cwd(), filePath));
  const { stations, skipped } = parseStations(input);
  const connectionString = process.env.DATABASE_URL;
  const connectionUrl = connectionString && URL.parse(connectionString);
  if (!connectionUrl || !['postgresql:', 'postgres:'].includes(connectionUrl.protocol)) {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    // A single statement applies all changes atomically. Unchanged rows need no update.
    const changed = await prisma.$executeRaw`
      INSERT INTO stations (stop_id, name)
      SELECT "stopId", name
      FROM jsonb_to_recordset(${JSON.stringify(stations)}::jsonb) AS input("stopId" text, name text)
      ORDER BY "stopId"
      ON CONFLICT (stop_id) DO UPDATE SET name = EXCLUDED.name
      WHERE stations.name IS DISTINCT FROM EXCLUDED.name
    `;
    console.log(
      `Processed ${stations.length} stations: ${changed} inserted or updated, ` +
      `${stations.length - changed} unchanged, ${skipped} non-station rows skipped.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void importStations().catch((error: unknown) => {
  console.error('Station import failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
