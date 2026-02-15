/**
 * Uptime report / SLA statistics.
 *
 * Calculates uptime percentages, MTTR, and incident statistics
 * across all monitors for the last 30 days.
 *
 * Endpoint:
 *   GET /api/uptime-report  ?project_id=&days=30
 */

import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/index.js';

interface MonitorSLA {
  monitor_id: string;
  url: string;
  status: string;
  uptime_pct: string;
  total_checks: number;
  up_checks: number;
  down_checks: number;
  avg_response_time_ms: number;
}

interface UptimeReport {
  overall_uptime_pct: string;
  total_monitors: number;
  monitors_up: number;
  monitors_down: number;
  total_incidents: number;
  open_incidents: number;
  resolved_incidents: number;
  mean_time_to_resolve_min: number | null;
  period_days: number;
  generated_at: string;
  monitors: MonitorSLA[];
}

export function registerUptimeRoutes(fastify: FastifyInstance, db: Database): void {

  fastify.get('/api/uptime-report', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const days = Math.min(parseInt(query.days || '30', 10), 365);
    const projectId = query.project_id;

    // Get all monitors
    const allMonitors = await db.getMonitors();
    const monitors = projectId
      ? allMonitors.filter((m) => m.project_id === projectId)
      : allMonitors;

    // Calculate per-monitor SLA from uptime history
    const monitorSLAs: MonitorSLA[] = [];
    let totalChecksAll = 0;
    let totalUpAll = 0;
    let totalResponseTimeWeighted = 0;

    for (const monitor of monitors) {
      const history = await db.getMonitorUptimeHistory(monitor.id, days);

      const totalChecks = history.reduce((sum, h) => sum + h.total_checks, 0);
      const upChecks = history.reduce((sum, h) => sum + h.up_checks, 0);
      const downChecks = history.reduce((sum, h) => sum + h.down_checks, 0);
      const avgResponseTime = totalChecks > 0
        ? Math.round(history.reduce((sum, h) => sum + h.avg_response_time_ms * h.total_checks, 0) / totalChecks)
        : 0;

      const uptimePct = totalChecks > 0
        ? ((upChecks / totalChecks) * 100).toFixed(2)
        : '100.00';

      totalChecksAll += totalChecks;
      totalUpAll += upChecks;
      totalResponseTimeWeighted += avgResponseTime * totalChecks;

      monitorSLAs.push({
        monitor_id: monitor.id,
        url: monitor.url,
        status: monitor.status,
        uptime_pct: uptimePct,
        total_checks: totalChecks,
        up_checks: upChecks,
        down_checks: downChecks,
        avg_response_time_ms: avgResponseTime,
      });
    }

    // Overall uptime across all monitors
    const overallUptime = totalChecksAll > 0
      ? ((totalUpAll / totalChecksAll) * 100).toFixed(2)
      : '100.00';

    // Get incidents for MTTR calculation
    const allIncidents = await db.getIncidents({
      project_id: projectId,
      limit: 1000,
    });

    // Filter to incidents within the report period
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    const periodIncidents = allIncidents.filter(
      (inc) => new Date(inc.created_at) >= cutoff
    );

    const resolvedIncidents = periodIncidents.filter(
      (inc) => inc.status === 'resolved' && inc.resolved_at
    );
    const openIncidents = periodIncidents.filter(
      (inc) => inc.status === 'open'
    );

    // Mean Time to Resolve (in minutes)
    let mttr: number | null = null;
    if (resolvedIncidents.length > 0) {
      const totalResolveTime = resolvedIncidents.reduce((sum, inc) => {
        const created = new Date(inc.created_at).getTime();
        const resolved = new Date(inc.resolved_at!).getTime();
        return sum + (resolved - created);
      }, 0);
      mttr = Math.round(totalResolveTime / resolvedIncidents.length / 60000);
    }

    const report: UptimeReport = {
      overall_uptime_pct: overallUptime,
      total_monitors: monitors.length,
      monitors_up: monitors.filter((m) => m.status === 'up').length,
      monitors_down: monitors.filter((m) => m.status === 'down').length,
      total_incidents: periodIncidents.length,
      open_incidents: openIncidents.length,
      resolved_incidents: resolvedIncidents.length,
      mean_time_to_resolve_min: mttr,
      period_days: days,
      generated_at: new Date().toISOString(),
      monitors: monitorSLAs,
    };

    return report;
  });
}
