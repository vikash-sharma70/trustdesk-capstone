import type { ToolCatalog } from '@prisma/client';

export interface ToolDto {
  tool_name: string;
  description: string;
  risk_level: ToolCatalog['riskLevel'];
  requires_human_approval: boolean;
  allowed_categories: ToolCatalog['allowedCategories'];
  required_fields: string[];
  max_amount_inr: number | null;
}

export function toToolDto(tool: ToolCatalog): ToolDto {
  return {
    tool_name: tool.toolName,
    description: tool.description,
    risk_level: tool.riskLevel,
    requires_human_approval: tool.requiresHumanApproval,
    allowed_categories: tool.allowedCategories,
    required_fields: tool.requiredFields,
    max_amount_inr: tool.maxAmountInr,
  };
}
