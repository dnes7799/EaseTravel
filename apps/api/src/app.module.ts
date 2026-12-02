import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';
import { HealthController } from './health.controller';
import { ScheduleController } from './static-gtfs/schedule.controller';
import { ScheduleService } from './static-gtfs/schedule.service';

function validateEnvironment(env: Record<string, unknown>) {
  const protocols = {
    DATABASE_URL: ['postgresql:', 'postgres:'],
    REDIS_URL: ['redis:', 'rediss:'],
  };

  for (const [name, allowedProtocols] of Object.entries(protocols)) {
    const value = env[name];
    const url = typeof value === 'string' ? URL.parse(value) : null;

    if (!url?.hostname || !allowedProtocols.includes(url.protocol)) {
      throw new Error(`${name} must be a valid connection URL`);
    }
  }

  return env;
}

@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: resolve(__dirname, '../../../.env'),
      validate: validateEnvironment,
    }),
  ],
  controllers: [HealthController, ScheduleController],
  providers: [ScheduleService],
})
export class AppModule {}
