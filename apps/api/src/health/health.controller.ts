import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';

import { HealthService } from './health.service.js';

@ApiTags('health')
@Controller({ path: 'health', version: [VERSION_NEUTRAL] })
@SkipThrottle()
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Process liveness probe' })
  @ApiOkResponse({ description: 'The API process is running.' })
  live(): ReturnType<HealthService['liveness']> {
    return this.healthService.liveness();
  }

  @Get('ready')
  @ApiOperation({ summary: 'Dependency readiness probe' })
  @ApiOkResponse({ description: 'Required configured dependencies are ready.' })
  async ready(): Promise<Awaited<ReturnType<HealthService['readiness']>>> {
    return await this.healthService.readiness();
  }
}
