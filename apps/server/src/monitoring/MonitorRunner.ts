import type { Database } from '../db/index.js';
import type { Monitor, Event } from '@scanwarp/core';
import { checkAllPages, type PageCheckResult } from './page-checker.js';
import type { AnomalyDetector } from './AnomalyDetector.js';

interface CheckResult {
  success: boolean;
  responseTime: number;
  statusCode?: number;
  error?: string;
  pageResults?: PageCheckResult[];
}

export class MonitorRunner {
  private db: Database;
  private intervalId?: NodeJS.Timeout;
  private isRunning = false;
  private anomalyDetector: AnomalyDetector | null = null;

  constructor(db: Database) {
    this.db = db;
  }

  /**
   * Set the anomaly detector so response times from every health check
   * feed into the sliding-window tracker for latency degradation detection.
   */
  setAnomalyDetector(detector: AnomalyDetector): void {
    this.anomalyDetector = detector;
  }

  async start() {
    if (this.isRunning) {
      console.log('MonitorRunner already running');
      return;
    }

    this.isRunning = true;
    console.log('Starting MonitorRunner...');

    // Run checks immediately on start
    await this.runChecks();

    // Then run every 60 seconds
    this.intervalId = setInterval(() => {
      this.runChecks().catch((err) => {
        console.error('Error in monitor checks:', err);
      });
    }, 60_000);
  }

  async stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }
    this.isRunning = false;
    console.log('MonitorRunner stopped');
  }

  private async runChecks() {
    const monitors = await this.loadMonitors();

    if (monitors.length === 0) {
      console.log('No monitors configured');
      return;
    }

    console.log(`Checking ${monitors.length} monitor(s)...`);

    for (const monitor of monitors) {
      await this.checkMonitor(monitor);
    }
  }

  private async loadMonitors(): Promise<Monitor[]> {
    const rows = await this.db.getMonitors();

    return rows.map((row) => ({
      ...row,
      pages: row.pages ? JSON.parse(row.pages) : [],
      status: row.status as Monitor['status'],
      last_checked_at: row.last_checked_at ? new Date(row.last_checked_at) : undefined,
      created_at: new Date(row.created_at),
    }));
  }

  private async checkMonitor(monitor: Monitor) {
    const result = await this.performCheck(monitor);

    // Update monitor status and last_checked_at
    const newStatus = result.success ? 'up' : 'down';
    await this.db.updateMonitorStatus(monitor.id, newStatus);

    // Store individual check result for uptime history
    await this.db.insertMonitorCheck({
      monitor_id: monitor.id,
      status: newStatus,
      response_time_ms: result.responseTime,
      status_code: result.statusCode ?? null,
      error: result.error ?? null,
    });

    // Feed response time into anomaly detector's sliding window
    if (this.anomalyDetector) {
      this.anomalyDetector.recordResponseTime(monitor.id, result.responseTime);
    }

    // Update statistics
    await this.updateStats(monitor.id, result);

    // Detect anomalies and create events
    await this.detectAndCreateEvents(monitor, result, newStatus);
  }

  private async performCheck(monitor: Monitor): Promise<CheckResult> {
    const startTime = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      // Check main URL
      const response = await fetch(monitor.url, {
        signal: controller.signal,
        method: 'GET',
      });

      clearTimeout(timeout);
      const responseTime = Date.now() - startTime;

      const mainCheck: CheckResult = {
        success: response.status >= 200 && response.status < 300,
        responseTime,
        statusCode: response.status,
      };

      // If monitor has pages configured, check them all
      if (monitor.pages && monitor.pages.length > 0) {
        try {
          const pageResults = await checkAllPages(monitor.pages, monitor.url);
          mainCheck.pageResults = pageResults;

          // If any page has errors or blank screens, mark main check as degraded
          const hasIssues = pageResults.some(p => p.status === 'error' || p.status === 'blank');
          if (hasIssues) {
            mainCheck.success = false;
          }
        } catch (error) {
          console.error('Error checking pages:', error);
          // Don't fail the whole check if page checking fails
        }
      }

      return mainCheck;
    } catch (error) {
      clearTimeout(timeout);
      const responseTime = Date.now() - startTime;

      return {
        success: false,
        responseTime,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  private async updateStats(monitorId: string, result: CheckResult) {
    const stats = await this.db.getEventStats(monitorId);

    if (!stats) {
      // Create new stats
      await this.db.createEventStats(monitorId, result.responseTime, !result.success);
    } else {
      // Update existing stats with rolling average
      const totalChecks = stats.total_checks + 1;
      const currentAvg = stats.avg_response_time || 0;
      const newAvg = (currentAvg * stats.total_checks + result.responseTime) / totalChecks;

      await this.db.updateEventStats(
        monitorId,
        newAvg,
        totalChecks,
        stats.error_count + (result.success ? 0 : 1),
        !result.success
      );
    }
  }

  private async detectAndCreateEvents(
    monitor: Monitor,
    result: CheckResult,
    newStatus: 'up' | 'down'
  ) {
    const events: Array<{ type: Event['type']; message: string; severity: Event['severity'] }> = [];

    // Check for down -> up transition
    if (monitor.status === 'down' && newStatus === 'up') {
      events.push({
        type: 'up',
        message: `Monitor ${monitor.url} is back up`,
        severity: 'low',
      });
    }

    // Check for down status
    if (!result.success) {
      events.push({
        type: 'down',
        message: `Monitor ${monitor.url} is down: ${result.error || `HTTP ${result.statusCode}`}`,
        severity: 'critical',
      });
    }

    // Check for slow response (3x higher than average)
    if (result.success) {
      const avgTime = await this.db.getAvgResponseTime(monitor.id);

      if (avgTime) {
        if (result.responseTime > avgTime * 3) {
          events.push({
            type: 'slow',
            message: `Monitor ${monitor.url} is slow: ${result.responseTime}ms (avg: ${Math.round(avgTime)}ms)`,
            severity: 'medium',
          });
        }
      }
    }

    // Check page-specific issues
    if (result.pageResults && result.pageResults.length > 0) {
      for (const pageResult of result.pageResults) {
        if (pageResult.status === 'blank') {
          events.push({
            type: 'down',
            message: `Blank screen detected on ${pageResult.url}`,
            severity: 'critical',
          });
        } else if (pageResult.status === 'error') {
          const issue = pageResult.issues[0] || 'Unknown error';
          events.push({
            type: 'down',
            message: `Page error on ${pageResult.url}: ${issue}`,
            severity: 'high',
          });
        } else if (pageResult.status === 'slow') {
          events.push({
            type: 'slow',
            message: `Slow page load on ${pageResult.url}: ${pageResult.responseTime}ms`,
            severity: 'medium',
          });
        }
      }
    }

    // Create events in database
    for (const event of events) {
      await this.db.createEvent({
        project_id: monitor.project_id,
        monitor_id: monitor.id,
        type: event.type,
        source: 'monitor',
        message: event.message,
        raw_data: {
          url: monitor.url,
          responseTime: result.responseTime,
          statusCode: result.statusCode,
          error: result.error,
        },
        severity: event.severity,
      });

      console.log(`Event created: ${event.type} - ${event.message}`);
    }
  }
}
