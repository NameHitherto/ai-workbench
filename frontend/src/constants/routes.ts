export const ROUTES = {
  interview: '/interview',
  interviewCreate: (requestId: string) => `/interview/create/${requestId}`,
  interviewSession: (sessionId: string) => `/interview/session/${sessionId}`,
  resumeUpload: '/upload',
  resumeHistory: '/history',
  knowledgebaseUpload: '/knowledgebase/upload',
  benchmarkLogiqa2: '/benchmark/logiqa2',
  benchmarkRun: (runId: number | string) => `/benchmark/runs/${runId}`,
  benchmarkTrial: (trialId: number | string) => `/benchmark/trials/${trialId}`,
} as const;

export const ROUTE_PATTERNS = {
  interviewCreate: 'interview/create/:requestId',
  interviewSession: 'interview/session/:activeSessionId',
  benchmarkLogiqa2: 'benchmark/logiqa2',
  benchmarkRun: 'benchmark/runs/:runId',
  benchmarkTrial: 'benchmark/trials/:trialId',
} as const;
