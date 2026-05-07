import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ListsService } from './lists.service';
import { CreateListDto } from './dto/create-list.dto';
import { UpdateListDto } from './dto/update-list.dto';
import { AddItemsToListDto, UpdateListItemDto } from './dto/add-items.dto';

@Controller('lists')
export class ListsController {
  constructor(private readonly lists: ListsService) {}

  // List CRUD
  @Post()
  createList(@Body() dto: CreateListDto) {
    return this.lists.createList(dto);
  }

  @Get()
  getAllLists() {
    return this.lists.getAllLists();
  }

  // Get lists containing a lead. Keep this before :id so "lead" is not captured as a list id.
  @Get('lead/:leadId')
  getListsForLead(@Param('leadId') leadId: string) {
    return this.lists.getListsForLead(leadId);
  }

  @Get(':id')
  getListWithItems(@Param('id') id: string) {
    return this.lists.getListWithItems(id);
  }

  @Patch(':id')
  updateList(@Param('id') id: string, @Body() dto: UpdateListDto) {
    return this.lists.updateList(id, dto);
  }

  @Delete(':id')
  async deleteList(@Param('id') id: string) {
    await this.lists.deleteList(id);
    return { success: true };
  }

  // List items
  @Post(':id/items')
  addItemsToList(@Param('id') id: string, @Body() dto: AddItemsToListDto) {
    return this.lists.addItemsToList(id, dto);
  }

  @Delete(':id/items/:leadId')
  async removeItemFromList(
    @Param('id') id: string,
    @Param('leadId') leadId: string,
  ) {
    await this.lists.removeItemFromList(id, leadId);
    return { success: true };
  }

  @Patch(':id/items/:leadId')
  updateListItem(
    @Param('id') id: string,
    @Param('leadId') leadId: string,
    @Body() dto: UpdateListItemDto,
  ) {
    return this.lists.updateListItem(id, leadId, dto);
  }
}
