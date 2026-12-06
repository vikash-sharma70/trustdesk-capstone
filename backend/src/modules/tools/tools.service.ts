import type { PrismaClient } from '@prisma/client';
import { toToolDto, type ToolDto } from './tools.mapper.js';

export class ToolsService {
  constructor(private readonly db: PrismaClient) {}

  async listTools(): Promise<ToolDto[]> {
    const tools = await this.db.toolCatalog.findMany({ orderBy: { toolName: 'asc' } });
    return tools.map(toToolDto);
  }
}
