-- CreateTable
CREATE TABLE "gtfs_feeds" (
    "id" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,

    CONSTRAINT "gtfs_feeds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gtfs_stops" (
    "feed_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "name" TEXT,
    "location_type" INTEGER NOT NULL,
    "parent_stop_id" TEXT,
    "station_id" TEXT,

    CONSTRAINT "gtfs_stops_pkey" PRIMARY KEY ("feed_id","id")
);

-- CreateTable
CREATE TABLE "gtfs_routes" (
    "feed_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "short_name" TEXT NOT NULL,
    "long_name" TEXT NOT NULL,
    "type" INTEGER NOT NULL,

    CONSTRAINT "gtfs_routes_pkey" PRIMARY KEY ("feed_id","id")
);

-- CreateTable
CREATE TABLE "gtfs_services" (
    "feed_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "start_date" DATE,
    "end_date" DATE,
    "weekdays" BOOLEAN[],

    CONSTRAINT "gtfs_services_pkey" PRIMARY KEY ("feed_id","id")
);

-- CreateTable
CREATE TABLE "gtfs_service_exceptions" (
    "feed_id" TEXT NOT NULL,
    "service_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "added" BOOLEAN NOT NULL,

    CONSTRAINT "gtfs_service_exceptions_pkey" PRIMARY KEY ("feed_id","service_id","date")
);

-- CreateTable
CREATE TABLE "gtfs_trips" (
    "feed_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "route_id" TEXT NOT NULL,
    "service_id" TEXT NOT NULL,
    "headsign" TEXT,

    CONSTRAINT "gtfs_trips_pkey" PRIMARY KEY ("feed_id","id")
);

-- CreateTable
CREATE TABLE "gtfs_stop_times" (
    "feed_id" TEXT NOT NULL,
    "trip_id" TEXT NOT NULL,
    "stop_sequence" INTEGER NOT NULL,
    "stop_id" TEXT NOT NULL,
    "arrival_seconds" INTEGER,
    "departure_seconds" INTEGER,
    "pickup_type" INTEGER NOT NULL,
    "drop_off_type" INTEGER NOT NULL,

    CONSTRAINT "gtfs_stop_times_pkey" PRIMARY KEY ("feed_id","trip_id","stop_sequence")
);

-- CreateIndex
CREATE INDEX "gtfs_stops_station_id_location_type_idx" ON "gtfs_stops"("station_id", "location_type");

-- CreateIndex
CREATE INDEX "gtfs_trips_feed_id_route_id_idx" ON "gtfs_trips"("feed_id", "route_id");

-- CreateIndex
CREATE INDEX "gtfs_trips_feed_id_service_id_idx" ON "gtfs_trips"("feed_id", "service_id");

-- CreateIndex
CREATE INDEX "gtfs_stop_times_feed_id_stop_id_departure_seconds_idx" ON "gtfs_stop_times"("feed_id", "stop_id", "departure_seconds");

-- AddForeignKey
ALTER TABLE "gtfs_stops" ADD CONSTRAINT "gtfs_stops_feed_id_fkey" FOREIGN KEY ("feed_id") REFERENCES "gtfs_feeds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_stops" ADD CONSTRAINT "gtfs_stops_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "stations"("stop_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_routes" ADD CONSTRAINT "gtfs_routes_feed_id_fkey" FOREIGN KEY ("feed_id") REFERENCES "gtfs_feeds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_services" ADD CONSTRAINT "gtfs_services_feed_id_fkey" FOREIGN KEY ("feed_id") REFERENCES "gtfs_feeds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_service_exceptions" ADD CONSTRAINT "gtfs_service_exceptions_feed_id_service_id_fkey" FOREIGN KEY ("feed_id", "service_id") REFERENCES "gtfs_services"("feed_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_trips" ADD CONSTRAINT "gtfs_trips_feed_id_route_id_fkey" FOREIGN KEY ("feed_id", "route_id") REFERENCES "gtfs_routes"("feed_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_trips" ADD CONSTRAINT "gtfs_trips_feed_id_service_id_fkey" FOREIGN KEY ("feed_id", "service_id") REFERENCES "gtfs_services"("feed_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_stop_times" ADD CONSTRAINT "gtfs_stop_times_feed_id_trip_id_fkey" FOREIGN KEY ("feed_id", "trip_id") REFERENCES "gtfs_trips"("feed_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gtfs_stop_times" ADD CONSTRAINT "gtfs_stop_times_feed_id_stop_id_fkey" FOREIGN KEY ("feed_id", "stop_id") REFERENCES "gtfs_stops"("feed_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Support case-insensitive station autocomplete with a B-tree prefix scan.
CREATE INDEX "stations_name_lower_prefix_idx" ON "stations" (lower("name") text_pattern_ops);
