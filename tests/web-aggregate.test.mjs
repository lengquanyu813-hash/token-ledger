import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterAndAggregate, formatTokens, formatCurrency } from '../web/src/utils/aggregate.ts';

const SAMPLE_SNAPSHOT = {
  schemaVersion: 1,
  generatedAt: '2026-12-18T08:00:00Z',
  timezone: 'Asia/Shanghai',
  summary: {
    totalTokens: 16000,
    inputTokens: 5000,
    cacheReadTokens: 8000,
    cacheWriteTokens: 1000,
    outputTokens: 2000,
    reasoningTokens: 300,
    estimatedCostUsd: 0.42,
    totalEvents: 4,
    activeDays: 2,
    firstDate: '2026-12-01',
    lastDate: '2026-12-18',
  },
  agents: [
    {
      id: 'codex',
      name: 'OpenAI Codex',
      category: 'local-agent',
      color: '#10B981',
      sources: ['local-log'],
      totalTokens: 10000,
      inputTokens: 3000,
      cacheReadTokens: 5500,
      cacheWriteTokens: 0,
      outputTokens: 1500,
      reasoningTokens: 300,
      estimatedCostUsd: 0.25,
      events: 2,
      firstDate: '2026-12-01',
      lastDate: '2026-12-18',
    },
    {
      id: '自研助手',
      name: '自研助手',
      category: 'api-agent',
      color: '#3B82F6',
      sources: ['api-proxy'],
      totalTokens: 6000,
      inputTokens: 2000,
      cacheReadTokens: 2500,
      cacheWriteTokens: 1000,
      outputTokens: 500,
      reasoningTokens: 0,
      estimatedCostUsd: 0.17,
      events: 2,
      firstDate: '2026-12-18',
      lastDate: '2026-12-18',
    },
  ],
  models: [],
  daily: [],
  dailyByAgentModel: [
    {
      date: '2026-12-01',
      agent: 'codex',
      model: 'gpt-5-codex',
      provider: 'openai',
      total: 4000,
      input: 1000,
      cacheRead: 2500,
      cacheWrite: 0,
      output: 500,
      reasoning: 100,
      costUsd: 0.1,
      events: 1,
    },
    {
      date: '2026-12-18',
      agent: 'codex',
      model: 'gpt-5-codex',
      provider: 'openai',
      total: 6000,
      input: 2000,
      cacheRead: 3000,
      cacheWrite: 0,
      output: 1000,
      reasoning: 200,
      costUsd: 0.15,
      events: 1,
    },
    {
      date: '2026-12-18',
      agent: '自研助手',
      model: 'custom-unpriced',
      provider: 'deepseek',
      total: 6000,
      input: 2000,
      cacheRead: 2500,
      cacheWrite: 1000,
      output: 500,
      reasoning: 0,
      costUsd: null,
      events: 2,
    },
  ],
};

describe('Web dashboard client-side aggregation & formatting', () => {
  it('cross-filters by range, agent, and model and groups by day/month accurately', () => {
    const res7d = filterAndAggregate(SAMPLE_SNAPSHOT, {
      range: '7d',
      agent: 'all',
      model: 'all',
      granularity: 'day',
    });
    assert.equal(res7d.summary.totalTokens, 12000);
    assert.equal(res7d.agents.length, 2);
    assert.equal(res7d.series.length, 1);

    const resAgent = filterAndAggregate(SAMPLE_SNAPSHOT, {
      range: 'all',
      agent: 'codex',
      model: 'all',
      granularity: 'day',
    });
    assert.equal(resAgent.summary.totalTokens, 10000);
    assert.equal(resAgent.summary.latestDayTokens, 6000);
    assert.equal(resAgent.summary.dailyAvgTokens, 5000);
    assert.equal(resAgent.agents.length, 1);
    assert.equal(resAgent.series.length, 2);
    assert.equal(resAgent.series[0].cumulative, 4000);
    assert.equal(resAgent.series[1].cumulative, 10000);
    assert.equal(formatCurrency(10, 'USD'), '$10.00');
    assert.equal(formatCurrency(10, 'CNY', 7.2), '¥72.00');
    assert.equal(formatCurrency(null, 'CNY'), '—');

    const resModel = filterAndAggregate(SAMPLE_SNAPSHOT, {
      range: 'all',
      agent: 'all',
      model: 'custom-unpriced',
      granularity: 'day',
    });
    assert.equal(resModel.summary.totalTokens, 6000);
    assert.equal(resModel.summary.estimatedCostUsd, null);
    assert.equal(resModel.agents[0].id, '自研助手');
    assert.equal(resModel.agents[0].estimatedCostUsd, null);
    assert.equal(resModel.models[0].estimatedCostUsd, null);
    assert.equal(resModel.summary.unpricedTokens, 6000);
    assert.equal(resModel.summary.unpricedEvents, 2);

    // Timezone & "today" detection: when nowDate is 2026-12-19 in Asia/Shanghai, lastDate 2026-12-18 is NOT today
    const resOtherDay = filterAndAggregate(
      SAMPLE_SNAPSHOT,
      { range: 'all', agent: 'all', model: 'all', granularity: 'day' },
      new Date('2026-12-19T04:00:00Z') // 12:00 Asia/Shanghai on Dec 19
    );
    assert.equal(resOtherDay.summary.isLatestDayToday, false);
    assert.equal(resOtherDay.summary.todayTokens, 0);
    assert.equal(resOtherDay.summary.latestDayDate, '2026-12-18');
    assert.equal(resOtherDay.summary.latestDayTokens, 12000);
    assert.equal(resOtherDay.summary.unpricedTokens, 6000);

    // UTC boundary check: 2026-12-17T17:00:00Z is already 2026-12-18 01:00 in Asia/Shanghai
    const resSameDayBoundary = filterAndAggregate(
      SAMPLE_SNAPSHOT,
      { range: 'all', agent: 'all', model: 'all', granularity: 'day' },
      new Date('2026-12-17T17:00:00Z')
    );
    assert.equal(resSameDayBoundary.summary.isLatestDayToday, true);
    assert.equal(resSameDayBoundary.summary.todayTokens, 12000);
  });

  it('handles empty snapshot cleanly without NaN or runtime errors', () => {
    const empty = {
      schemaVersion: 1,
      generatedAt: '2026-12-18T00:00:00Z',
      timezone: 'Asia/Shanghai',
      summary: {
        totalTokens: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        estimatedCostUsd: 0,
        totalEvents: 0,
        activeDays: 0,
        firstDate: null,
        lastDate: null,
      },
      agents: [],
      models: [],
      daily: [],
      dailyByAgentModel: [],
    };
    const res = filterAndAggregate(empty, {
      range: 'all',
      agent: 'all',
      model: 'all',
      granularity: 'day',
    });
    assert.equal(res.summary.totalTokens, 0);
    assert.equal(res.summary.cacheHitRate, 0);
    assert.equal(Number.isNaN(res.summary.cacheHitRate), false);
    assert.equal(res.agents.length, 0);
    assert.equal(res.series.length, 0);
  });

  it('formats token counts using Chinese units without Latin K/M/B abbreviations', () => {
    assert.equal(formatTokens(0), '0');
    assert.equal(formatTokens(950), '950');
    assert.equal(formatTokens(9999), '9,999');
    assert.equal(formatTokens(12400), '1.24 万');
    assert.equal(formatTokens(3450000), '345 万');
    assert.equal(formatTokens(67003338), '6700.3 万');
    assert.equal(formatTokens(2686080889), '26.86 亿');
    assert.equal(formatTokens(1250000000000), '1.25 万亿');
    for (const sample of [0, 950, 12400, 3450000, 2686080889, 1250000000000]) {
      assert.equal(/[KMBT]/i.test(formatTokens(sample)), false);
    }
  });
});
