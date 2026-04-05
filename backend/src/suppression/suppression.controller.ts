import { Body, Controller, Get, Post } from '@nestjs/common';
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
}
