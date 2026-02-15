/**
 * Data export routes.
 *
 * Provides CSV and JSON export for events and incidents.
 * Useful for reporting, compliance, and offline analysis.
 *
 * Endpoints:
 *   GET /api/export/events    ?project_id=&format=csv|json&from=&to=&source=&severity=
 *   GET /api/export/incidents ?project_id=&format=csv|json&from=&to=&status=
 */

import type { FastifyInstance } from 'fastify';
import type { Database, EventRow, IncidentRow } from '../db/index.js';

// ── CSV helpers ──

function escapeCSV(value: string | null | undefined): string {
  if (value == null) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function eventsToCSV(events: EventRow[]): string {
  const header = 'id,project_id,monitor_id,type,source,severity,message,created_at';
  const rows = events.map((e) =>
    [
      escapeCSV(e.id),
      escapeCSV(e.project_id),
      escapeCSV(e.monitor_id),
      escapeCSV(e.type),
      escapeCSV(e.source),
      escapeCSV(e.severity),
      escapeCSV(e.message),
      escapeCSV(new Date(e.created_at).toISOString()),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

function incidentsToCSV(incidents: IncidentRow[]): string {
  const header = 'id,project_id,status,severity,diagnosis_text,diagnosis_fix,event_count,created_at,resolved_at,duration_minutes';
  const rows = incidents.map((inc) => {
    const duration = inc.resolved_at
      ? Math.round((new Date(inc.resolved_at).getTime() - new Date(inc.created_at).getTime()) / 60000)
      : '';
    return [
      escapeCSV(inc.id),
      escapeCSV(inc.project_id),
      escapeCSV(inc.status),
      escapeCSV(inc.severity),
      escapeCSV(inc.diagnosis_text),
      escapeCSV(inc.diagnosis_fix),
      String(Array.isArray(inc.events) ? inc.events.length : 0),
      escapeCSV(new Date(inc.created_at).toISOString()),
      inc.resolved_at ? escapeCSV(new Date(inc.resolved_at).toISOString()) : '',
      String(duration),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

// ── Route registration ──

export function registerExportRoutes(fastify: FastifyInstance, db: Database): void {

  // ── Export events ──
  fastify.get('/api/export/events', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const format = query.format || 'json';
    const projectId = query.project_id;
    const source = query.source;
    const severity = query.severity;
    const from = query.from;
    const to = query.to;
    const limitStr = query.limit;
    const limit = limitStr ? Math.min(parseInt(limitStr, 10), 10000) : 5000;

    // Fetch events using the existing DB method
    const allEvents = await db.getEvents({
      project_id: projectId,
      source,
      limit,
    });

    // Apply additional filters not supported by the base query
    let filtered = allEvents;

    if (severity) {
      filtered = filtered.filter((e) => e.severity === severity);
    }
    if (from) {
      const fromDate = new Date(from);
      filtered = filtered.filter((e) => new Date(e.created_at) >= fromDate);
    }
    if (to) {
      const toDate = new Date(to);
      filtered = filtered.filter((e) => new Date(e.created_at) <= toDate);
    }

    if (format === 'csv') {
      const csv = eventsToCSV(filtered);
      const filename = `scanwarp-events-${new Date().toISOString().split('T')[0]}.csv`;
      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(csv);
      return;
    }

    // JSON export — structured with metadata
    return {
      export: {
        type: 'events',
        count: filtered.length,
        exported_at: new Date().toISOString(),
        filters: { project_id: projectId, source, severity, from, to },
      },
      events: filtered.map((e) => ({
        id: e.id,
        project_id: e.project_id,
        monitor_id: e.monitor_id,
        type: e.type,
        source: e.source,
        severity: e.severity,
        message: e.message,
        created_at: new Date(e.created_at).toISOString(),
      })),
    };
  });

  // ── Export incidents ──
  fastify.get('/api/export/incidents', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    const format = query.format || 'json';
    const projectId = query.project_id;
    const status = query.status;
    const from = query.from;
    const to = query.to;
    const limitStr = query.limit;
    const limit = limitStr ? Math.min(parseInt(limitStr, 10), 5000) : 1000;

    const allIncidents = await db.getIncidents({
      project_id: projectId,
      status,
      limit,
    });

    // Apply date filters
    let filtered = allIncidents;

    if (from) {
      const fromDate = new Date(from);
      filtered = filtered.filter((i) => new Date(i.created_at) >= fromDate);
    }
    if (to) {
      const toDate = new Date(to);
      filtered = filtered.filter((i) => new Date(i.created_at) <= toDate);
    }

    if (format === 'csv') {
      const csv = incidentsToCSV(filtered);
      const filename = `scanwarp-incidents-${new Date().toISOString().split('T')[0]}.csv`;
      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .send(csv);
      return;
    }

    return {
      export: {
        type: 'incidents',
        count: filtered.length,
        exported_at: new Date().toISOString(),
        filters: { project_id: projectId, status, from, to },
      },
      incidents: filtered.map((inc) => {
        const duration = inc.resolved_at
          ? Math.round((new Date(inc.resolved_at).getTime() - new Date(inc.created_at).getTime()) / 60000)
          : null;
        return {
          id: inc.id,
          project_id: inc.project_id,
          status: inc.status,
          severity: inc.severity,
          diagnosis_text: inc.diagnosis_text,
          diagnosis_fix: inc.diagnosis_fix,
          fix_prompt: inc.fix_prompt,
          event_count: Array.isArray(inc.events) ? inc.events.length : 0,
          created_at: new Date(inc.created_at).toISOString(),
          resolved_at: inc.resolved_at ? new Date(inc.resolved_at).toISOString() : null,
          duration_minutes: duration,
        };
      }),
    };
  });
}
