import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import type { AuthenticatedUser } from '@clinic/contracts';

import { AccessTokenGuard } from '../auth/access-token.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { PortfolioWorkspaceService } from './portfolio-workspace.service.js';

@Controller({ path: 'business/workspaces', version: '1' })
@UseGuards(AccessTokenGuard)
export class PortfolioWorkspaceController {
  constructor(private readonly workspaces: PortfolioWorkspaceService) {}

  @Post()
  create(@CurrentUser() user: AuthenticatedUser, @Body() input: unknown) {
    return this.workspaces.create(user.id, input);
  }
}
