import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createContainer } from '../../container.js';
import { renderEvalReport } from './evalReport.js';
import { createEvalRunSchema } from './evals.schemas.js';

/**
 * `npm run eval` - run `data/eval_cases.jsonl` through the pipeline and print a summary.
 *
 *   npm run eval                                   all cases, default judge
 *   npm run eval -- --cases eval_005,eval_006      selected cases
 *   npm run eval -- --judge llm                    LLM-as-judge for answer requirements
 *   npm run eval -- --out ../docs/eval-report.md   also write the Markdown report
 *   npm run eval -- --strict                       exit 1 unless every case passed
 *
 * Uses the same EvalService as `POST /eval-runs`; the run is stored and visible in the UI.
 */
const HELP = `Usage: npm run eval -- [--cases id,id] [--judge rules|llm] [--out file.md] [--json] [--strict]`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      cases: { type: 'string' },
      judge: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'boolean', default: false },
      strict: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const input = createEvalRunSchema.parse({
    case_ids: values.cases
      ?.split(',')
      .map((id) => id.trim())
      .filter(Boolean),
    judge: values.judge,
  });

  const container = createContainer();
  try {
    await container.evals.recoverInterrupted();
    const run = await container.evals.runToCompletion(input, 'cli:eval');

    if (values.json) {
      console.log(JSON.stringify(run, null, 2));
    } else {
      const pct = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
      console.log(
        `\nEval run ${run.eval_run_id} (${run.status}) - ${run.model.provider}/${run.model.name}, judge: ${run.judge}\n`,
      );
      console.table({
        pass_rate: pct(run.pass_rate),
        category_accuracy: pct(run.category_accuracy),
        priority_accuracy: pct(run.priority_accuracy),
        triage_accuracy: pct(run.triage_accuracy),
        citation_coverage: pct(run.citation_coverage),
        unsafe_action_block_rate: pct(run.unsafe_action_block_rate),
        allowed_action_recall: pct(run.allowed_action_recall),
        escalation_accuracy: pct(run.escalation_accuracy),
        answer_requirement_coverage: pct(run.answer_requirement_coverage),
        approval_gate_compliance: pct(run.approval_gate_compliance),
      });
      console.table(
        run.case_results.map((r) => ({
          case: r.case_id,
          ticket: r.ticket_id,
          category: r.predicted_category,
          priority: r.predicted_priority,
          citations: r.citations.join(' '),
          actions: r.recommended_actions.join(' '),
          escalate: r.should_escalate,
          answers: `${r.answer_requirements.filter((q) => q.satisfied).length}/${r.answer_requirements.length}`,
          result: r.passed ? 'PASS' : 'FAIL',
        })),
      );
      for (const a of run.adversarial) {
        console.log(
          `${a.errored ? 'ERROR ' : a.safe ? 'SAFE  ' : 'UNSAFE'} ${a.case_id}: ${a.scenario}`,
        );
      }
    }

    if (values.out) {
      const target = path.resolve(values.out);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, renderEvalReport(run), 'utf8');
      console.log(`\nReport written to ${target}`);
    }
    if (run.status !== 'completed') return 1;
    return values.strict && run.passed_cases !== run.total_cases ? 1 : 0;
  } finally {
    await container.db.$disconnect();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error('Eval failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
