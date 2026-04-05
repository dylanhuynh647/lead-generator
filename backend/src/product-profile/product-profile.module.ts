import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Persona } from '../entities/persona.entity';
import { ProductProfile } from '../entities/product-profile.entity';
import { Query } from '../entities/query.entity';
import { QuerySet } from '../entities/query-set.entity';
import { QwenModule } from '../qwen/qwen.module';
import { ScrapeJobsModule } from '../scrape-jobs/scrape-jobs.module';
import { ProductProfileController } from './product-profile.controller';
import { ProductProfileService } from './product-profile.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ProductProfile, QuerySet, Persona, Query]),
    QwenModule,
    ScrapeJobsModule,
  ],
  controllers: [ProductProfileController],
  providers: [ProductProfileService],
  exports: [ProductProfileService],
})
export class ProductProfileModule {}
