/**
 * ClickHouse analytics client for ScanWarp.
 *
 * Dual-write architecture: SQLite/Postgres remains source of truth for
 * transactional data. ClickHouse is an append-only analytics store.
 *
 * If CLICKHOUSE_URL is not set, everything is a no-op.
 */

import { createClient, type ClickHouseClient } from '@clickhouse/client';
import { computeFingerprint } from '@scanwarp/core';

// ─── Types ──────────────────────────────────────────────────────────

export interface AnalyticsEvent {
  project_id: string;
  event_id: string;
  type: string;
  source: string;
  severity: string;
  message: string;
  fingerprint?: string;
  raw_data?: string;
  timestamp: Date;
}

export interface AnalyticsSpan {
  project_id: string;
  trace_id: string;
  span_id: string;
  parent_span_id: string;
  service_name: string;
  operation_name: string;
  kind: string;
  start_time: Date;
  duration_ms: number;
  status_code: string;
  status_message: string;
  attributes?: string;
  timestamp: Date;
}

export interface AnalyticsMetric {
  project_id: string;
  metric_name: string;
  metric_type: string;
  value: number;
  labels: string;
  timestamp: Date;
}

export interface AnalyticsLog {
  project_id: string;
  log_id: string;
  level: string;
  source: string;
  service: string;
  message: string;
  fingerprint?: string;
  trace_id: string;
  span_id: string;
  metadata?: string;
  timestamp: Date;
}

export interface TimeSeriesBucket {
  bucket: string;
  count: number;
}

export interface ErrorGroup {
  fingerprint: string;
  message: string;
  count: number;
  last_seen: string;
}

export interface ServiceStats {
  service: string;
  span_count: number;
  error_count: number;
  avg_duration_ms: number;
}

export interface Percentiles {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
}

export interface VolumeStats {
  events: number;
  spans: number;
  logs: number;
}

export interface LogSearchResult {
  timestamp: string;
  level: string;
  source: string;
  service: string;
  message: string;
  trace_id: string;
}

// ─── Schema ─────────────────────────────────────────────────────────

const SCHEMA_EVENTS = `
CREATE TABLE IF NOT EXISTS events (
  project_id String,
  event_id String,
  type LowCardinality(String),
  source LowCardinality(String),
  severity LowCardinality(String),
  message String,
  fingerprint String,
  raw_data String,
  timestamp DateTime64(3, 'UTC')
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (project_id, source, timestamp)
TTL timestamp + INTERVAL 90 DAY
`;

const SCHEMA_SPANS = `
CREATE TABLE IF NOT EXISTS spans (
  project_id String,
  trace_id String,
  span_id String,
  parent_span_id String,
  service_name LowCardinality(String),
  operation_name String,
  kind LowCardinality(String),
  start_time DateTime64(3, 'UTC'),
  duration_ms UInt32,
  status_code LowCardinality(String),
  status_message String,
  attributes String,
  timestamp DateTime64(3, 'UTC')
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (project_id, service_name, timestamp)
TTL timestamp + INTERVAL 90 DAY
`;

const SCHEMA_METRICS = `
CREATE TABLE IF NOT EXISTS metrics (
  project_id String,
  metric_name String,
  metric_type LowCardinality(String),
  value Float64,
  labels String,
  timestamp DateTime64(3, 'UTC')
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (project_id, metric_name, timestamp)
TTL timestamp + INTERVAL 90 DAY
`;

const SCHEMA_LOGS = `
CREATE TABLE IF NOT EXISTS logs (
  project_id String,
  log_id String,
  level LowCardinality(String),
  source LowCardinality(String),
  service String,
  message String,
  fingerprint String,
  trace_id String,
  span_id String,
  metadata String,
  timestamp DateTime64(3, 'UTC')
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (project_id, source, timestamp)
TTL timestamp + INTERVAL 90 DAY
`;

// ─── Write Buffer ───────────────────────────────────────────────────

const FLUSH_INTERVAL_MS = 1000;
const FLUSH_BATCH_SIZE = 1000;

interface WriteBuffer<T> {
  table: string;
  rows: T[];
}

// ─── Interval helper maps ───────────────────────────────────────────

const INTERVAL_FUNCTIONS: Record<string, string> = {
  '1m': 'toStartOfMinute',
  '5m': 'toStartOfFiveMinutes',
  '1h': 'toStartOfHour',
  '1d': 'toStartOfDay',
};

// ─── Client ─────────────────────────────────────────────────────────

export class ClickHouseAnalytics {
  private client: ClickHouseClient | null = null;
  private enabled: boolean;
  private eventBuffer: WriteBuffer<AnalyticsEvent>;
  private spanBuffer: WriteBuffer<AnalyticsSpan>;
  private metricBuffer: WriteBuffer<AnalyticsMetric>;
  private logBuffer: WriteBuffer<AnalyticsLog>;
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config?: {
    url?: string;
    database?: string;
    username?: string;
    password?: string;
  }) {
    const url = config?.url || process.env.CLICKHOUSE_URL;
    this.enabled = !!url;

    if (this.enabled && url) {
      this.client = createClient({
        url,
        database: config?.database || process.env.CLICKHOUSE_DB || 'scanwarp',
        username: config?.username || process.env.CLICKHOUSE_USER || 'default',
        password: config?.password || process.env.CLICKHOUSE_PASSWORD || '',
      });
    }

    this.eventBuffer = { table: 'events', rows: [] };
    this.spanBuffer = { table: 'spans', rows: [] };
    this.metricBuffer = { table: 'metrics', rows: [] };
    this.logBuffer = { table: 'logs', rows: [] };
  }

  async init(): Promise<void> {
    if (!this.client) {
      console.log('ClickHouse analytics disabled (CLICKHOUSE_URL not set)');
      return;
    }

    try {
      await this.client.command({ query: SCHEMA_EVENTS });
      await this.client.command({ query: SCHEMA_SPANS });
      await this.client.command({ query: SCHEMA_METRICS });
      await this.client.command({ query: SCHEMA_LOGS });

      // Start periodic flush
      this.flushTimer = setInterval(() => this.flush(), FLUSH_INTERVAL_MS);

      console.log('ClickHouse analytics initialized');
    } catch (err) {
      console.error('ClickHouse init failed:', err);
      this.enabled = false;
      this.client = null;
    }
  }

  async close(): Promise<void> {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    await this.flush();
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }

  // ─── Batch Inserts ──────────────────────────────────────────────

  insertEvent(event: AnalyticsEvent): void {
    if (!this.enabled) return;
    if (!event.fingerprint) {
      event.fingerprint = computeFingerprint(event.source, event.type, event.message);
    }
    this.eventBuffer.rows.push(event);
    if (this.eventBuffer.rows.length >= FLUSH_BATCH_SIZE) {
      this.flushBuffer(this.eventBuffer);
    }
  }

  insertSpan(span: AnalyticsSpan): void {
    if (!this.enabled) return;
    this.spanBuffer.rows.push(span);
    if (this.spanBuffer.rows.length >= FLUSH_BATCH_SIZE) {
      this.flushBuffer(this.spanBuffer);
    }
  }

  insertMetric(metric: AnalyticsMetric): void {
    if (!this.enabled) return;
    this.metricBuffer.rows.push(metric);
    if (this.metricBuffer.rows.length >= FLUSH_BATCH_SIZE) {
      this.flushBuffer(this.metricBuffer);
    }
  }

  insertLog(log: AnalyticsLog): void {
    if (!this.enabled) return;
    if (!log.fingerprint) {
      log.fingerprint = computeFingerprint(log.source, log.level, log.message);
    }
    this.logBuffer.rows.push(log);
    if (this.logBuffer.rows.length >= FLUSH_BATCH_SIZE) {
      this.flushBuffer(this.logBuffer);
    }
  }

  async flush(): Promise<void> {
    await Promise.all([
      this.flushBuffer(this.eventBuffer),
      this.flushBuffer(this.spanBuffer),
      this.flushBuffer(this.metricBuffer),
      this.flushBuffer(this.logBuffer),
    ]);
  }

  private async flushBuffer<T>(buffer: WriteBuffer<T>): Promise<void> {
    if (!this.client || buffer.rows.length === 0) return;

    const rows = buffer.rows.splice(0);

    try {
      await this.client.insert({
        table: buffer.table,
        values: rows,
        format: 'JSONEachRow',
      });
    } catch (err) {
      console.error(`ClickHouse flush to ${buffer.table} failed (${rows.length} rows):`, err);
      // Don't re-queue — drop on error to avoid memory buildup
    }
  }

  // ─── Analytics Queries ──────────────────────────────────────────

  async getEventTimeSeries(params: {
    projectId: string;
    interval: string;
    from: Date;
    to: Date;
    source?: string;
    type?: string;
  }): Promise<TimeSeriesBucket[]> {
    if (!this.client) return [];

    const bucketFn = INTERVAL_FUNCTIONS[params.interval] || 'toStartOfHour';
    let query = `
      SELECT
        ${bucketFn}(timestamp) AS bucket,
        count() AS count
      FROM events
      WHERE project_id = {projectId:String}
        AND timestamp >= {from:DateTime64(3)}
        AND timestamp <= {to:DateTime64(3)}
    `;

    const queryParams: Record<string, unknown> = {
      projectId: params.projectId,
      from: params.from.toISOString(),
      to: params.to.toISOString(),
    };

    if (params.source) {
      query += ` AND source = {source:String}`;
      queryParams.source = params.source;
    }
    if (params.type) {
      query += ` AND type = {type:String}`;
      queryParams.type = params.type;
    }

    query += ` GROUP BY bucket ORDER BY bucket`;

    const result = await this.client.query({
      query,
      query_params: queryParams,
      format: 'JSONEachRow',
    });

    return (await result.json()) as TimeSeriesBucket[];
  }

  async getTopErrors(params: {
    projectId: string;
    from: Date;
    to: Date;
    limit?: number;
  }): Promise<ErrorGroup[]> {
    if (!this.client) return [];

    const query = `
      SELECT
        fingerprint,
        any(message) AS message,
        count() AS count,
        max(timestamp) AS last_seen
      FROM events
      WHERE project_id = {projectId:String}
        AND timestamp >= {from:DateTime64(3)}
        AND timestamp <= {to:DateTime64(3)}
        AND type = 'error'
      GROUP BY fingerprint
      ORDER BY count DESC
      LIMIT {limit:UInt32}
    `;

    const result = await this.client.query({
      query,
      query_params: {
        projectId: params.projectId,
        from: params.from.toISOString(),
        to: params.to.toISOString(),
        limit: params.limit || 10,
      },
      format: 'JSONEachRow',
    });

    return (await result.json()) as ErrorGroup[];
  }

  async getErrorBreakdown(params: {
    projectId: string;
    from: Date;
    to: Date;
  }): Promise<Array<{ source: string; type: string; count: number }>> {
    if (!this.client) return [];

    const query = `
      SELECT
        source,
        type,
        count() AS count
      FROM events
      WHERE project_id = {projectId:String}
        AND timestamp >= {from:DateTime64(3)}
        AND timestamp <= {to:DateTime64(3)}
      GROUP BY source, type
      ORDER BY count DESC
    `;

    const result = await this.client.query({
      query,
      query_params: {
        projectId: params.projectId,
        from: params.from.toISOString(),
        to: params.to.toISOString(),
      },
      format: 'JSONEachRow',
    });

    return (await result.json()) as Array<{ source: string; type: string; count: number }>;
  }

  async getSpanPercentiles(params: {
    projectId: string;
    serviceName?: string;
    from: Date;
    to: Date;
  }): Promise<Percentiles> {
    if (!this.client) return { p50: 0, p90: 0, p95: 0, p99: 0 };

    let query = `
      SELECT
        quantile(0.5)(duration_ms) AS p50,
        quantile(0.9)(duration_ms) AS p90,
        quantile(0.95)(duration_ms) AS p95,
        quantile(0.99)(duration_ms) AS p99
      FROM spans
      WHERE project_id = {projectId:String}
        AND timestamp >= {from:DateTime64(3)}
        AND timestamp <= {to:DateTime64(3)}
    `;

    const queryParams: Record<string, unknown> = {
      projectId: params.projectId,
      from: params.from.toISOString(),
      to: params.to.toISOString(),
    };

    if (params.serviceName) {
      query += ` AND service_name = {serviceName:String}`;
      queryParams.serviceName = params.serviceName;
    }

    const result = await this.client.query({
      query,
      query_params: queryParams,
      format: 'JSONEachRow',
    });

    const rows = (await result.json()) as Percentiles[];
    return rows[0] || { p50: 0, p90: 0, p95: 0, p99: 0 };
  }

  async getServiceBreakdown(params: {
    projectId: string;
    from: Date;
    to: Date;
  }): Promise<ServiceStats[]> {
    if (!this.client) return [];

    const query = `
      SELECT
        service_name AS service,
        count() AS span_count,
        countIf(status_code = 'ERROR') AS error_count,
        avg(duration_ms) AS avg_duration_ms
      FROM spans
      WHERE project_id = {projectId:String}
        AND timestamp >= {from:DateTime64(3)}
        AND timestamp <= {to:DateTime64(3)}
      GROUP BY service_name
      ORDER BY span_count DESC
    `;

    const result = await this.client.query({
      query,
      query_params: {
        projectId: params.projectId,
        from: params.from.toISOString(),
        to: params.to.toISOString(),
      },
      format: 'JSONEachRow',
    });

    return (await result.json()) as ServiceStats[];
  }

  async getEventVolume(params: {
    projectId: string;
    from: Date;
    to: Date;
  }): Promise<VolumeStats> {
    if (!this.client) return { events: 0, spans: 0, logs: 0 };

    const timeParams = {
      projectId: params.projectId,
      from: params.from.toISOString(),
      to: params.to.toISOString(),
    };

    const [eventsRes, spansRes, logsRes] = await Promise.all([
      this.client.query({
        query: `SELECT count() AS c FROM events WHERE project_id = {projectId:String} AND timestamp >= {from:DateTime64(3)} AND timestamp <= {to:DateTime64(3)}`,
        query_params: timeParams,
        format: 'JSONEachRow',
      }),
      this.client.query({
        query: `SELECT count() AS c FROM spans WHERE project_id = {projectId:String} AND timestamp >= {from:DateTime64(3)} AND timestamp <= {to:DateTime64(3)}`,
        query_params: timeParams,
        format: 'JSONEachRow',
      }),
      this.client.query({
        query: `SELECT count() AS c FROM logs WHERE project_id = {projectId:String} AND timestamp >= {from:DateTime64(3)} AND timestamp <= {to:DateTime64(3)}`,
        query_params: timeParams,
        format: 'JSONEachRow',
      }),
    ]);

    const events = ((await eventsRes.json()) as Array<{ c: number }>)[0]?.c || 0;
    const spans = ((await spansRes.json()) as Array<{ c: number }>)[0]?.c || 0;
    const logs = ((await logsRes.json()) as Array<{ c: number }>)[0]?.c || 0;

    return { events, spans, logs };
  }

  async searchLogs(params: {
    projectId: string;
    query: string;
    from?: Date;
    to?: Date;
    level?: string;
    source?: string;
    limit?: number;
  }): Promise<LogSearchResult[]> {
    if (!this.client) return [];

    const now = new Date();
    const from = params.from || new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const to = params.to || now;

    let query = `
      SELECT
        timestamp,
        level,
        source,
        service,
        message,
        trace_id
      FROM logs
      WHERE project_id = {projectId:String}
        AND timestamp >= {from:DateTime64(3)}
        AND timestamp <= {to:DateTime64(3)}
        AND position(lower(message), lower({query:String})) > 0
    `;

    const queryParams: Record<string, unknown> = {
      projectId: params.projectId,
      from: from.toISOString(),
      to: to.toISOString(),
      query: params.query,
    };

    if (params.level) {
      query += ` AND level = {level:String}`;
      queryParams.level = params.level;
    }
    if (params.source) {
      query += ` AND source = {source:String}`;
      queryParams.source = params.source;
    }

    query += ` ORDER BY timestamp DESC LIMIT {limit:UInt32}`;
    queryParams.limit = params.limit || 50;

    const result = await this.client.query({
      query,
      query_params: queryParams,
      format: 'JSONEachRow',
    });

    return (await result.json()) as LogSearchResult[];
  }
}
