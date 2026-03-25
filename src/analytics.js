/**
 * Call Analytics Module
 *
 * Queries PostgreSQL for call statistics and generates reports.
 * Can be used by the /vps skill, Grafana, or scheduled agents.
 *
 * @fileoverview Call analytics and reporting
 */

import { getRecentCalls, getCallStats } from './db.js';

/**
 * Generate a formatted analytics report
 * @param {number} days - Number of days to analyze
 * @returns {string} Formatted report text
 */
export async function generateReport(days = 30) {
  const stats = await getCallStats(days);
  const recent = await getRecentCalls(10);

  const passRate = stats.total > 0
    ? ((stats.passed / stats.total) * 100).toFixed(1)
    : '0';

  const avgDuration = stats.avg_duration
    ? `${Math.round(stats.avg_duration)}s`
    : 'N/A';

  const lines = [
    `Call Analytics (last ${days} days)`,
    `━━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    `Total calls: ${stats.total || 0}`,
    `Pass rate: ${passRate}% (${stats.passed || 0}/${stats.total || 0})`,
    `Avg duration: ${avgDuration}`,
    `Unique leads: ${stats.unique_leads || 0}`,
    '',
    'Recent calls:',
  ];

  for (const call of recent) {
    const name = call.name || 'Unknown';
    const intent = call.intent || '?';
    const status = call.pass ? '✓' : '✗';
    lines.push(`  ${status} ${name} — ${intent}`);
  }

  return lines.join('\n');
}

/**
 * Get stats as JSON (for Grafana or API)
 */
export async function getAnalyticsJson(days = 30) {
  const stats = await getCallStats(days);
  const recent = await getRecentCalls(5);
  return {
    period_days: days,
    ...stats,
    pass_rate: stats.total > 0 ? (stats.passed / stats.total * 100).toFixed(1) : 0,
    recent_calls: recent,
  };
}
