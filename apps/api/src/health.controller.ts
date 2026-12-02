import {
  Controller,
  Get,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { Client } from 'pg';

@Controller('health')
export class HealthController {
  constructor(private readonly config: ConfigService) { }

  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  async ready() {
    const [postgres, redis] = await Promise.allSettled([
      this.checkPostgres(),
      this.checkRedis(),
    ]);

    const checks = {
      postgres: postgres.status === 'fulfilled' ? 'up' : 'down',
      redis: redis.status === 'fulfilled' ? 'up' : 'down',
    };

    if (checks.postgres === 'down' || checks.redis === 'down') {
      throw new ServiceUnavailableException({ status: 'unavailable', checks });
    }

    return { status: 'ok', checks };
  }

  private async checkPostgres() {
    const client = new Client({
      connectionString: this.config.getOrThrow<string>('DATABASE_URL'),
      connectionTimeoutMillis: 1_000,
      query_timeout: 1_000,
    });

    // An idle socket error can arrive while the probe is closing.
    client.on('error', () => { });

    try {
      await client.connect();
      await client.query('SELECT 1');
    } finally {
      await client.end();
    }
  }

  private async checkRedis() {
    const client = new Redis(this.config.getOrThrow<string>('REDIS_URL'), {
      lazyConnect: true,
      connectTimeout: 1_000,
      commandTimeout: 1_000,
      retryStrategy: () => null,
    });

    try {
      if ((await client.ping()) !== 'PONG') {
        throw new Error('Unexpected Redis PING response');
      }
    } finally {
      client.disconnect();
    }
  }
}