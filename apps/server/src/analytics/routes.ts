/**
 * Analytics API routes powered by ClickHouse.
 * All endpoints return empty results when ClickHouse is not configured.
 */

import type { FastifyInstance } from 'fastify';
import type { ClickHouseAnalytics } from './clickhouse.js';

export function registerAnalyticsRoutes(fastify: FastifyInstance, analytics: ClickHouseAnalytics) {
  // Event count over time buckets
  fastify.get('/analytics/timeseries', async (request) => {
    const { project_id, interval = '1h', from, to, source, type } = request.query as {
      project_id: string;
      interval?: string;
      from?: string;
      to?: string;
      source?: string;
      type?: string;
    };

    if (!project_id) return { buckets: [] };

    const now = new Date();
    const buckets = await analytics.getEventTimeSeries({
      projectId: project_id,
      interval,
      from: from ? new Date(from) : new Date(now.getTime() - 24 * 60 * 60 * 1000),
      to: to ? new Date(to) : now,
      source,
      type,
    });

    return { buckets };
  });

  // Top errors grouped by fingerprint
  fastify.get('/analytics/errors', async (request) => {
    const { project_id, from, to, limit } = request.query as {
      project_id: string;
      from?: string;
      to?: string;
      limit?: string;
    };

    if (!project_id) return { errors: [] };

    const now = new Date();
    const errors = await analytics.getTopErrors({
      projectId: project_id,
      from: from ? new Date(from) : new Date(now.getTime() - 24 * 60 * 60 * 1000),
      to: to ? new Date(to) : now,
      limit: limit ? parseInt(limit) : 10,
    });

    return { errors };
  });

  // Per-service span stats
  fastify.get('/analytics/services', async (request) => {
    const { project_id, from, to } = request.query as {
      project_id: string;
      from?: string;
      to?: string;
    };

    if (!project_id) return { services: [] };

    const now = new Date();
    const services = await analytics.getServiceBreakdown({
      projectId: project_id,
      from: from ? new Date(from) : new Date(now.getTime() - 24 * 60 * 60 * 1000),
      to: to ? new Date(to) : now,
    });

    return { services };
  });

  // Span duration percentiles
  fastify.get('/analytics/latency', async (request) => {
    const { project_id, service_name, from, to } = request.query as {
      project_id: string;
      service_name?: string;
      from?: string;
      to?: string;
    };

    if (!project_id) return { p50: 0, p90: 0, p95: 0, p99: 0 };

    const now = new Date();
    const percentiles = await analytics.getSpanPercentiles({
      projectId: project_id,
      serviceName: service_name,
      from: from ? new Date(from) : new Date(now.getTime() - 24 * 60 * 60 * 1000),
      to: to ? new Date(to) : now,
    });

    return percentiles;
  });

  // Total event/span/log counts
  fastify.get('/analytics/volume', async (request) => {
    const { project_id, from, to } = request.query as {
      project_id: string;
      from?: string;
      to?: string;
    };

    if (!project_id) return { events: 0, spans: 0, logs: 0 };

    const now = new Date();
    const volume = await analytics.getEventVolume({
      projectId: project_id,
      from: from ? new Date(from) : new Date(now.getTime() - 24 * 60 * 60 * 1000),
      to: to ? new Date(to) : now,
    });

    return volume;
  });

  // Full-text log search
  fastify.get('/analytics/logs/search', async (request) => {
    const { project_id, q, from, to, level, source, limit } = request.query as {
      project_id: string;
      q: string;
      from?: string;
      to?: string;
      level?: string;
      source?: string;
      limit?: string;
    };

    if (!project_id || !q) return { logs: [] };

    const logs = await analytics.searchLogs({
      projectId: project_id,
      query: q,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      level,
      source,
      limit: limit ? parseInt(limit) : 50,
    });

    return { logs };
  });
}
