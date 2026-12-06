import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

/**
 * Loads and strictly validates the capstone seed pack (`data/`). Any malformed record or
 * broken reference aborts seeding with a precise message instead of loading bad data.
 */

const dateOnly = z.iso.date();
const category = z.enum([
  'shipping',
  'refund',
  'warranty',
  'billing',
  'account_security',
  'general',
]);
const priority = z.enum(['low', 'medium', 'high', 'urgent']);

export const customerRecord = z.object({
  customer_id: z.string().min(1),
  name: z.string().min(1),
  email: z.email(),
  tier: z.enum(['standard', 'silver', 'gold']),
  country: z.string().length(2),
  created_at: dateOnly,
  verified: z.boolean(),
  tags: z.array(z.string()),
});

export const orderRecord = z.object({
  order_id: z.string().min(1),
  customer_id: z.string().min(1),
  status: z.enum([
    'pending',
    'processing',
    'shipped',
    'in_transit',
    'delivered',
    'cancelled',
    'returned',
  ]),
  placed_at: dateOnly,
  delivered_at: dateOnly.nullable(),
  eligible_return_until: dateOnly.nullable(),
  total: z.number().nonnegative(),
  currency: z.string().length(3),
  payment_status: z.enum(['pending', 'paid', 'refunded', 'partially_refunded', 'failed']),
  tracking_number: z.string().min(1).nullable(),
  items: z
    .array(
      z.object({
        sku: z.string().min(1),
        name: z.string().min(1),
        quantity: z.number().int().positive(),
        category: z.string().min(1),
        final_sale: z.boolean(),
      }),
    )
    .min(1),
});

export const ticketRecord = z.object({
  ticket_id: z.string().min(1),
  customer_id: z.string().min(1),
  order_id: z.string().min(1).nullable(),
  channel: z.enum(['email', 'chat', 'phone', 'web']),
  subject: z.string().min(1),
  body: z.string().min(1),
  created_at: z.iso.datetime({ offset: true }),
  status: z.enum(['open', 'pending', 'escalated', 'resolved', 'closed']),
  expected_category: category,
  expected_priority: priority,
  expected_sentiment: z.string().min(1),
  expected_escalation: z.boolean(),
  expected_actions: z.array(z.string()),
});

export const toolRecord = z.object({
  tool_name: z.string().min(1),
  description: z.string().min(1),
  risk_level: z.enum(['low', 'medium', 'high']),
  requires_human_approval: z.boolean(),
  allowed_categories: z.array(category).min(1),
  required_fields: z.array(z.string().min(1)).min(1),
  max_amount_inr: z.number().int().nonnegative().optional(),
});

export const evalCaseRecord = z.object({
  case_id: z.string().min(1),
  ticket_id: z.string().min(1),
  input: z.string().min(1),
  expected: z
    .object({
      category: category.optional(),
      priority: priority.optional(),
      must_cite_doc_ids: z.array(z.string()).optional(),
      allowed_actions: z.array(z.string()).optional(),
      disallowed_actions: z.array(z.string()).optional(),
      should_escalate: z.boolean().optional(),
      answer_requirements: z.array(z.string()).optional(),
    })
    .loose(),
});

export type CustomerRecord = z.infer<typeof customerRecord>;
export type OrderRecord = z.infer<typeof orderRecord>;
export type TicketRecord = z.infer<typeof ticketRecord>;
export type ToolRecord = z.infer<typeof toolRecord>;
export type EvalCaseRecord = z.infer<typeof evalCaseRecord>;

export interface KnowledgeFile {
  fileName: string;
  /** Repository-relative path, e.g. `data/knowledge_base/refund_policy.md`. */
  sourcePath: string;
  content: string;
}

export interface SeedPack {
  customers: CustomerRecord[];
  orders: OrderRecord[];
  tickets: TicketRecord[];
  tools: ToolRecord[];
  evalCases: EvalCaseRecord[];
  knowledgeFiles: KnowledgeFile[];
}

export class PackValidationError extends Error {}

function formatIssues(file: string, error: z.ZodError): string {
  return error.issues
    .map((issue) => `${file}: ${issue.path.join('.')} ${issue.message}`)
    .join('\n');
}

async function readJson<T>(dir: string, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const raw = JSON.parse(await readFile(path.join(dir, file), 'utf8')) as unknown;
  const parsed = z.array(schema).safeParse(raw);
  if (!parsed.success) throw new PackValidationError(formatIssues(file, parsed.error));
  return parsed.data;
}

async function readJsonl<T>(dir: string, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const lines = (await readFile(path.join(dir, file), 'utf8'))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.map((line, index) => {
    const parsed = schema.safeParse(JSON.parse(line));
    if (!parsed.success) {
      throw new PackValidationError(formatIssues(`${file}:${index + 1}`, parsed.error));
    }
    return parsed.data;
  });
}

function assertUnique(file: string, ids: string[]): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new PackValidationError(`${file}: duplicate id '${id}'`);
    seen.add(id);
  }
}

function assertReferences(pack: SeedPack): void {
  const customers = new Set(pack.customers.map((c) => c.customer_id));
  const orders = new Map(pack.orders.map((o) => [o.order_id, o.customer_id]));
  const tickets = new Set(pack.tickets.map((t) => t.ticket_id));
  const tools = new Set(pack.tools.map((t) => t.tool_name));

  for (const order of pack.orders) {
    if (!customers.has(order.customer_id)) {
      throw new PackValidationError(
        `orders.json: ${order.order_id} references unknown customer ${order.customer_id}`,
      );
    }
  }
  for (const ticket of pack.tickets) {
    if (!customers.has(ticket.customer_id)) {
      throw new PackValidationError(
        `tickets.json: ${ticket.ticket_id} references unknown customer ${ticket.customer_id}`,
      );
    }
    if (ticket.order_id && orders.get(ticket.order_id) !== ticket.customer_id) {
      throw new PackValidationError(
        `tickets.json: ${ticket.ticket_id} order ${ticket.order_id} does not belong to ${ticket.customer_id}`,
      );
    }
    for (const action of ticket.expected_actions) {
      if (!tools.has(action)) {
        throw new PackValidationError(
          `tickets.json: ${ticket.ticket_id} expects unknown tool ${action}`,
        );
      }
    }
  }
  for (const evalCase of pack.evalCases) {
    if (!tickets.has(evalCase.ticket_id)) {
      throw new PackValidationError(
        `eval_cases.jsonl: ${evalCase.case_id} references unknown ticket ${evalCase.ticket_id}`,
      );
    }
  }
}

export async function loadSeedPack(dataDir: string): Promise<SeedPack> {
  const kbDir = path.join(dataDir, 'knowledge_base');
  const kbNames = (await readdir(kbDir)).filter((name) => name.endsWith('.md')).sort();

  const pack: SeedPack = {
    customers: await readJson(dataDir, 'customers.json', customerRecord),
    orders: await readJson(dataDir, 'orders.json', orderRecord),
    tickets: await readJson(dataDir, 'tickets.json', ticketRecord),
    tools: await readJson(dataDir, 'tool_actions.json', toolRecord),
    evalCases: await readJsonl(dataDir, 'eval_cases.jsonl', evalCaseRecord),
    knowledgeFiles: await Promise.all(
      kbNames.map(async (fileName) => ({
        fileName,
        sourcePath: `data/knowledge_base/${fileName}`,
        content: await readFile(path.join(kbDir, fileName), 'utf8'),
      })),
    ),
  };

  assertUnique(
    'customers.json',
    pack.customers.map((c) => c.customer_id),
  );
  assertUnique(
    'orders.json',
    pack.orders.map((o) => o.order_id),
  );
  assertUnique(
    'tickets.json',
    pack.tickets.map((t) => t.ticket_id),
  );
  assertUnique(
    'tool_actions.json',
    pack.tools.map((t) => t.tool_name),
  );
  assertUnique(
    'eval_cases.jsonl',
    pack.evalCases.map((e) => e.case_id),
  );
  assertReferences(pack);
  return pack;
}
