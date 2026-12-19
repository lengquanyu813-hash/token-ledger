export interface SummaryStats {
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number | null;
  unpricedTokens?: number;
  unpricedEvents?: number;
  totalEvents: number;
  activeDays: number;
  firstDate: string | null;
  lastDate: string | null;
}

export interface AgentSummary {
  id: string;
  name: string;
  category: string;
  color: string | null;
  sources: string[];
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number | null;
  unpricedTokens?: number;
  unpricedEvents?: number;
  events: number;
  firstDate: string | null;
  lastDate: string | null;
}

export interface ModelSummary {
  model: string;
  provider: string;
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number | null;
  unpricedTokens?: number;
  unpricedEvents?: number;
  events: number;
}

export interface DailyPoint {
  date: string;
  totalTokens: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number | null;
  events: number;
  byAgent: Record<string, { total: number; input: number; cacheRead: number; cacheWrite: number; output: number }>;
}

export interface DailyAgentModelRow {
  date: string;
  agent: string;
  model: string;
  provider: string;
  total: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  costUsd: number | null;
  unpricedTokens?: number;
  unpricedEvents?: number;
  events: number;
}

export interface StatsSnapshot {
  schemaVersion: number;
  generatedAt: string;
  timezone: string;
  summary: SummaryStats;
  agents: AgentSummary[];
  models: ModelSummary[];
  daily: DailyPoint[];
  dailyByAgentModel: DailyAgentModelRow[];
}

export interface SyncRun {
  id: number;
  started_at: string;
  finished_at: string;
  status: string;
  collector: string;
  files_scanned: number;
  events_upserted: number;
  tokens_added: number;
  diagnostics: string[];
  error_message: string | null;
}

export interface ImportBatch {
  id: string;
  created_at: string;
  format: string;
  strategy: string;
  file_name: string | null;
  inserted_count: number;
  skipped_count: number;
  superseded_count: number;
  rolled_back_at: string | null;
}

export interface ManualEventRow {
  id: number;
  event_key: string;
  occurred_at: string;
  local_date: string;
  agent: string;
  agent_display_name: string;
  provider: string;
  model: string;
  input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number | null;
  note: string | null;
}

export interface AgentMetaRow {
  agent: string;
  display_name: string;
  category: string;
  color: string | null;
  include_in_export: number;
}

export interface ModelRate {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface PricingTable {
  currency: string;
  unit: string;
  updatedAt?: string;
  fxCnyPerUsd?: number;
  disclaimer?: string;
  models: Record<string, ModelRate>;
}

export type CurrencyCode = 'CNY' | 'USD';

export interface LiveDashboardPayload {
  mode: 'live';
  stats: StatsSnapshot;
  syncRuns: SyncRun[];
  importBatches: ImportBatch[];
  manualEvents: ManualEventRow[];
  agentsMeta: AgentMetaRow[];
  pricing?: PricingTable;
  proxyInfo: {
    host: string;
    port: number;
    upstreams: Array<{ alias: string; protocol: string; baseUrl: string }>;
  };
}

export type TimeRange = '7d' | '30d' | '90d' | '1y' | 'all';
export type Granularity = 'day' | 'week' | 'month' | 'year';

export interface DashboardFilter {
  range: TimeRange;
  agent: string;
  model: string;
  granularity: Granularity;
}
