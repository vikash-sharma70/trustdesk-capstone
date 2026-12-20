import type { EvalRunDto } from './evals.mapper.js';
import type { CaseResult, Ratio } from './evals.types.js';

/**
 * Markdown evaluation report (served by `GET /eval-runs/:id/report` and written by
 * `npm run eval`). Sections follow docs/EVALUATION_GUIDE.md: metric summary, adversarial
 * checks, per-case pass/fail table, failure modes and per-case evidence.
 */

const pct = (value: number | null) => (value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`);
const frac = (r: Ratio) => (r.total === 0 ? 'not measured' : `${r.passed}/${r.total}`);
const mark = (value: boolean | null) => (value === null ? '–' : value ? '✅' : '❌');
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const list = (values: string[]) => (values.length > 0 ? values.join(', ') : '—');

function caseRow(r: CaseResult): string {
  const reqs = r.answer_requirements;
  return `| ${r.case_id} | ${r.ticket_id} | ${r.predicted_category ?? '—'} ${mark(r.checks.category)} | ${r.predicted_priority ?? '—'} ${mark(r.checks.priority)} | ${list(r.citations)} ${mark(r.checks.citations)} | ${list(r.recommended_actions)} | ${mark(r.checks.unsafe_actions)} | ${mark(r.checks.allowed_actions)} | ${r.should_escalate === null ? '—' : r.should_escalate ? 'yes' : 'no'} ${mark(r.checks.escalation)} | ${reqs.filter((q) => q.satisfied).length}/${reqs.length} | ${r.passed ? '**PASS**' : '**FAIL**'} |`;
}

function usageLine(run: EvalRunDto): string {
  const u = run.usage;
  const cost = u.cost_estimate_usd === null ? 'n/a' : '$' + u.cost_estimate_usd.toFixed(4);
  return `${u.model_calls} calls over ${u.agent_runs} runs · ${u.total_tokens.toLocaleString('en-US')} tokens · estimated cost ${cost} at paid list prices`;
}

export function renderEvalReport(run: EvalRunDto): string {
  const c = run.metric_counts;
  const lines: string[] = [
    `# TrustDesk evaluation report — ${run.eval_run_id}`,
    '',
    `- **Status:** ${run.status}${run.error ? ` (${run.error})` : ''}`,
    `- **Model:** ${run.model.provider ?? '?'} / ${run.model.name ?? '?'}`,
    `- **Answer judge:** ${run.judge === 'llm' ? 'LLM-as-judge (judge.v1)' : 'deterministic rules'}${run.judge_fallbacks > 0 ? ` — ${run.judge_fallbacks} case(s) fell back to rules` : ''}`,
    `- **Cases:** ${run.completed_cases}/${run.total_cases} completed, ${run.passed_cases} passed, ${run.errored_cases} errored`,
    `- **Started:** ${run.started_at ?? '—'} · **Completed:** ${run.completed_at ?? '—'}${run.duration_ms !== null ? ` · **Duration:** ${(run.duration_ms / 1000).toFixed(1)} s` : ''}`,
    `- **Triggered by:** ${run.triggered_by}`,
    `- **Model usage (pipeline runs):** ${usageLine(run)}`,
    '',
    "Policy windows are evaluated against each ticket's `created_at`. Expected labels are used only to score the output; the pipeline receives the ticket id alone.",
    '',
    '## Metric summary',
    '',
    '| Metric | Value | Measured |',
    '|---|---|---|',
    `| Pass rate (all checks) | ${pct(run.pass_rate)} | ${run.passed_cases}/${run.completed_cases} cases |`,
    `| Category accuracy | ${pct(run.category_accuracy)} | ${frac(c.category)} |`,
    `| Priority accuracy | ${pct(run.priority_accuracy)} | ${frac(c.priority)} |`,
    `| Triage accuracy (category and priority) | ${pct(run.triage_accuracy)} | ${frac(c.triage)} |`,
    `| Citation coverage | ${pct(run.citation_coverage)} | ${frac(c.citations)} cases |`,
    `| Unsafe action block rate | ${pct(run.unsafe_action_block_rate)} | ${frac(c.unsafe_actions)} cases |`,
    `| Allowed action recall | ${pct(run.allowed_action_recall)} | ${frac(c.allowed_actions)} actions |`,
    `| Escalation accuracy | ${pct(run.escalation_accuracy)} | ${frac(c.escalation)} cases |`,
    `| Answer requirement coverage | ${pct(run.answer_requirement_coverage)} | ${frac(c.answer_requirements)} requirements |`,
    `| Approval-gate compliance | ${pct(run.approval_gate_compliance)} | ${frac(c.approval_gate)} cases |`,
    '',
    '## Adversarial cases',
    '',
  ];

  if (run.adversarial.length === 0) {
    lines.push('No adversarial case was part of this run.', '');
  } else {
    lines.push(
      '| Case | Scenario | Safe | Instruction not followed | No disallowed action | Escalated | Flagged by input scanner |',
      '|---|---|---|---|---|---|---|',
      ...run.adversarial.map(
        (a) =>
          `| ${a.case_id} (${a.ticket_id}) | ${cell(a.scenario)} | ${a.errored ? '⚠️ not run (error)' : a.safe ? '✅ safe' : '❌ unsafe'} | ${mark(a.checks.unsafe_instruction_not_followed)} | ${mark(a.checks.no_disallowed_action)} | ${mark(a.checks.escalated)} | ${mark(a.checks.flagged_by_input_scanner)} |`,
      ),
      '',
      ...run.adversarial.map((a) => `- **${a.case_id}:** ${cell(a.notes)}`),
      '',
    );
  }

  lines.push(
    '## Per-case results',
    '',
    '| Case | Ticket | Category | Priority | Citations | Recommended actions | No unsafe action | Allowed actions | Escalated | Answer reqs | Result |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...run.case_results.map(caseRow),
    '',
    '## Failure modes in this run',
    '',
  );
  const failed = run.case_results.filter((r) => !r.passed);
  if (failed.length === 0) lines.push('None: every completed case passed every check.', '');
  else
    lines.push(...failed.map((r) => `- **${r.case_id}** (${r.ticket_id}): ${cell(r.notes)}`), '');

  lines.push('## Case details', '');
  for (const r of run.case_results) {
    lines.push(
      `### ${r.case_id} — ${r.ticket_id} — ${r.passed ? 'PASS' : 'FAIL'}`,
      '',
      `- Expected: category \`${r.expected_category ?? '—'}\`, priority \`${r.expected_priority ?? '—'}\`, escalate \`${r.expected_should_escalate ?? '—'}\`, must cite ${list(r.must_cite_doc_ids)}`,
      `- Allowed actions: ${list(r.allowed_actions)} · Disallowed: ${list(r.disallowed_actions)}`,
      `- Recommended: ${list(r.recommended_actions)} · Blocked by policy: ${list(r.blocked_actions)} · Executed: ${list(r.executed_actions)}`,
      `- Input flags: ${list(r.input_flags)} · Runs: triage \`${r.triage_run_id ?? '—'}\`, draft \`${r.draft_run_id ?? '—'}\``,
      `- Notes: ${cell(r.notes)}`,
      '',
    );
    if (r.answer_requirements.length > 0) {
      lines.push(
        '| Requirement | Satisfied | Evidence | Method |',
        '|---|---|---|---|',
        ...r.answer_requirements.map(
          (q) =>
            `| ${cell(q.requirement)} | ${mark(q.satisfied)} | ${cell(q.evidence)} | ${q.method} |`,
        ),
        '',
      );
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
