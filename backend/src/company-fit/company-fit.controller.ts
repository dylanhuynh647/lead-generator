import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CompanyFitService } from './company-fit.service';
import { CompanyFitQueryDto } from './dto/company-fit-query.dto';
import { TriggerBatchDto } from './dto/trigger-batch.dto';
import { TriggerOnDemandDto } from './dto/trigger-on-demand.dto';
import { TriggerRealTimeDto } from './dto/trigger-real-time.dto';
import { TriggerScheduledDto } from './dto/trigger-scheduled.dto';
import { UpsertIcpConfigDto } from './dto/upsert-icp-config.dto';

@Controller('company-fit')
export class CompanyFitController {
  constructor(private readonly service: CompanyFitService) {}

  @Get()
  async list(@Query() query: CompanyFitQueryDto) {
    return this.service.listRecords(query);
  }

  @Get('domain/:domain')
  async getByDomain(@Param('domain') domain: string) {
    return this.service.getRecordByDomain(domain);
  }

  @Get('icp')
  async getActiveIcp() {
    return this.service.getActiveIcp();
  }

  @Get('icp/versions')
  async listIcpVersions() {
    return this.service.listIcpConfigs();
  }

  @Post('icp')
  async upsertIcp(@Body() dto: UpsertIcpConfigDto) {
    return this.service.upsertIcpConfig(dto);
  }

  @Post('trigger/on-demand')
  async triggerOnDemand(@Body() dto: TriggerOnDemandDto) {
    return this.service.enqueueOnDemand(dto);
  }

  @Post('trigger/real-time')
  async triggerRealTime(@Body() dto: TriggerRealTimeDto) {
    return this.service.enqueueRealTime(dto);
  }

  @Post('trigger/batch')
  async triggerBatch(@Body() dto: TriggerBatchDto) {
    return this.service.enqueueBatch(dto);
  }

  @Post('trigger/scheduled')
  async triggerScheduled(@Body() dto: TriggerScheduledDto) {
    return this.service.enqueueScheduled(dto);
  }
}
