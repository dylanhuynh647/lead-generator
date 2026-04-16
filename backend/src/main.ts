import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ExpressAdapter } from '@bull-board/express';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { createBullBoard } from '@bull-board/api';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import helmet from 'helmet';
import auth from 'basic-auth';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { Logger } from 'nestjs-pino';
import { QUEUE_ENRICH, QUEUE_SCRAPE } from './queues/queue.constants';
import { QUEUE_COMPANY_FIT } from './company-fit/company-fit.queue';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const config = app.get(ConfigService);
  const port = Number(config.get('BACKEND_PORT') ?? 4000);
  const frontendOrigin = config.get<string>('FRONTEND_ORIGIN') ?? 'http://localhost:3000';

  app.use(helmet());
  app.enableCors({ origin: frontendOrigin, credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath('/admin/queues');
  const scrapeQueue = app.get<Queue>(getQueueToken(QUEUE_SCRAPE));
  const enrichQueue = app.get<Queue>(getQueueToken(QUEUE_ENRICH));
  const companyFitQueue = app.get<Queue>(getQueueToken(QUEUE_COMPANY_FIT));
  createBullBoard({
    queues: [new BullMQAdapter(scrapeQueue), new BullMQAdapter(enrichQueue), new BullMQAdapter(companyFitQueue)],
    serverAdapter,
  });
  const queueUser = config.get<string>('QUEUE_ADMIN_USER');
  const queuePass = config.get<string>('QUEUE_ADMIN_PASSWORD');
  const expressApp = app.getHttpAdapter().getInstance();
  const boardRouter = serverAdapter.getRouter();
  if (queueUser && queuePass) {
    expressApp.use('/admin/queues', (req: Request, res: Response, next: NextFunction) => {
      const credentials = auth(req);
      if (!credentials || credentials.name !== queueUser || credentials.pass !== queuePass) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Bull Board"');
        res.status(401).end('Auth required');
        return;
      }
      next();
    });
  }
  expressApp.use('/admin/queues', boardRouter);

  await app.listen(port, '0.0.0.0');
}
bootstrap();
