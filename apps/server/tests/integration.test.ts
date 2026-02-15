/**
 * Integration tests for ScanWarp server.
 *
 * Uses an in-memory SQLite database to test critical paths:
 * - Project creation and retrieval
 * - Event ingestion and querying
 * - Incident creation and lifecycle
 * - Alert rule creation, evaluation, and firing
 * - Notification channel CRUD
 * - Service map data queries
 * - Waitlist functionality
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { SqliteDatabase } from '../src/db/sqlite.js';
import type { Database } from '../src/db/index.js';

let db: Database;

beforeEach(() => {
  // Use in-memory database for each test
  db = new SqliteDatabase(':memory:');
});

// ─── Projects ────────────────────────────────────────────────────

describe('Projects', () => {
  it('creates a project and returns its id', async () => {
    const result = await db.createProject('test-app');
    expect(result.id).toBeDefined();
    expect(typeof result.id).toBe('string');
  });

  it('retrieves projects by name', async () => {
    await db.createProject('alpha');
    await db.createProject('beta');

    const all = await db.getProjects();
    expect(all.length).toBe(2);

    const filtered = await db.getProjects('alpha');
    expect(filtered.length).toBe(1);
    expect(filtered[0].name).toBe('alpha');
  });

  it('get or create returns existing project', async () => {
    const first = await db.getOrCreateProject('my-app');
    const second = await db.getOrCreateProject('my-app');
    expect(first.id).toBe(second.id);
  });

  it('creates project with organization and API key', async () => {
    const org = await db.createOrganization({ name: 'Test Org' });
    const result = await db.createProject('org-app', org.id);
    expect(result.api_key).toBeDefined();
    expect(result.api_key).toMatch(/^sw_/);

    const projects = await db.getProjectsByOrganization(org.id);
    expect(projects.length).toBe(1);
    expect(projects[0].name).toBe('org-app');
  });
});

// ─── Events ──────────────────────────────────────────────────────

describe('Events', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('event-test');
    projectId = result.id;
  });

  it('creates and retrieves events', async () => {
    const event = await db.createEvent({
      project_id: projectId,
      type: 'error',
      source: 'vercel',
      message: 'ECONNREFUSED at /api/users',
      severity: 'high',
    });

    expect(event.id).toBeDefined();
    expect(event.type).toBe('error');
    expect(event.source).toBe('vercel');
    expect(event.project_id).toBe(projectId);

    const events = await db.getEvents({ project_id: projectId });
    expect(events.length).toBe(1);
    expect(events[0].message).toBe('ECONNREFUSED at /api/users');
  });

  it('filters events by type and source', async () => {
    await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err1', severity: 'high' });
    await db.createEvent({ project_id: projectId, type: 'warning', source: 'browser', message: 'warn1', severity: 'medium' });
    await db.createEvent({ project_id: projectId, type: 'error', source: 'browser', message: 'err2', severity: 'high' });

    const errors = await db.getEvents({ project_id: projectId, type: 'error' });
    expect(errors.length).toBe(2);

    const browserEvents = await db.getEvents({ project_id: projectId, source: 'browser' });
    expect(browserEvents.length).toBe(2);

    const browserErrors = await db.getEvents({ project_id: projectId, type: 'error', source: 'browser' });
    expect(browserErrors.length).toBe(1);
  });

  it('retrieves events by ids', async () => {
    const e1 = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err1', severity: 'high' });
    const e2 = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err2', severity: 'high' });
    await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err3', severity: 'high' });

    const results = await db.getEventsByIds([e1.id, e2.id]);
    expect(results.length).toBe(2);
  });

  it('flags event for diagnosis', async () => {
    const event = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'crash', severity: 'high' });
    await db.flagEventForDiagnosis(event.id, 'Anomaly spike');

    const events = await db.getEventsByIds([event.id]);
    expect(events[0].raw_data?.flagged_for_diagnosis).toBe(true);
    expect(events[0].raw_data?.diagnosis_reason).toBe('Anomaly spike');
  });
});

// ─── Incidents ───────────────────────────────────────────────────

describe('Incidents', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('incident-test');
    projectId = result.id;
  });

  it('creates and retrieves an incident', async () => {
    const event = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'crash', severity: 'high' });
    const incident = await db.createIncident(projectId, [event.id], 'critical');

    expect(incident.id).toBeDefined();

    const fetched = await db.getIncident(incident.id);
    expect(fetched).not.toBeNull();
    expect(fetched!.status).toBe('open');
    expect(fetched!.severity).toBe('critical');
    expect(fetched!.events).toContain(event.id);
  });

  it('resolves an incident', async () => {
    const event = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'crash', severity: 'high' });
    const incident = await db.createIncident(projectId, [event.id], 'warning');

    await db.resolveIncident(incident.id);

    const fetched = await db.getIncident(incident.id);
    expect(fetched!.status).toBe('resolved');
    expect(fetched!.resolved_at).not.toBeNull();
  });

  it('updates incident diagnosis', async () => {
    const event = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'crash', severity: 'high' });
    const incident = await db.createIncident(projectId, [event.id], 'high');

    await db.updateIncidentDiagnosis(incident.id, {
      root_cause: 'Database connection pool exhausted',
      suggested_fix: 'Increase max connections',
      fix_prompt: 'Fix the database connection pool...',
      severity: 'critical',
    });

    const fetched = await db.getIncident(incident.id);
    expect(fetched!.diagnosis_text).toBe('Database connection pool exhausted');
    expect(fetched!.diagnosis_fix).toBe('Increase max connections');
    expect(fetched!.severity).toBe('critical');
    expect(fetched!.status).toBe('investigating');
  });

  it('filters incidents by status', async () => {
    const e1 = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err1', severity: 'high' });
    const e2 = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err2', severity: 'high' });

    const inc1 = await db.createIncident(projectId, [e1.id], 'warning');
    await db.createIncident(projectId, [e2.id], 'critical');
    await db.resolveIncident(inc1.id);

    const open = await db.getIncidents({ project_id: projectId, status: 'open' });
    expect(open.length).toBe(1);

    const resolved = await db.getIncidents({ project_id: projectId, status: 'resolved' });
    expect(resolved.length).toBe(1);
  });
});

// ─── Alert Rules ─────────────────────────────────────────────────

describe('Alert Rules', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('alert-test');
    projectId = result.id;
  });

  it('creates an alert rule', async () => {
    const rule = await db.createAlertRule({
      project_id: projectId,
      name: 'High error rate',
      condition_type: 'threshold',
      threshold_count: 5,
      threshold_window_minutes: 10,
      pattern: null,
      source_filter: null,
      severity_filter: null,
      cooldown_minutes: 15,
    });

    expect(rule.id).toBeDefined();
    expect(rule.name).toBe('High error rate');
    expect(rule.condition_type).toBe('threshold');
    expect(rule.enabled).toBe(1);
  });

  it('lists rules for a project', async () => {
    await db.createAlertRule({
      project_id: projectId, name: 'Rule A', condition_type: 'any_error',
      threshold_count: null, threshold_window_minutes: null, pattern: null,
      source_filter: null, severity_filter: null, cooldown_minutes: 15,
    });
    await db.createAlertRule({
      project_id: projectId, name: 'Rule B', condition_type: 'pattern',
      threshold_count: null, threshold_window_minutes: null, pattern: 'ECONNREFUSED',
      source_filter: 'vercel', severity_filter: null, cooldown_minutes: 30,
    });

    const rules = await db.getAlertRules(projectId);
    expect(rules.length).toBe(2);
  });

  it('updates and deletes rules', async () => {
    const rule = await db.createAlertRule({
      project_id: projectId, name: 'Original', condition_type: 'any_error',
      threshold_count: null, threshold_window_minutes: null, pattern: null,
      source_filter: null, severity_filter: null, cooldown_minutes: 15,
    });

    await db.updateAlertRule(rule.id, { name: 'Updated', enabled: 0 });
    const updated = await db.getAlertRuleById(rule.id);
    expect(updated!.name).toBe('Updated');
    expect(updated!.enabled).toBe(0);

    await db.deleteAlertRule(rule.id);
    const deleted = await db.getAlertRuleById(rule.id);
    expect(deleted).toBeNull();
  });

  it('logs alert firings and retrieves history', async () => {
    const rule = await db.createAlertRule({
      project_id: projectId, name: 'Test Rule', condition_type: 'any_error',
      threshold_count: null, threshold_window_minutes: null, pattern: null,
      source_filter: null, severity_filter: null, cooldown_minutes: 15,
    });

    const event = await db.createEvent({
      project_id: projectId, type: 'error', source: 'vercel',
      message: 'Something broke', severity: 'high',
    });

    await db.logAlertFiring(rule.id, event.id);
    await db.updateAlertRuleTriggered(rule.id);

    const history = await db.getAlertHistory(projectId, 10);
    expect(history.length).toBe(1);
    expect(history[0].rule_name).toBe('Test Rule');
    expect(history[0].event_message).toBe('Something broke');

    const updatedRule = await db.getAlertRuleById(rule.id);
    expect(updatedRule!.last_triggered_at).not.toBeNull();
  });

  it('counts recent events for threshold evaluation', async () => {
    for (let i = 0; i < 7; i++) {
      await db.createEvent({
        project_id: projectId, type: 'error', source: 'vercel',
        message: `Error ${i}`, severity: 'high',
      });
    }

    const count = await db.getRecentEventCountForProject(projectId, 60);
    expect(count).toBe(7);

    const vercelCount = await db.getRecentEventCountForProject(projectId, 60, 'vercel');
    expect(vercelCount).toBe(7);

    const browserCount = await db.getRecentEventCountForProject(projectId, 60, 'browser');
    expect(browserCount).toBe(0);
  });
});

// ─── Notification Channels ───────────────────────────────────────

describe('Notification Channels', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('channel-test');
    projectId = result.id;
  });

  it('creates a notification channel', async () => {
    const channel = await db.createChannel(projectId, 'discord', 'https://discord.com/api/webhooks/123');
    expect(channel.id).toBeDefined();
    expect(channel.type).toBe('discord');
    expect(channel.enabled).toBe(true);
  });

  it('lists and toggles channels', async () => {
    const ch = await db.createChannel(projectId, 'slack', 'https://hooks.slack.com/test');
    await db.createChannel(projectId, 'email', 'user@example.com');

    const all = await db.getChannels(projectId);
    expect(all.length).toBe(2);

    const enabled = await db.getEnabledChannels(projectId);
    expect(enabled.length).toBe(2);

    // Disable one
    await db.toggleChannel(ch.id, false);
    const enabledAfter = await db.getEnabledChannels(projectId);
    expect(enabledAfter.length).toBe(1);
  });

  it('deletes a channel', async () => {
    const ch = await db.createChannel(projectId, 'discord', 'https://discord.com/test');
    await db.deleteChannel(ch.id);

    const all = await db.getChannels(projectId);
    expect(all.length).toBe(0);
  });

  it('tracks notification log for rate limiting', async () => {
    const ch = await db.createChannel(projectId, 'discord', 'https://discord.com/test');
    const event = await db.createEvent({ project_id: projectId, type: 'error', source: 'vercel', message: 'err', severity: 'high' });
    const incident = await db.createIncident(projectId, [event.id], 'warning');

    // Not sent yet
    const before = await db.hasNotificationForIncident(ch.id, incident.id);
    expect(before).toBe(false);

    // Log notification
    await db.logNotification(ch.id, incident.id);

    const after = await db.hasNotificationForIncident(ch.id, incident.id);
    expect(after).toBe(true);

    const count = await db.getRecentNotificationCount(ch.id);
    expect(count).toBe(1);
  });
});

// ─── Spans & Service Map ─────────────────────────────────────────

describe('Spans and Service Map', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('span-test');
    projectId = result.id;
  });

  it('inserts and retrieves spans by trace', async () => {
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-a', parent_span_id: null,
      project_id: projectId, service_name: 'api-gateway', operation_name: 'GET /users',
      kind: 'SERVER', start_time: Date.now(), duration_ms: 150,
      status_code: 'OK', status_message: null, attributes: {}, events: [],
    });
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-b', parent_span_id: 'span-a',
      project_id: projectId, service_name: 'user-service', operation_name: 'fetchUsers',
      kind: 'CLIENT', start_time: Date.now(), duration_ms: 80,
      status_code: 'OK', status_message: null, attributes: {}, events: [],
    });

    const spans = await db.getSpansByTraceId('trace-1');
    expect(spans.length).toBe(2);
    expect(spans[0].service_name).toBeDefined();
  });

  it('returns service map nodes', async () => {
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-1', parent_span_id: null,
      project_id: projectId, service_name: 'api', operation_name: 'GET /',
      kind: 'SERVER', start_time: Date.now(), duration_ms: 100,
      status_code: 'OK', status_message: null, attributes: {}, events: [],
    });
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-2', parent_span_id: 'span-1',
      project_id: projectId, service_name: 'db', operation_name: 'SELECT',
      kind: 'CLIENT', start_time: Date.now(), duration_ms: 30,
      status_code: 'ERROR', status_message: 'timeout', attributes: {}, events: [],
    });

    const nodes = await db.getServiceMapNodes(projectId);
    expect(nodes.length).toBe(2);

    const apiNode = nodes.find(n => n.service_name === 'api');
    expect(apiNode).toBeDefined();
    expect(apiNode!.span_count).toBe(1);
    expect(apiNode!.error_count).toBe(0);

    const dbNode = nodes.find(n => n.service_name === 'db');
    expect(dbNode).toBeDefined();
    expect(dbNode!.span_count).toBe(1);
    expect(dbNode!.error_count).toBe(1);
  });

  it('returns service map edges', async () => {
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-1', parent_span_id: null,
      project_id: projectId, service_name: 'gateway', operation_name: 'GET /api',
      kind: 'SERVER', start_time: Date.now(), duration_ms: 200,
      status_code: 'OK', status_message: null, attributes: {}, events: [],
    });
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-2', parent_span_id: 'span-1',
      project_id: projectId, service_name: 'backend', operation_name: 'processRequest',
      kind: 'CLIENT', start_time: Date.now(), duration_ms: 100,
      status_code: 'OK', status_message: null, attributes: {}, events: [],
    });
    await db.insertSpan({
      trace_id: 'trace-1', span_id: 'span-3', parent_span_id: 'span-2',
      project_id: projectId, service_name: 'database', operation_name: 'query',
      kind: 'CLIENT', start_time: Date.now(), duration_ms: 20,
      status_code: 'OK', status_message: null, attributes: {}, events: [],
    });

    const edges = await db.getServiceMapEdges(projectId);
    expect(edges.length).toBe(2);

    const gwToBackend = edges.find(e => e.source_service === 'gateway' && e.target_service === 'backend');
    expect(gwToBackend).toBeDefined();
    expect(gwToBackend!.call_count).toBe(1);

    const backendToDb = edges.find(e => e.source_service === 'backend' && e.target_service === 'database');
    expect(backendToDb).toBeDefined();
  });
});

// ─── Waitlist ────────────────────────────────────────────────────

describe('Waitlist', () => {
  it('adds emails and prevents duplicates', async () => {
    await db.addToWaitlist('test@example.com');
    await db.addToWaitlist('test@example.com'); // duplicate
    await db.addToWaitlist('other@example.com');

    const entries = await db.getWaitlist();
    expect(entries.length).toBe(2);
    expect(entries.some(e => e.email === 'test@example.com')).toBe(true);
  });
});

// ─── Organizations & Users ───────────────────────────────────────

describe('Organizations & Users', () => {
  it('creates organization with user', async () => {
    const org = await db.createOrganization({ name: 'Acme Inc', plan: 'pro' });
    expect(org.id).toBeDefined();
    expect(org.plan).toBe('pro');
    expect(org.max_projects).toBe(5);

    const user = await db.createUser({
      id: 'user-1',
      email: 'founder@acme.com',
      organization_id: org.id,
      role: 'owner',
    });
    expect(user.email).toBe('founder@acme.com');
    expect(user.role).toBe('owner');

    const members = await db.getOrganizationMembers(org.id);
    expect(members.length).toBe(1);
  });

  it('updates organization plan', async () => {
    const org = await db.createOrganization({ name: 'StartupCo' });
    expect(org.plan).toBe('free');

    await db.updateOrganizationPlan(org.id, 'team');
    const updated = await db.getOrganization(org.id);
    expect(updated!.plan).toBe('team');
    expect(updated!.max_projects).toBe(20);
  });
});

// ─── Usage Tracking ──────────────────────────────────────────────

describe('Usage Tracking', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('usage-test');
    projectId = result.id;
  });

  it('increments event and span counts', async () => {
    const count1 = await db.incrementEventCount(projectId);
    expect(count1).toBe(1);

    const count2 = await db.incrementEventCount(projectId);
    expect(count2).toBe(2);

    const spanCount = await db.incrementSpanCount(projectId);
    expect(spanCount).toBe(1);

    const usage = await db.getDailyUsage(projectId);
    expect(usage).not.toBeNull();
    expect(usage!.event_count).toBe(2);
    expect(usage!.span_count).toBe(1);
  });
});

// ─── Monitors ────────────────────────────────────────────────────

describe('Monitors', () => {
  let projectId: string;

  beforeEach(async () => {
    const result = await db.createProject('monitor-test');
    projectId = result.id;
  });

  it('creates and lists monitors', async () => {
    const monitor = await db.createMonitor(projectId, 'https://example.com/health', 30);
    expect(monitor.id).toBeDefined();
    expect(monitor.url).toBe('https://example.com/health');
    expect(monitor.check_interval_seconds).toBe(30);
    expect(monitor.status).toBe('unknown');

    const all = await db.getMonitors();
    expect(all.length).toBe(1);

    const fetched = await db.getMonitorById(monitor.id);
    expect(fetched).not.toBeNull();
    expect(fetched!.url).toBe('https://example.com/health');
  });

  it('updates monitor status', async () => {
    const monitor = await db.createMonitor(projectId, 'https://example.com', 60);
    await db.updateMonitorStatus(monitor.id, 'up');

    const updated = await db.getMonitorById(monitor.id);
    expect(updated!.status).toBe('up');
    expect(updated!.last_checked_at).not.toBeNull();
  });

  it('stores and retrieves monitor check history', async () => {
    const monitor = await db.createMonitor(projectId, 'https://example.com/health', 60);

    // Insert some checks
    await db.insertMonitorCheck({ monitor_id: monitor.id, status: 'up', response_time_ms: 120, status_code: 200, error: null });
    await db.insertMonitorCheck({ monitor_id: monitor.id, status: 'up', response_time_ms: 95, status_code: 200, error: null });
    await db.insertMonitorCheck({ monitor_id: monitor.id, status: 'down', response_time_ms: 5000, status_code: 500, error: 'Internal Server Error' });

    const history = await db.getMonitorUptimeHistory(monitor.id, 1);
    expect(history.length).toBe(1); // All checks are today
    expect(history[0].total_checks).toBe(3);
    expect(history[0].up_checks).toBe(2);
    expect(history[0].down_checks).toBe(1);
    expect(history[0].avg_response_time_ms).toBeGreaterThan(0);
  });
});
