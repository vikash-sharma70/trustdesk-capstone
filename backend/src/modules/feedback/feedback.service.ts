import type { AgentRunType, Feedback, PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError } from '../../lib/errors.js';
import { newId } from '../../lib/ids.js';
import { toIso } from '../../lib/serialize.js';
import type { AuthUser } from '../auth/auth.types.js';
import type { FeedbackSummaryQuery, PutFeedbackInput } from './feedback.schemas.js';

/** Run types a human can rate: the two user-facing AI outputs. */
const RATEABLE: readonly AgentRunType[] = ['triage', 'draft_reply'];

export interface FeedbackDto {
  feedback_id: string;
  run_id: string;
  run_type: AgentRunType;
  rating: number;
  comment: string | null;
  user: { id: string; name: string; role: string };
  created_at: string;
  updated_at: string;
}

export interface RatingSummary {
  count: number;
  average_rating: number | null;
  /** Number of ratings for each star value, `"1"` to `"5"`. */
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
}

export interface RunFeedbackDto {
  run_id: string;
  summary: RatingSummary;
  data: FeedbackDto[];
}

export interface FeedbackSummaryDto {
  overall: RatingSummary;
  by_run_type: Record<'triage' | 'draft_reply', RatingSummary>;
  /** Most recent ratings of 1-2 stars, the ones worth reviewing first. */
  recent_low_ratings: FeedbackDto[];
}

type FeedbackWithUser = Feedback & { user: { id: string; name: string; role: string } };

const USER_SELECT = { user: { select: { id: true, name: true, role: true } } } as const;

function toDto(row: FeedbackWithUser): FeedbackDto {
  return {
    feedback_id: row.feedbackId,
    run_id: row.runId,
    run_type: row.runType,
    rating: row.rating,
    comment: row.comment,
    user: row.user,
    created_at: toIso(row.createdAt),
    updated_at: toIso(row.updatedAt),
  };
}

function summarize(ratings: number[]): RatingSummary {
  const distribution = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
  for (const r of ratings) distribution[String(r) as keyof typeof distribution] += 1;
  const total = ratings.reduce((sum, r) => sum + r, 0);
  return {
    count: ratings.length,
    average_rating: ratings.length === 0 ? null : Math.round((total / ratings.length) * 100) / 100,
    distribution,
  };
}

/**
 * Human feedback on AI quality. Ratings are stored per run (one per user, replaceable), so
 * a score always points at the exact prompt, model, retrieved documents and output it rates.
 */
export class FeedbackService {
  constructor(private readonly db: PrismaClient) {}

  async put(runId: string, user: AuthUser, input: PutFeedbackInput): Promise<FeedbackDto> {
    const run = await this.db.agentRun.findUnique({
      where: { runId },
      select: { runType: true, status: true },
    });
    if (!run) throw new NotFoundError('Agent run', runId);
    if (!RATEABLE.includes(run.runType)) {
      throw new ConflictError(`Only triage and draft runs can be rated (this is ${run.runType})`);
    }
    if (run.status === 'running') throw new ConflictError('The run has not finished yet');

    const comment = input.comment?.trim() || null;
    const row = await this.db.feedback.upsert({
      where: { runId_userId: { runId, userId: user.id } },
      create: {
        feedbackId: newId('fb'),
        runId,
        runType: run.runType,
        userId: user.id,
        rating: input.rating,
        comment,
      },
      update: { rating: input.rating, comment },
      include: USER_SELECT,
    });
    return toDto(row);
  }

  async forRun(runId: string): Promise<RunFeedbackDto> {
    const run = await this.db.agentRun.findUnique({ where: { runId }, select: { runId: true } });
    if (!run) throw new NotFoundError('Agent run', runId);
    const rows = await this.db.feedback.findMany({
      where: { runId },
      include: USER_SELECT,
      orderBy: { updatedAt: 'desc' },
    });
    return { run_id: runId, summary: summarize(rows.map((r) => r.rating)), data: rows.map(toDto) };
  }

  async summary(query: FeedbackSummaryQuery): Promise<FeedbackSummaryDto> {
    const where = query.since ? { updatedAt: { gte: new Date(query.since) } } : {};
    const [ratings, low] = await Promise.all([
      this.db.feedback.findMany({ where, select: { rating: true, runType: true } }),
      this.db.feedback.findMany({
        where: { ...where, rating: { lte: 2 } },
        include: USER_SELECT,
        orderBy: { updatedAt: 'desc' },
        take: 10,
      }),
    ]);
    const of = (type: AgentRunType) =>
      summarize(ratings.filter((r) => r.runType === type).map((r) => r.rating));
    return {
      overall: summarize(ratings.map((r) => r.rating)),
      by_run_type: { triage: of('triage'), draft_reply: of('draft_reply') },
      recent_low_ratings: low.map(toDto),
    };
  }
}
