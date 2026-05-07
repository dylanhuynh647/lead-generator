import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApolloCompany } from '../entities/apollo-company.entity';
import { ApolloCsvLookupService } from '../scraper/apollo-csv-lookup.service';

@Module({
  imports: [TypeOrmModule.forFeature([ApolloCompany])],
  providers: [ApolloCsvLookupService],
  exports: [ApolloCsvLookupService],
})
export class ApolloCsvModule {}
