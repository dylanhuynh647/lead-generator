import { BadRequestException, Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { SuppressionService } from './suppression.service';
import { AddSuppressionDto } from './dto/add-suppression.dto';

@Controller('suppression')
export class SuppressionController {
  constructor(private readonly service: SuppressionService) {}

  @Get()
  list() {
    return this.service.findAll();
  }

  @Post()
  add(@Body() dto: AddSuppressionDto) {
    return this.service.add(dto);
  }

  @Get('unsubscribe')
  async unsubscribe(
    @Query('email') email: string,
    @Res({ passthrough: false }) res: Response,
  ): Promise<void> {
    const normalized = String(email ?? '').trim().toLowerCase();
    if (!/.+@.+\..+/.test(normalized)) {
      throw new BadRequestException('A valid email is required');
    }

    await this.service.unsubscribeEmail(normalized);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Unsubscribed</title>
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #061226; color: #f5f7fb; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      main { width: min(92vw, 520px); border: 1px solid rgba(255,255,255,.14); border-radius: 24px; padding: 28px; background: rgba(8,18,41,.92); box-shadow: 0 24px 90px rgba(0,0,0,.32); }
      p { color: rgba(245,247,251,.72); line-height: 1.6; }
      strong { color: #f5b800; }
    </style>
  </head>
  <body>
    <main>
      <h1>You're unsubscribed</h1>
      <p><strong>${escapeHtml(normalized)}</strong> has been added to the do-not-contact list. Future lead imports, scraping results, and email draft generation will exclude this address.</p>
    </main>
  </body>
</html>`);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
