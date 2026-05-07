import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { List } from '../entities/list.entity';
import { ListItem } from '../entities/list-item.entity';
import { Lead } from '../entities/lead.entity';
import { CreateListDto } from './dto/create-list.dto';
import { UpdateListDto } from './dto/update-list.dto';
import { AddItemsToListDto, UpdateListItemDto } from './dto/add-items.dto';

@Injectable()
export class ListsService {
  constructor(
    @InjectRepository(List)
    private readonly listRepo: Repository<List>,
    @InjectRepository(ListItem)
    private readonly itemRepo: Repository<ListItem>,
    @InjectRepository(Lead)
    private readonly leadRepo: Repository<Lead>,
  ) {}

  // List CRUD operations
  async createList(dto: CreateListDto): Promise<List> {
    const name = dto.name.trim();
    if (!name) {
      throw new BadRequestException('List name is required');
    }
    const list = this.listRepo.create({
      name,
      description: dto.description?.trim() || null,
      metadata: {},
    });
    return this.listRepo.save(list);
  }

  async getAllLists(): Promise<
    Array<{
      id: string;
      name: string;
      description: string | null;
      createdAt: Date;
      updatedAt: Date;
      itemCount: number;
    }>
  > {
    const lists = await this.listRepo
      .createQueryBuilder('list')
      .leftJoinAndSelect('list.items', 'items')
      .select('list.id')
      .addSelect('list.name')
      .addSelect('list.description')
      .addSelect('list.createdAt')
      .addSelect('list.updatedAt')
      .addSelect('COUNT(items.id)', 'itemCount')
      .groupBy('list.id')
      .orderBy('list.updatedAt', 'DESC')
      .getRawMany();

    return lists.map((row) => ({
      id: row.list_id,
      name: row.list_name,
      description: row.list_description,
      createdAt: row.list_createdAt,
      updatedAt: row.list_updatedAt,
      itemCount:
        parseInt(
          String(row.itemCount ?? row.itemcount ?? row.items_count ?? 0),
          10,
        ) || 0,
    }));
  }

  async getListWithItems(listId: string): Promise<List> {
    const list = await this.listRepo.findOne({
      where: { id: listId },
      relations: ['items', 'items.lead'],
      order: { items: { addedAt: 'DESC' } },
    });

    if (!list) {
      throw new NotFoundException(`List with ID ${listId} not found`);
    }

    return list;
  }

  async updateList(listId: string, dto: UpdateListDto): Promise<List> {
    const list = await this.listRepo.findOne({ where: { id: listId } });
    if (!list) {
      throw new NotFoundException(`List with ID ${listId} not found`);
    }

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) {
        throw new BadRequestException('List name is required');
      }
      list.name = name;
    }
    if (dto.description !== undefined) {
      list.description = dto.description?.trim() || null;
    }

    return this.listRepo.save(list);
  }

  async deleteList(listId: string): Promise<void> {
    const result = await this.listRepo.delete(listId);
    if (result.affected === 0) {
      throw new NotFoundException(`List with ID ${listId} not found`);
    }
  }

  // List items operations
  async addItemsToList(
    listId: string,
    dto: AddItemsToListDto,
  ): Promise<ListItem[]> {
    // Verify list exists
    const list = await this.listRepo.findOne({ where: { id: listId } });
    if (!list) {
      throw new NotFoundException(`List with ID ${listId} not found`);
    }

    // Verify all leads exist
    const leads = await this.leadRepo.find({
      where: { id: dto.leadIds[0] ? In(dto.leadIds) : undefined },
    });

    if (leads.length !== dto.leadIds.length) {
      throw new BadRequestException('One or more leads do not exist');
    }

    // Add items, skipping duplicates
    const items: ListItem[] = [];
    for (const leadId of dto.leadIds) {
      const existingItem = await this.itemRepo.findOne({
        where: { listId, leadId },
      });

      if (!existingItem) {
        const item = this.itemRepo.create({
          listId,
          leadId,
          notes: null,
        });
        items.push(await this.itemRepo.save(item));
      }
    }

    return items;
  }

  async removeItemFromList(listId: string, leadId: string): Promise<void> {
    const result = await this.itemRepo.delete({ listId, leadId });
    if (result.affected === 0) {
      throw new NotFoundException(
        `Item with leadId ${leadId} not found in list ${listId}`,
      );
    }
  }

  async updateListItem(
    listId: string,
    leadId: string,
    dto: UpdateListItemDto,
  ): Promise<ListItem> {
    const item = await this.itemRepo.findOne({
      where: { listId, leadId },
    });

    if (!item) {
      throw new NotFoundException(
        `Item with leadId ${leadId} not found in list ${listId}`,
      );
    }

    if (dto.notes !== undefined) {
      item.notes = dto.notes;
    }

    return this.itemRepo.save(item);
  }

  // Get lists containing a specific lead
  async getListsForLead(leadId: string): Promise<List[]> {
    const items = await this.itemRepo.find({
      where: { leadId },
      relations: ['list'],
    });

    return items.map((item) => item.list);
  }
}
