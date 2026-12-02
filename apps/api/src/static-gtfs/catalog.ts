import { dateString, naturalNumber, required, type StaticFeed, weekdays } from './feed';

type Stop = {
  id: string;
  name: string | null;
  locationType: number;
  parentId: string | null;
};
type Service = { id: string; start: string | null; end: string | null; weekdays: boolean[] };
type Exception = { serviceId: string; date: string; added: boolean };

export async function readStops(feed: StaticFeed) {
  const stops = new Map<string, Stop>();
  for await (const row of feed.rows('stops.txt')) {
    const id = required(row, 'stop_id');
    if (stops.has(id)) throw new Error('Duplicate stop_id ' + id);
    const locationType = naturalNumber(row.location_type || '0', 'location_type');
    if (locationType > 4) throw new Error('Unsupported location_type for stop ' + id);
    const name = row.stop_name || null;
    if (locationType <= 2 && !name) throw new Error('Missing stop_name for stop ' + id);
    stops.set(id, { id, name, locationType, parentId: row.parent_station || null });
  }
  if (!stops.size) throw new Error('stops.txt contains no stops');

  return [...stops.values()].map((stop) => {
    const parent = stop.parentId ? stops.get(stop.parentId) : undefined;
    const parentType = stop.locationType === 4 ? 0 : 1;
    if (stop.parentId && (!parent || stop.locationType === 1 || parent.locationType !== parentType)) {
      throw new Error('Invalid parent_station for stop ' + stop.id);
    }
    if (!parent && stop.locationType >= 2) {
      throw new Error('Missing parent_station for stop ' + stop.id);
    }
    const stationId = stop.locationType === 1 ? stop.id
      : parent?.locationType === 1 ? parent.id : parent?.parentId ?? null;
    return { ...stop, stationId };
  });
}

export async function readServices(feed: StaticFeed) {
  const services = new Map<string, Service>();
  const exceptions: Exception[] = [];
  for await (const row of feed.rows('calendar.txt', true)) {
    const id = required(row, 'service_id');
    if (services.has(id)) throw new Error('Duplicate calendar service_id ' + id);
    const start = dateString(row.start_date);
    const end = dateString(row.end_date);
    if (end < start) throw new Error('Invalid date range for service ' + id);
    services.set(id, {
      id, start, end,
      weekdays: weekdays.map((day) => binaryFlag(row[day], day)),
    });
  }
  for await (const row of feed.rows('calendar_dates.txt', true)) {
    const serviceId = required(row, 'service_id');
    if (row.exception_type !== '1' && row.exception_type !== '2') {
      throw new Error('Invalid exception_type for service ' + serviceId);
    }
    if (!services.has(serviceId)) {
      services.set(serviceId, { id: serviceId, start: null, end: null, weekdays: weekdays.map(() => false) });
    }
    exceptions.push({ serviceId, date: dateString(row.date), added: row.exception_type === '1' });
  }
  if (!services.size) throw new Error('GTFS feed has no service calendar or date exceptions');
  return { services, exceptions };
}

function binaryFlag(value: string, field: string) {
  if (value !== '0' && value !== '1') throw new Error('Invalid calendar value for ' + field);
  return value === '1';
}
