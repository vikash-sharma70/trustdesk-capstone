/** React Query keys in one place so mutations invalidate the right caches. */
export const keys = {
  tickets: ['tickets'] as const,
  ticket: (id: string) => ['ticket', id] as const,
  draft: (id: string) => ['draft', id] as const,
  runs: (ticketId: string) => ['runs', ticketId] as const,
  run: (id: string) => ['run', id] as const,
  actions: (filter: Record<string, string | undefined>) => ['actions', filter] as const,
  allActions: ['actions'] as const,
  tools: ['tools'] as const,
  evalRuns: ['eval-runs'] as const,
  evalRun: (id: string) => ['eval-run', id] as const,
  evalCases: ['eval-cases'] as const,
  runFeedback: (runId: string) => ['run-feedback', runId] as const,
  feedbackSummary: ['feedback-summary'] as const,
};
