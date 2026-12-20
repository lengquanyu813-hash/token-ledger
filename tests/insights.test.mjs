import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const day = (date, totalTokens) => ({
  date, totalTokens,
  inputTokens: totalTokens * 0.5, cacheWriteTokens: 0, cacheReadTokens: totalTokens * 0.3,
  outputTokens: totalTokens * 0.2, byAgent: { codex: { total: totalTokens } },
});

test('账本趋势和年度报告', async t => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const { comparePeriods, summarizeYear, PublicInsights } = await vite.ssrLoadModule('/web/src/components/PublicInsights.tsx');

  await t.test('月末按共同天数对比，保留本月实际总量', () => {
    const rows = [day('2024-02-29', 2), day('2024-03-29', 4), day('2024-03-30', 8), day('2024-03-31', 16)];
    const [today, week, month] = comparePeriods(rows, '2024-03-31');
    assert.deepEqual([today.count, today.previous], [16, 8]);
    assert.deepEqual([week.count, week.previous], [28, 0]);
    assert.deepEqual([month.count, month.comparable, month.previous], [28, 4, 2]);
  });

  await t.test('跨年周始日对齐周一，以相同星期范围比较', () => {
    const rows = [day('2023-12-25', 10), day('2023-12-26', 3), day('2023-12-27', 30), day('2024-01-02', 5)];
    const [today, week, month] = comparePeriods(rows, '2024-01-02');
    assert.deepEqual([today.count, today.previous], [5, 0]);
    assert.deepEqual([week.count, week.previous], [5, 13]);
    assert.equal(month.previous, 0);
  });

  await t.test('连续日期、峰值、周分布与里程碑按选定年份计算', () => {
    const rows = [day('2024-12-30', 50), day('2024-12-29', 10000), day('2025-01-01', 90000), day('2024-12-27', 200)];
    const report = summarizeYear(rows, '2024');
    assert.equal(report.longest, 2);
    assert.equal(report.peak.date, '2024-12-29');
    assert.equal(report.active, 3);
    assert.equal(report.running, 10250);
    assert.equal(report.weekday[6], 10000);
    assert.deepEqual(report.top, ['codex', 10250]);
    assert.deepEqual(report.milestones, [{ date: '2024-12-29', amount: 10000 }]);
  });

  await t.test('空数据与零基期输出可读 HTML', () => {
    for (const daily of [[], [day('2024-01-01', 100)]]) {
      const html = renderToStaticMarkup(React.createElement(PublicInsights, {
        snapshot: { timezone: 'Asia/Shanghai', generatedAt: new Date().toISOString(), daily, agents: [] },
      }));
      assert.doesNotMatch(html, /NaN|Infinity/);
      assert.match(html, daily.length ? /单日峰值/ : /暂无活跃记录/);
    }
  });
});
