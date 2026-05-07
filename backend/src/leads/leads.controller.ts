import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  BadRequestException,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  ApolloCsvLookupService,
  type ApolloCsvUpload,
} from '../scraper/apollo-csv-lookup.service';
import { LeadsService } from './leads.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import { BulkLeadActionDto } from './dto/bulk-lead-action.dto';
import { UpdateLeadStatusDto } from './dto/update-lead-status.dto';
import { UpdateLeadTagsDto } from './dto/update-lead-tags.dto';
import { CreateEmailDraftsDto } from './dto/create-email-drafts.dto';
import { SendTestEmailDto } from './dto/send-test-email.dto';
import { filterCompanyBusinessEmails } from '../common/email-blocklist';

@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly apolloCsv: ApolloCsvLookupService,
  ) {}

  @Get()
  list(@Query() query: LeadQueryDto) {
    return this.leads.findFiltered(query);
  }

  @Get('export')
  async export(
    @Query('format') format: string,
    @Res({ passthrough: false }) res: Response,
  ): Promise<void> {
    const fmt = format === 'json' ? 'json' : 'csv';
    const rows = await this.leads.listExportRows();
    if (fmt === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="leads.json"');
      res.send(JSON.stringify(rows, null, 2));
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="leads.csv"');
    res.send(LeadsService.toCsv(rows));
  }

  @Post()
  create(@Body() dto: CreateLeadDto) {
    if (
      dto.emails?.length &&
      filterCompanyBusinessEmails(
        dto.emails,
        dto.domain ?? dto.sourceUrl,
      ).length === 0
    ) {
      throw new BadRequestException(
        'No valid business emails after domain validation',
      );
    }
    return this.leads.create(dto);
  }

  @Post('bulk')
  bulk(@Body() dto: BulkLeadActionDto) {
    return this.leads.bulkAction(dto);
  }

  @Post('email-drafts')
  createEmailDrafts(@Body() dto: CreateEmailDraftsDto) {
    return this.leads.createEmailDrafts(dto.leadIds);
  }

  @Post('email-test-send')
  testSendEmails(@Body() dto: SendTestEmailDto) {
    return this.leads.testSendEmails(dto);
  }

  @Post('apollo-csv')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024, files: 1 },
      fileFilter: (
        _req: unknown,
        file: { originalname?: string },
        cb: (error: Error | null, acceptFile: boolean) => void,
      ) => {
        const name = file.originalname?.toLowerCase() ?? '';
        if (!name.endsWith('.csv')) {
          cb(new BadRequestException('Apollo upload must be a .csv file.'), false);
          return;
        }
        cb(null, true);
      },
    }),
  )
  uploadApolloCsv(@UploadedFile() file: ApolloCsvUpload | undefined) {
    return this.apolloCsv.ingestUploadedFile(file);
  }

  @Get(':id/agent-runs')
  agentRuns(@Param('id') id: string) {
    return this.leads.findAgentRuns(id);
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.leads.findOne(id);
  }

  @Patch(':id/status')
  setStatus(@Param('id') id: string, @Body() dto: UpdateLeadStatusDto) {
    return this.leads.updateStatus(id, dto.status);
  }

  @Patch(':id/tags')
  setTags(@Param('id') id: string, @Body() dto: UpdateLeadTagsDto) {
    return this.leads.updateTags(id, dto.tags);
  }

  @Post(':id/re-enrich')
  reEnrich(@Param('id') id: string) {
    return this.leads.reEnrich(id);
  }

  @Post('re-enrich-all')
  reEnrichAll() {
    return this.leads.reEnrichAll();
  }
}
