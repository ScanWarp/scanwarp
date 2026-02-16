/**
 * HTTP-level API tests.
 *
 * Uses Fastify's built-in `inject()` method to test routes without
 * starting a real HTTP server. Runs against an in-memory SQLite DB.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { SqliteDatabase } from '../src/db/sqlite.js';
import { NotificationManager } from '../src/notifications/manager.js';
import { registerAlertRoutes } from '../src/alerts/routes.js';
import { registerSecurityHeaders, registerRateLimiting } from '../src/security.js';
import {
  validate,
  CreateProjectBody,
  CreateMonitorBody,
  GetEventsQuery,
  GetIncidentsQuery,
  CreateChannelBody,
  ToggleChannelBody,
  WaitlistBody,
  WebhookBody,
} from '../src/validation.js';

// Build a minimal Fastify app that mirrors the real server
function buildApp() {
  const db = new SqliteDatabase(':memory:');
  const notificationManager = new NotificationManager(db);

  const fastify = Fastify({ logger: false });
  fastify.register(cors);
  registerSecurityHeaders(fastify);
  const rateLimiter = registerRateLimiting(fastify);

  // ── Projects ──
  fastify.post('/projects', async (request, reply) => {
    const body = validate(CreateProjectBody, request.body, reply);
    if (!body) return;
    const result = await db.createProject(body.name);
    return { success: true, id: result.id };
  });

  fastify.get('/projects', async () => {
    const projects = await db.getProjects();
    return projects;
  });

  // ── Monitors ──
  fastify.post('/monitors', async (request, reply) => {
    const body = validate(CreateMonitorBody, request.body, reply);
    if (!body) return;
    const monitor = await db.createMonitor(body.project_id, body.url, body.check_interval_seconds);
    return { success: true, monitor };
  });

  fastify.get('/monitors', async () => {
    const monitors = await db.getMonitors();
    return { monitors };
  });

  fastify.get<{ Params: { id: string } }>('/monitors/:id/uptime', async (request, reply) => {
    const { id } = request.params;
    const { days = 90 } = request.query as { days?: number };
    const monitor = await db.getMonitorById(id);
    if (!monitor) { reply.code(404); return { error: 'Monitor not found' }; }
    const history = await db.getMonitorUptimeHistory(id, Number(days));
    return { monitor_id: id, days: Number(days), history };
  });

  // ── Events ──
  fastify.get('/events', async (request, reply) => {
    const query = validate(GetEventsQuery, request.query, reply);
    if (!query) return;
    const events = await db.getEvents(query);
    return { events };
  });

  // ── Incidents ──
  fastify.get('/incidents', async (request, reply) => {
    const query = validate(GetIncidentsQuery, request.query, reply);
    if (!query) return;
    const incidents = await db.getIncidents(query);
    return { incidents };
  });

  // ── Channels ──
  fastify.post('/channels', async (request, reply) => {
    const body = validate(CreateChannelBody, request.body, reply);
    if (!body) return;
    const channel = await notificationManager.createChannel(body.project_id, body.type, body.webhook_url);
    return { success: true, channel };
  });

  fastify.get('/channels', async (request) => {
    const { project_id } = request.query as { project_id?: string };
    if (!project_id) return { error: 'project_id is required' };
    const channels = await notificationManager.getChannels(project_id);
    return { channels };
  });

  fastify.post<{ Params: { id: string } }>('/channels/:id/toggle', async (request, reply) => {
    const body = validate(ToggleChannelBody, request.body, reply);
    if (!body) return;
    await notificationManager.toggleChannel(request.params.id, body.enabled);
    return { success: true };
  });

  // ── Waitlist ──
  fastify.post('/waitlist', async (request, reply) => {
    const body = validate(WaitlistBody, request.body, reply);
    if (!body) return;
    await db.addToWaitlist(body.email);
    return { success: true };
  });

  // ── Health ──
  fastify.get('/health', async () => {
    return { status: 'ok', timestamp: new Date().toISOString() };
  });

  // ── Webhook ──
  fastify.post('/webhook', async (request, reply) => {
    const body = validate(WebhookBody, request.body, reply);
    if (!body) return;
    await db.insertWebhookEvent(body.event, body.service, body.data, body.timestamp);
    return { success: true };
  });

  // ── Alert Rules ──
  registerAlertRoutes(fastify, db);

  return { fastify, db, notificationManager, rateLimiter };
}

// ─── Tests ───

describe('API Routes', () => {
  let app: ReturnType<typeof buildApp>;

  beforeAll(async () => {
    app = buildApp();
    await app.fastify.ready();
  });

  afterAll(async () => {
    app.notificationManager.stop();
    app.rateLimiter.stop();
    await app.fastify.close();
    await app.db.close();
  });

  // ── Health ──

  describe('GET /health', () => {
    it('returns ok', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe('ok');
      expect(body.timestamp).toBeDefined();
    });

    it('includes security headers', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/health' });
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    });
  });

  // ── Projects ──

  describe('POST /projects', () => {
    it('creates a project with valid name', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/projects',
        payload: { name: 'my-app' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.success).toBe(true);
      expect(body.id).toBeDefined();
    });

    it('rejects empty name', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/projects',
        payload: { name: '' },
      });
      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.error).toBe('Validation failed');
      expect(body.issues.length).toBeGreaterThan(0);
    });

    it('rejects missing name', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/projects',
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GET /projects', () => {
    it('lists created projects', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/projects' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Array.isArray(body)).toBe(true);
      expect(body.length).toBeGreaterThan(0);
    });
  });

  // ── Monitors ──

  describe('POST /monitors', () => {
    it('creates a monitor with valid data', async () => {
      // First create a project
      const projRes = await app.fastify.inject({
        method: 'POST',
        url: '/projects',
        payload: { name: 'monitor-test' },
      });
      const projectId = projRes.json().id;

      const res = await app.fastify.inject({
        method: 'POST',
        url: '/monitors',
        payload: { project_id: projectId, url: 'https://example.com' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
    });

    it('rejects invalid URL', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/monitors',
        payload: { project_id: 'test', url: 'not-a-url' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('Validation failed');
    });

    it('rejects check_interval below minimum', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/monitors',
        payload: { project_id: 'test', url: 'https://example.com', check_interval_seconds: 1 },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Monitor Uptime ──

  describe('GET /monitors/:id/uptime', () => {
    it('returns uptime history for a monitor', async () => {
      const projRes = await app.fastify.inject({
        method: 'POST', url: '/projects', payload: { name: 'uptime-test' },
      });
      const projectId = projRes.json().id;

      const monRes = await app.fastify.inject({
        method: 'POST', url: '/monitors',
        payload: { project_id: projectId, url: 'https://example.com/health' },
      });
      const monitorId = monRes.json().monitor.id;

      // Insert check history
      await app.db.insertMonitorCheck({ monitor_id: monitorId, status: 'up', response_time_ms: 100, status_code: 200, error: null });
      await app.db.insertMonitorCheck({ monitor_id: monitorId, status: 'down', response_time_ms: 5000, status_code: 500, error: 'Server Error' });

      const res = await app.fastify.inject({ method: 'GET', url: `/monitors/${monitorId}/uptime?days=1` });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.monitor_id).toBe(monitorId);
      expect(body.history.length).toBe(1);
      expect(body.history[0].total_checks).toBe(2);
      expect(body.history[0].up_checks).toBe(1);
      expect(body.history[0].down_checks).toBe(1);
    });

    it('returns 404 for unknown monitor', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/monitors/nonexistent/uptime' });
      expect(res.statusCode).toBe(404);
    });
  });

  // ── Events ──

  describe('GET /events', () => {
    it('returns events with default limit', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/events' });
      expect(res.statusCode).toBe(200);
      expect(res.json().events).toBeDefined();
    });

    it('accepts valid query params', async () => {
      const res = await app.fastify.inject({
        method: 'GET',
        url: '/events?type=error&source=vercel&limit=10',
      });
      expect(res.statusCode).toBe(200);
    });

    it('rejects limit over max', async () => {
      const res = await app.fastify.inject({
        method: 'GET',
        url: '/events?limit=9999',
      });
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Incidents ──

  describe('GET /incidents', () => {
    it('returns incidents', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/incidents' });
      expect(res.statusCode).toBe(200);
      expect(res.json().incidents).toBeDefined();
    });
  });

  // ── Notification Channels ──

  describe('Notification Channels', () => {
    let projectId: string;

    beforeAll(async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/projects',
        payload: { name: 'channel-test' },
      });
      projectId = res.json().id;
    });

    it('creates a discord channel', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/channels',
        payload: {
          project_id: projectId,
          type: 'discord',
          webhook_url: 'https://discord.com/api/webhooks/123/abc',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
      expect(res.json().channel.type).toBe('discord');
    });

    it('rejects invalid channel type', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/channels',
        payload: {
          project_id: projectId,
          type: 'telegram',
          webhook_url: 'https://example.com',
        },
      });
      expect(res.statusCode).toBe(400);
    });

    it('lists channels for project', async () => {
      const res = await app.fastify.inject({
        method: 'GET',
        url: `/channels?project_id=${projectId}`,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().channels.length).toBeGreaterThan(0);
    });

    it('toggles a channel', async () => {
      const listRes = await app.fastify.inject({
        method: 'GET',
        url: `/channels?project_id=${projectId}`,
      });
      const channelId = listRes.json().channels[0].id;

      const res = await app.fastify.inject({
        method: 'POST',
        url: `/channels/${channelId}/toggle`,
        payload: { enabled: false },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
    });

    it('rejects toggle with missing enabled field', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/channels/fake-id/toggle',
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Waitlist ──

  describe('POST /waitlist', () => {
    it('accepts valid email', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/waitlist',
        payload: { email: 'test@example.com' },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
    });

    it('rejects invalid email', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/waitlist',
        payload: { email: 'not-an-email' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('Validation failed');
    });

    it('rejects missing email', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/waitlist',
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Webhook ──

  describe('POST /webhook', () => {
    it('accepts valid webhook payload', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/webhook',
        payload: {
          event: 'deploy.failed',
          service: 'vercel',
          data: { deployId: '123' },
          timestamp: new Date().toISOString(),
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
    });

    it('rejects missing fields', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/webhook',
        payload: { event: 'test' },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  // ── Alert Rules ──

  describe('Alert Rules', () => {
    let projectId: string;

    beforeAll(async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/projects',
        payload: { name: 'alert-test' },
      });
      projectId = res.json().id;
    });

    it('creates an alert rule', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/alerts/rules',
        payload: {
          project_id: projectId,
          name: 'High error rate',
          condition_type: 'threshold',
          threshold_count: 5,
          threshold_window_minutes: 10,
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().success).toBe(true);
    });

    it('rejects rule with invalid condition_type', async () => {
      const res = await app.fastify.inject({
        method: 'POST',
        url: '/alerts/rules',
        payload: {
          project_id: projectId,
          name: 'Bad rule',
          condition_type: 'invalid_type',
        },
      });
      expect(res.statusCode).toBe(400);
    });

    it('lists rules for project', async () => {
      const res = await app.fastify.inject({
        method: 'GET',
        url: `/alerts/rules?project_id=${projectId}`,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().rules.length).toBeGreaterThan(0);
    });

    it('gets alert history', async () => {
      const res = await app.fastify.inject({
        method: 'GET',
        url: `/alerts/history?project_id=${projectId}`,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().history).toBeDefined();
    });
  });

  // ── Rate Limiting Headers ──

  describe('Rate limiting', () => {
    it('includes rate limit headers', async () => {
      const res = await app.fastify.inject({ method: 'GET', url: '/projects' });
      expect(res.headers['x-ratelimit-limit']).toBe('120');
      expect(res.headers['x-ratelimit-remaining']).toBeDefined();
    });
  });
});
