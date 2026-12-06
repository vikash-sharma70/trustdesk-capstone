import type { PrismaClient } from '@prisma/client';
import type { CatalogTool } from '../../guardrails/toolPolicy.js';
import { toToolDto, type ToolDto } from './tools.mapper.js';

export class ToolsService {
  constructor(private readonly db: PrismaClient) {}

  async listTools(): Promise<ToolDto[]> {
    const tools = await this.db.toolCatalog.findMany({ orderBy: { toolName: 'asc' } });
    return tools.map(toToolDto);
  }

  /** Catalog keyed by tool name, as used by the engine-side tool policy. */
  async getCatalog(): Promise<Map<string, CatalogTool & { description: string }>> {
    const tools = await this.db.toolCatalog.findMany({ orderBy: { toolName: 'asc' } });
    return new Map(
      tools.map((tool) => [
        tool.toolName,
        {
          toolName: tool.toolName,
          description: tool.description,
          riskLevel: tool.riskLevel,
          requiresHumanApproval: tool.requiresHumanApproval,
          allowedCategories: tool.allowedCategories,
          requiredFields: tool.requiredFields,
          maxAmountInr: tool.maxAmountInr,
        },
      ]),
    );
  }
}
