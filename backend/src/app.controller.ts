import { Controller, Get, Post } from '@nestjs/common';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  health() {
    return this.appService.health();
  }

  @Get('health/process')
  processHealth() {
    return this.appService.processHealth();
  }

  @Post('admin/clear-database')
  clearDatabase() {
    return this.appService.clearDatabase();
  }
}
