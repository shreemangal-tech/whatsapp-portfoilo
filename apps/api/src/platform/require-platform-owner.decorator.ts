import { applyDecorators, UseGuards } from '@nestjs/common';

import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { PlatformOwnerGuard } from './platform-owner.guard.js';

export function RequirePlatformOwner(): MethodDecorator & ClassDecorator {
  return applyDecorators(UseGuards(AccessTokenGuard, PlatformOwnerGuard));
}
