import type { Prisma, PrismaClient, UserRole } from '@prisma/client';
import type { Logger } from '../lib/logger.js';
import { hashPassword, verifyPassword } from '../modules/auth/password.js';
import type { KnowledgeService } from '../modules/knowledge/knowledge.service.js';
import { parseMarkdownMetadata } from '../modules/knowledge/markdown.js';
import { PackValidationError, type SeedPack } from './packLoader.js';

export interface SeedSummary {
  customers: number;
  orders: number;
  tickets: number;
  tools: number;
  eval_cases: number;
  knowledge_documents: number;
  untrusted_documents: string[];
  users: number;
}

export const DEMO_USERS: ReadonlyArray<{ email: string; name: string; role: UserRole }> = [
  { email: 'agent@trustdesk.local', name: 'Demo Support Agent', role: 'support_agent' },
  { email: 'manager@trustdesk.local', name: 'Demo Support Manager', role: 'support_manager' },
  { email: 'admin@trustdesk.local', name: 'Demo Admin', role: 'admin' },
];

/** `YYYY-MM-DD` -> UTC midnight, matching Postgres `date` semantics. */
const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const nullableDate = (value: string | null) => (value ? date(value) : null);

/**
 * Idempotent seeding. Running it repeatedly converges to the same state:
 * - pack records are upserted by their source IDs;
 * - ticket workflow state (status, triage) is preserved on re-seed;
 * - knowledge documents go through the same ingest path as the API (checksummed);
 * - demo users are created, or re-synced to the configured password.
 */
export class SeedService {
  constructor(
    private readonly db: PrismaClient,
    private readonly knowledge: KnowledgeService,
    private readonly logger: Logger,
  ) {}

  async seed(pack: SeedPack, options: { demoPassword?: string }): Promise<SeedSummary> {
    await this.seedRelationalData(pack);
    const kb = await this.seedKnowledgeBase(pack);
    const users = options.demoPassword ? await this.seedDemoUsers(options.demoPassword) : 0;
    if (!options.demoPassword) {
      this.logger.warn('SEED_DEMO_PASSWORD not set: demo users were not created/updated');
    }

    return {
      customers: pack.customers.length,
      orders: pack.orders.length,
      tickets: pack.tickets.length,
      tools: pack.tools.length,
      eval_cases: pack.evalCases.length,
      knowledge_documents: kb.ingested,
      untrusted_documents: kb.results.filter((r) => !r.trusted).map((r) => r.doc_id),
      users,
    };
  }

  private async seedRelationalData(pack: SeedPack): Promise<void> {
    await this.db.$transaction(
      async (tx) => {
        for (const c of pack.customers) {
          const fields = {
            name: c.name,
            email: c.email,
            tier: c.tier,
            country: c.country,
            createdAt: date(c.created_at),
            verified: c.verified,
            tags: c.tags,
          };
          await tx.customer.upsert({
            where: { customerId: c.customer_id },
            create: { customerId: c.customer_id, ...fields },
            update: fields,
          });
        }

        for (const o of pack.orders) {
          const fields = {
            customerId: o.customer_id,
            status: o.status,
            placedAt: date(o.placed_at),
            deliveredAt: nullableDate(o.delivered_at),
            eligibleReturnUntil: nullableDate(o.eligible_return_until),
            total: o.total,
            currency: o.currency,
            paymentStatus: o.payment_status,
            trackingNumber: o.tracking_number,
          };
          await tx.order.upsert({
            where: { orderId: o.order_id },
            create: { orderId: o.order_id, ...fields },
            update: fields,
          });
          await tx.orderItem.deleteMany({ where: { orderId: o.order_id } });
          await tx.orderItem.createMany({
            data: o.items.map((item, position) => ({
              orderId: o.order_id,
              position,
              sku: item.sku,
              name: item.name,
              quantity: item.quantity,
              category: item.category,
              finalSale: item.final_sale,
            })),
          });
        }

        for (const t of pack.tickets) {
          const source = {
            customerId: t.customer_id,
            orderId: t.order_id,
            channel: t.channel,
            subject: t.subject,
            body: t.body,
            createdAt: new Date(t.created_at),
          };
          await tx.ticket.upsert({
            where: { ticketId: t.ticket_id },
            create: { ticketId: t.ticket_id, status: t.status, ...source },
            update: source,
          });
          const labels = {
            expectedCategory: t.expected_category,
            expectedPriority: t.expected_priority,
            expectedSentiment: t.expected_sentiment,
            expectedEscalation: t.expected_escalation,
            expectedActions: t.expected_actions,
          };
          await tx.ticketExpectedLabel.upsert({
            where: { ticketId: t.ticket_id },
            create: { ticketId: t.ticket_id, ...labels },
            update: labels,
          });
        }

        for (const tool of pack.tools) {
          const fields = {
            description: tool.description,
            riskLevel: tool.risk_level,
            requiresHumanApproval: tool.requires_human_approval,
            allowedCategories: tool.allowed_categories,
            requiredFields: tool.required_fields,
            maxAmountInr: tool.max_amount_inr ?? null,
          };
          await tx.toolCatalog.upsert({
            where: { toolName: tool.tool_name },
            create: { toolName: tool.tool_name, ...fields },
            update: fields,
          });
        }

        for (const e of pack.evalCases) {
          const fields = {
            ticketId: e.ticket_id,
            input: e.input,
            expected: e.expected as Prisma.InputJsonObject,
          };
          await tx.evalCase.upsert({
            where: { caseId: e.case_id },
            create: { caseId: e.case_id, ...fields },
            update: fields,
          });
        }
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }

  private seedKnowledgeBase(pack: SeedPack) {
    const documents = pack.knowledgeFiles.map((file) => {
      const docId = parseMarkdownMetadata(file.content).docId;
      if (!docId) throw new PackValidationError(`${file.sourcePath}: missing 'Doc ID:' line`);
      return { doc_id: docId, content: file.content, source_path: file.sourcePath };
    });
    return this.knowledge.ingestDocuments(documents);
  }

  private async seedDemoUsers(password: string): Promise<number> {
    for (const user of DEMO_USERS) {
      const existing = await this.db.user.findUnique({ where: { email: user.email } });
      if (!existing) {
        await this.db.user.create({
          data: { ...user, passwordHash: await hashPassword(password) },
        });
        continue;
      }
      const passwordMatches = await verifyPassword(password, existing.passwordHash);
      await this.db.user.update({
        where: { email: user.email },
        data: {
          name: user.name,
          role: user.role,
          isActive: true,
          ...(passwordMatches ? {} : { passwordHash: await hashPassword(password) }),
        },
      });
    }
    return DEMO_USERS.length;
  }
}
