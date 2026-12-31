export const REPOSITORY = 'DenizOner/DogruAdres'
export const DEFAULT_BRANCH = 'main'
export const FRESHNESS_CONTEXT = 'PR Feedback Gate — Live Freshness'
export const FINAL_GATE_CONTEXT = 'PR Feedback Preflight — exact HEAD review, GAP & learning'
export const FINAL_GATE_APP_ID = 15368
export const GITHUB_ACTIONS_BOT_LOGIN = 'github-actions[bot]'
export const GITHUB_ACTIONS_BOT_ID = 41898282
export const QUALITY_STATUS_MARKER = '<!-- da-pr-quality-status:v1 -->'
export const QUALITY_REQUEST_MARKER = '<!-- da-pr-quality-request:v2 '
export const QUALITY_REQUEST_SCHEMA = 'DA-PR-QUALITY-REQUEST-v2'
export const PREFLIGHT_WORKFLOW_PATH = '.github/workflows/pr-feedback-preflight.yml'
export const MAX_WEBHOOK_BYTES = 1024 * 1024
export const MAX_DELIVERY_IDS = 20000
export const MAX_PR_FANOUT = 25
export const RELEVANT_EVENTS = new Set([
  'pull_request', 'issue_comment', 'pull_request_review', 'pull_request_review_comment',
  'pull_request_review_thread', 'check_run', 'check_suite', 'workflow_run', 'status'
])
export const SHA40 = /^[a-f0-9]{40}$/
