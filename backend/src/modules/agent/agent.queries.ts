import type { Prisma, PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../lib/errors.js';
import type { Paginated } from '../../lib/schemas.js';
import {
  toAgentRunDto,
  toDraftResponseDto,
  type AgentRunDto,
  type DraftResponseDto,
} from './agent.mapper.js';
import type { AgentRunsRepository } from './agentRuns.repository.js';

const DRAFT_INCLUDE = {
  run: { select: { toolCalls: true } },
  approvals: {
    include: { reviewer: { select: { id: true, name: true, role: true } } },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.DraftReplyInclude;

/** Read side of the agent module: run traces and draft history. */
export class AgentQueries {
  constructor(
    private readonly db: PrismaClient,
    private readonly runs: AgentRunsRepository,
  ) {}

  async getRun(runId: string): Promise<AgentRunDto> {
    const run = await this.runs.findById(runId);
    if (!run) throw new NotFoundError('Agent run', runId);
    return toAgentRunDto(run);
  }

  async listRuns(
    ticketId: string,
    page: { limit: number; offset: number },
  ): Promise<Paginated<AgentRunDto>> {
    await this.ensureTicket(ticketId);
    const { rows, total } = await this.runs.listByTicket(ticketId, page);
    return { data: rows.map(toAgentRunDto), pagination: { ...page, total } };
  }

  async getDraft(draftId: string): Promise<DraftResponseDto> {
    const draft = await this.db.draftReply.findUnique({
      where: { draftId },
      include: DRAFT_INCLUDE,
    });
    if (!draft) throw new NotFoundError('Draft', draftId);
    return toDraftResponseDto(draft, draft.run.toolCalls, draft.approvals);
  }

  async listDrafts(
    ticketId: string,
    page: { limit: number; offset: number },
  ): Promise<Paginated<DraftResponseDto>> {
    await this.ensureTicket(ticketId);
    const where = { ticketId };
    const [rows, total] = await this.db.$transaction([
      this.db.draftReply.findMany({
        where,
        include: DRAFT_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { draftId: 'asc' }],
        take: page.limit,
        skip: page.offset,
      }),
      this.db.draftReply.count({ where }),
    ]);
    return {
      data: rows.map((draft) => toDraftResponseDto(draft, draft.run.toolCalls, draft.approvals)),
      pagination: { ...page, total },
    };
  }

  private async ensureTicket(ticketId: string): Promise<void> {
    const ticket = await this.db.ticket.findUnique({
      where: { ticketId },
      select: { ticketId: true },
    });
    if (!ticket) throw new NotFoundError('Ticket', ticketId);
  }
}
