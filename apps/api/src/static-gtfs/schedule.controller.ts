import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { isCalendarDate } from './feed';
import { ScheduleService } from './schedule.service';

function requestValue(value: unknown, name: string) {
  if (typeof value !== 'string' || value.trim().length < 1 || value.trim().length > 120) {
    throw new BadRequestException(name + ' must be a non-blank string of at most 120 characters');
  }
  return value.trim();
}

@Controller('v1')
export class ScheduleController {
  constructor(private readonly schedule: ScheduleService) {}

  @Get('stations')
  stations(@Query('query') query: unknown) {
    return this.schedule.searchStations(requestValue(query, 'query'));
  }

  @Get('trips')
  async trips(
    @Query('origin') originQuery: unknown,
    @Query('destination') destinationQuery: unknown,
    @Query('date') dateQuery: unknown,
    @Query('from') fromQuery: unknown,
    @Query('to') toQuery: unknown,
  ) {
    const origin = requestValue(originQuery, 'origin');
    const destination = requestValue(destinationQuery, 'destination');
    const date = requestValue(dateQuery, 'date');
    const from = requestValue(fromQuery, 'from');
    const to = requestValue(toQuery, 'to');
    if (origin === destination) throw new BadRequestException('Choose two different stations');
    if (!isCalendarDate(date)) throw new BadRequestException('date must be a valid YYYY-MM-DD calendar date');
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!clock.test(from) || !clock.test(to) || from === to) {
      throw new BadRequestException('from and to must be different times in HH:MM format');
    }
    return {
      timezone: 'Australia/Sydney',
      trips: await this.schedule.findTrips({ origin, destination, date, from, to }),
    };
  }
}
