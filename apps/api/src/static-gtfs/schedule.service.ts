import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

type StationResult = { stopId: string; name: string };
type ScheduleQuery = {
  origin: string;
  destination: string;
  date: string;
  from: string;
  to: string;
};

type ScheduledTrip = {
  feedId: string;
  tripId: string;
  routeId: string;
  routeName: string;
  headsign: string | null;
  serviceDate: string;
  originPlatformId: string;
  destinationPlatformId: string;
  departureTime: Date;
  arrivalTime: Date;
};

@Injectable()
export class ScheduleService implements OnModuleDestroy {
  private readonly prisma: PrismaClient;

  constructor(config: ConfigService) {
    const adapter = new PrismaPg({ connectionString: config.getOrThrow<string>('DATABASE_URL') });
    this.prisma = new PrismaClient({ adapter });
  }

  async onModuleDestroy() {
    await this.prisma.$disconnect();
  }

  searchStations(query: string) {
    const prefix = query.replace(/[\\%_]/g, '\\$&') + '%';
    return this.prisma.$queryRaw<StationResult[]>`
      SELECT station.stop_id AS "stopId", station.name
      FROM stations AS station
      WHERE lower(station.name) LIKE lower(${prefix})
        AND EXISTS (
          SELECT 1 FROM gtfs_stops AS stop
          WHERE stop.station_id = station.stop_id AND stop.location_type = 1
        )
      ORDER BY lower(station.name), station.stop_id
      LIMIT 20
    `;
  }

  findTrips({ origin, destination, date, from, to }: ScheduleQuery) {
    const endOffset = to < from ? 1 : 0;

    // GTFS counts seconds from local noon minus twelve elapsed hours on the service day.
    return this.prisma.$queryRaw<ScheduledTrip[]>`
      WITH window_bounds AS (
        SELECT
          (${date}::date + ${from}::time) AT TIME ZONE 'Australia/Sydney' AS starts_at,
          ((${date}::date + ${endOffset}::int) + ${to}::time) AT TIME ZONE 'Australia/Sydney' AS ends_at
      ),
      -- The latest GTFS time is 99:59:59. Include earlier days and the DST boundary.
      service_days AS (
        SELECT
          ${date}::date + days.offset_days AS service_date,
          (((${date}::date + days.offset_days) + time '12:00') AT TIME ZONE 'Australia/Sydney')
            - interval '12 hours' AS service_start
        FROM generate_series(-5, ${endOffset}::int + 1) AS days(offset_days)
      )
      SELECT
        trip.feed_id AS "feedId",
        trip.id AS "tripId",
        trip.route_id AS "routeId",
        COALESCE(NULLIF(route.short_name, ''), route.long_name) AS "routeName",
        trip.headsign,
        to_char(day.service_date, 'YYYY-MM-DD') AS "serviceDate",
        board.stop_id AS "originPlatformId",
        alight.stop_id AS "destinationPlatformId",
        day.service_start + board.departure_seconds * interval '1 second' AS "departureTime",
        day.service_start + alight.arrival_seconds * interval '1 second' AS "arrivalTime"
      FROM gtfs_stops AS origin_stop
      JOIN gtfs_stop_times AS board ON (board.feed_id, board.stop_id) = (origin_stop.feed_id, origin_stop.id)
      JOIN gtfs_trips AS trip ON (trip.feed_id, trip.id) = (board.feed_id, board.trip_id)
      JOIN gtfs_routes AS route ON (route.feed_id, route.id) = (trip.feed_id, trip.route_id)
      JOIN gtfs_services AS service ON (service.feed_id, service.id) = (trip.feed_id, trip.service_id)
      CROSS JOIN window_bounds AS bounds
      JOIN service_days AS day ON day.service_start + board.departure_seconds * interval '1 second'
        >= bounds.starts_at AND day.service_start + board.departure_seconds * interval '1 second' < bounds.ends_at
      LEFT JOIN gtfs_service_exceptions AS exception
        ON (exception.feed_id, exception.service_id, exception.date) = (service.feed_id, service.id, day.service_date)
      JOIN LATERAL (
        SELECT reached.stop_id, reached.arrival_seconds
        FROM gtfs_stop_times AS reached
        JOIN gtfs_stops AS destination_stop
          ON (destination_stop.feed_id, destination_stop.id) = (reached.feed_id, reached.stop_id)
        WHERE (reached.feed_id, reached.trip_id) = (board.feed_id, board.trip_id)
          AND reached.stop_sequence > board.stop_sequence AND reached.arrival_seconds >= board.departure_seconds
          AND reached.drop_off_type <> 1 AND destination_stop.station_id = ${destination}
        ORDER BY reached.stop_sequence
        LIMIT 1
      ) AS alight ON true
      WHERE origin_stop.station_id = ${origin} AND board.pickup_type <> 1
        AND COALESCE(
          exception.added,
          day.service_date BETWEEN service.start_date AND service.end_date
            AND service.weekdays[EXTRACT(ISODOW FROM day.service_date)::int],
          false
        )
      ORDER BY "departureTime", "arrivalTime", trip.feed_id, trip.id, board.stop_sequence
      LIMIT 50
    `;
  }
}
