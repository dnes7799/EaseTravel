import type { Entry, ZipFile } from 'yauzl';
import { openPromise } from 'yauzl';
import { parse } from 'csv-parse';

export type CsvRow = Record<string, string>;
export const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const tableColumns = {
  'agency.txt': ['agency_timezone'],
  'stops.txt': ['stop_id', 'stop_name'],
  'routes.txt': ['route_id', 'route_type'],
  'trips.txt': ['trip_id', 'route_id', 'service_id'],
  'stop_times.txt': ['trip_id', 'stop_id', 'stop_sequence', 'arrival_time', 'departure_time'],
  'calendar.txt': ['service_id', 'start_date', 'end_date', ...weekdays],
  'calendar_dates.txt': ['service_id', 'date', 'exception_type'],
};
type Table = keyof typeof tableColumns;

export async function readArchive<T>(path: string, read: (feed: StaticFeed) => Promise<T>) {
  const archive = await openPromise(path, { autoClose: false });
  try {
    const entries = new Map<string, Entry>();
    for await (const entry of archive.eachEntry()) {
      if (!Object.hasOwn(tableColumns, entry.fileName)) continue;
      if (entries.has(entry.fileName)) throw new Error('Duplicate ZIP entry ' + entry.fileName);
      entries.set(entry.fileName, entry);
    }
    return await read(new StaticFeed(archive, entries));
  } finally {
    archive.close();
  }
}

export class StaticFeed {
  constructor(
    private readonly archive: ZipFile,
    private readonly entries: Map<string, Entry>,
  ) {}

  async *rows(table: Table, optional = false): AsyncGenerator<CsvRow> {
    const entry = this.entries.get(table);
    if (optional && !entry) return;
    if (!entry) throw new Error('Missing ' + table);

    let hasHeader = false;
    const csv = parse({
      bom: true,
      columns: (columns: string[]) => {
        if (new Set(columns).size !== columns.length) {
          throw new Error('Duplicate columns in ' + table);
        }
        for (const column of tableColumns[table]) {
          if (!columns.includes(column)) throw new Error(table + ' is missing column ' + column);
        }
        hasHeader = true;
        return columns;
      },
      trim: true,
      skip_empty_lines: true,
    });
    try {
      const stream = await this.archive.openReadStreamPromise(entry);
      yield* stream.compose(csv) as AsyncIterable<CsvRow>;
    } catch (error) {
      throw new Error(table + ': ' + (error instanceof Error ? error.message : String(error)));
    }
    if (!hasHeader) throw new Error('Missing CSV header in ' + table);
  }
}

export function required(row: CsvRow, field: string) {
  const value = row[field];
  if (!value) throw new Error('Missing value for ' + field);
  return value;
}

export function naturalNumber(value: string, field: string) {
  if (!/^\d+$/.test(value) || Number(value) > 2_147_483_647) {
    throw new Error('Invalid ' + field + ': ' + JSON.stringify(value));
  }
  return Number(value);
}

export function dateString(value: string) {
  if (!/^\d{8}$/.test(value)) throw new Error('Invalid GTFS date ' + JSON.stringify(value));
  const date = value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6);
  if (!isCalendarDate(date)) throw new Error('Invalid GTFS date ' + JSON.stringify(value));
  return date;
}

export function isCalendarDate(value: string) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function stopTime(value: string) {
  if (!value) return null;
  if (!/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(value)) {
    throw new Error('Invalid GTFS stop time ' + JSON.stringify(value));
  }
  const [hours, minutes, seconds] = value.split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}
