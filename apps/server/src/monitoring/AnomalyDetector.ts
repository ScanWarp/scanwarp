import type { Database } from '../db/index.js';
import type { Event } from '@scanwarp/core';

interface AnomalyResult {
  isAnomaly: boolean;
  reason?: string;
  shouldDiagnose: boolean;
}

/**
 * In-memory response time tracker for moving-average anomaly detection.
 * Keeps a sliding window of recent response times per monitor to detect
 * latency degradation without needing extra DB queries on every check.
 */
interface ResponseTimeWindow {
  /** Recent samples (newest first) */
  samples: number[];
  /** Long-term baseline average (updated periodically) */
  baselineAvg: number | null;
  /** Timestamp of last baseline recalculation */
  baselineUpdatedAt: number;
}

const RT_WINDOW_SIZE = 30; // Keep last 30 response times per monitor
const RT_DEGRADATION_FACTOR = 2.5; // Flag if avg is 2.5x the baseline
const BASELINE_REFRESH_MS = 10 * 60_000; // Refresh baseline every 10 minutes

/**
 * In-memory error rate tracker for trend detection.
 * Tracks error counts in 5-minute buckets to detect accelerating error rates.
 */
interface ErrorRateBucket {
  /** Bucket start timestamp (floored to 5-min boundary) */
  start: number;
  /** Error count in this bucket */
  count: number;
}

interface ErrorRateWindow {
  buckets: ErrorRateBucket[];
}

const ERROR_BUCKET_MS = 5 * 60_000; // 5-minute buckets
const ERROR_WINDOW_BUCKETS = 12; // Track last hour (12 x 5min)
const ERROR_ACCELERATION_THRESHOLD = 3; // Flag if latest bucket is 3x the avg of earlier buckets

export class AnomalyDetector {
  private db: Database;
  private responseWindows: Map<string, ResponseTimeWindow> = new Map();
  private errorWindows: Map<string, ErrorRateWindow> = new Map();

  constructor(db: Database) {
    this.db = db;
  }

  async analyzeEvent(event: Event): Promise<AnomalyResult> {
    // Track error rate trends for all events
    if (event.monitor_id && (event.type === 'error' || event.type === 'down')) {
      this.recordErrorTick(event.monitor_id);
    }

    // Check if this is a new type of error (never seen before for this monitor)
    if (event.type === 'error' || event.type === 'down') {
      const isNewError = await this.isNewErrorType(event);
      if (isNewError) {
        console.log(`New error type detected for monitor ${event.monitor_id}: ${event.message}`);
        return {
          isAnomaly: true,
          reason: 'New error type never seen before',
          shouldDiagnose: true,
        };
      }
    }

    // Check if error rate has spiked 3x above baseline
    if (event.monitor_id) {
      const hasErrorSpike = await this.hasErrorRateSpike(event.monitor_id);
      if (hasErrorSpike) {
        console.log(`Error rate spike detected for monitor ${event.monitor_id}`);
        return {
          isAnomaly: true,
          reason: 'Error rate is 3x above baseline',
          shouldDiagnose: true,
        };
      }
    }

    // Check for accelerating error rate (trend detection)
    if (event.monitor_id && (event.type === 'error' || event.type === 'down')) {
      const isAccelerating = this.isErrorRateAccelerating(event.monitor_id);
      if (isAccelerating) {
        console.log(`Accelerating error rate detected for monitor ${event.monitor_id}`);
        return {
          isAnomaly: true,
          reason: 'Error rate is accelerating — errors are arriving faster than the recent average',
          shouldDiagnose: true,
        };
      }
    }

    // Check for response time degradation (slow events carry response_time in raw_data)
    if (event.monitor_id && event.type === 'slow') {
      const responseTime = this.extractResponseTime(event);
      if (responseTime !== null) {
        const degradation = await this.checkResponseTimeDegradation(event.monitor_id, responseTime);
        if (degradation) {
          console.log(`Response time degradation detected for monitor ${event.monitor_id}: ${responseTime}ms (${degradation})`);
          return {
            isAnomaly: true,
            reason: degradation,
            shouldDiagnose: true,
          };
        }
      }
    }

    // Not an anomaly, store quietly
    return {
      isAnomaly: false,
      shouldDiagnose: false,
    };
  }

  /**
   * Record a response time sample for a monitor.
   * Called from MonitorRunner on every health check (not just anomalies).
   */
  recordResponseTime(monitorId: string, responseTimeMs: number): void {
    let window = this.responseWindows.get(monitorId);
    if (!window) {
      window = { samples: [], baselineAvg: null, baselineUpdatedAt: 0 };
      this.responseWindows.set(monitorId, window);
    }

    window.samples.unshift(responseTimeMs);
    if (window.samples.length > RT_WINDOW_SIZE) {
      window.samples.length = RT_WINDOW_SIZE;
    }
  }

  // ── Response time degradation ──

  private async checkResponseTimeDegradation(monitorId: string, currentResponseTime: number): Promise<string | null> {
    let window = this.responseWindows.get(monitorId);
    if (!window) {
      window = { samples: [], baselineAvg: null, baselineUpdatedAt: 0 };
      this.responseWindows.set(monitorId, window);
    }

    // Record this sample
    this.recordResponseTime(monitorId, currentResponseTime);

    // Refresh baseline from DB if stale or missing
    const now = Date.now();
    if (window.baselineAvg === null || now - window.baselineUpdatedAt > BASELINE_REFRESH_MS) {
      const dbAvg = await this.db.getAvgResponseTime(monitorId);
      if (dbAvg !== null && dbAvg > 0) {
        window.baselineAvg = dbAvg;
        window.baselineUpdatedAt = now;
      }
    }

    // Need at least a baseline to compare against
    if (window.baselineAvg === null || window.baselineAvg <= 0) {
      return null;
    }

    // Check if current response time is significantly above baseline
    if (currentResponseTime > window.baselineAvg * RT_DEGRADATION_FACTOR) {
      return `Response time ${currentResponseTime}ms is ${(currentResponseTime / window.baselineAvg).toFixed(1)}x the baseline average of ${Math.round(window.baselineAvg)}ms`;
    }

    // Check if the moving average of recent samples is degrading
    if (window.samples.length >= 5) {
      const recentAvg = window.samples.slice(0, 5).reduce((s, v) => s + v, 0) / 5;
      if (recentAvg > window.baselineAvg * RT_DEGRADATION_FACTOR) {
        return `Average response time over last 5 checks (${Math.round(recentAvg)}ms) is ${(recentAvg / window.baselineAvg).toFixed(1)}x the baseline of ${Math.round(window.baselineAvg)}ms`;
      }
    }

    return null;
  }

  // ── Error rate trend detection ──

  private recordErrorTick(monitorId: string): void {
    let window = this.errorWindows.get(monitorId);
    if (!window) {
      window = { buckets: [] };
      this.errorWindows.set(monitorId, window);
    }

    const now = Date.now();
    const bucketStart = Math.floor(now / ERROR_BUCKET_MS) * ERROR_BUCKET_MS;

    // Find or create the current bucket
    const currentBucket = window.buckets.find((b) => b.start === bucketStart);
    if (currentBucket) {
      currentBucket.count++;
    } else {
      window.buckets.push({ start: bucketStart, count: 1 });
    }

    // Prune old buckets
    const cutoff = now - ERROR_WINDOW_BUCKETS * ERROR_BUCKET_MS;
    window.buckets = window.buckets.filter((b) => b.start >= cutoff);
  }

  private isErrorRateAccelerating(monitorId: string): boolean {
    const window = this.errorWindows.get(monitorId);
    if (!window || window.buckets.length < 3) {
      return false; // Need at least 3 buckets to detect a trend
    }

    // Sort buckets by time
    const sorted = [...window.buckets].sort((a, b) => a.start - b.start);

    // Latest bucket
    const latest = sorted[sorted.length - 1];

    // Average of all earlier buckets
    const earlier = sorted.slice(0, -1);
    const earlierAvg = earlier.reduce((s, b) => s + b.count, 0) / earlier.length;

    // If earlier average is too low, don't flag (avoids false positives on first errors)
    if (earlierAvg < 1) {
      return false;
    }

    // Check if latest bucket is significantly higher than the trend
    return latest.count >= earlierAvg * ERROR_ACCELERATION_THRESHOLD;
  }

  // ── Existing methods ──

  private async isNewErrorType(event: Event): Promise<boolean> {
    if (!event.monitor_id) {
      return false;
    }

    // Look for similar error messages in the past
    const count = await this.db.getSimilarErrorCount(event.monitor_id, event.id, this.extractErrorPattern(event.message));

    return count === 0;
  }

  private async hasErrorRateSpike(monitorId: string): Promise<boolean> {
    // Get error count in the last hour
    const recentErrorCount = await this.db.getRecentErrorCount(monitorId);

    // Get baseline error count (average per hour over last 7 days, excluding last hour)
    const baselineErrorRate = await this.db.getBaselineErrorRate(monitorId);

    // If we have fewer than 3 baseline errors, don't flag as spike
    if (baselineErrorRate < 1) {
      return false;
    }

    // Check if recent error count is 3x higher than baseline
    return recentErrorCount > baselineErrorRate * 3;
  }

  private extractErrorPattern(message: string): string {
    // Extract the core error pattern, removing specific IDs, timestamps, etc.
    return message
      .replace(/\d+/g, '') // Remove numbers
      .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, '') // Remove UUIDs
      .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '') // Remove dates
      .substring(0, 50); // Take first 50 chars as pattern
  }

  private extractResponseTime(event: Event): number | null {
    if (!event.raw_data) return null;

    const data = event.raw_data as Record<string, unknown>;
    const rt = data.response_time_ms ?? data.responseTime ?? data.duration_ms ?? data.duration;

    if (typeof rt === 'number' && rt > 0) return rt;
    if (typeof rt === 'string') {
      const parsed = parseFloat(rt);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }

    return null;
  }

  async markForDiagnosis(eventId: string, reason: string) {
    // Update the event to flag it for diagnosis
    await this.db.flagEventForDiagnosis(eventId, reason);

    console.log(`Event ${eventId} flagged for diagnosis: ${reason}`);
  }

  /**
   * Get anomaly detection stats for debugging / observability.
   */
  getStats(): {
    trackedMonitors: number;
    responseTimeMonitors: number;
    errorRateMonitors: number;
  } {
    return {
      trackedMonitors: Math.max(this.responseWindows.size, this.errorWindows.size),
      responseTimeMonitors: this.responseWindows.size,
      errorRateMonitors: this.errorWindows.size,
    };
  }
}
