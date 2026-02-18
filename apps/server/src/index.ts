import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import path from 'path';
import fs from 'fs';
import type { VercelLogDrainPayload } from '@scanwarp/core';
import { computeFingerprint } from '@scanwarp/core';
import { createDatabase } from './db/index.js';
import { MonitorRunner } from './monitoring/MonitorRunner.js';
import { AnomalyDetector } from './monitoring/AnomalyDetector.js';
import { IncidentService } from './monitoring/IncidentService.js';
import { SupabasePoller } from './monitoring/SupabasePoller.js';
import { StatusChecker } from './monitoring/StatusChecker.js';
import { registerStripeWebhook } from './integrations/stripe.js';
import { registerGitHubWebhook } from './integrations/github.js';
import { registerOtlpRoutes } from './integrations/otlp.js';
import { NotificationManager } from './notifications/manager.js';
import { ProviderStatusTracker } from './providers/status.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerBillingRoutes } from './billing/routes.js';
import { registerSSERoutes, broadcastEvent } from './sse/events.js';
import { RetentionWorker } from './workers/retention.js';
import { isCloudMode } from './auth/middleware.js';
import { ClickHouseAnalytics } from './analytics/clickhouse.js';
import { registerAnalyticsRoutes } from './analytics/routes.js';
import { AlertEngine } from './alerts/engine.js';
import { registerAlertRoutes } from './alerts/routes.js';
import { registerSecurityHeaders, registerRateLimiting } from './security.js';
import { registerExportRoutes } from './export/routes.js';
import { registerUptimeRoutes } from './uptime/report.js';
import {
  validate,
  CreateProjectBody,
  CreateMonitorBody,
  GetEventsQuery,
  GetIncidentsQuery,
  CreateChannelBody,
  ToggleChannelBody,
  WaitlistBody,
  BrowserErrorsBody,
  WebhookBody,
} from './validation.js';

const db = createDatabase();
const analytics = new ClickHouseAnalytics();

const fastify = Fastify({
  logger: true,
  bodyLimit: 1048576 * 5, // 5MB for webhooks
  trustProxy: true,       // trust X-Forwarded-For for rate limiting behind reverse proxy
});

// CORS — configurable via CORS_ORIGIN env var
// Examples: CORS_ORIGIN=https://app.scanwarp.dev
//           CORS_ORIGIN=https://app.scanwarp.dev,https://status.scanwarp.dev
//           (unset = allow all origins, suitable for self-hosted)
const corsOrigin = process.env.CORS_ORIGIN;
fastify.register(cors, {
  origin: corsOrigin
    ? corsOrigin.split(',').map((s) => s.trim())
    : true, // true = reflect request origin (allow all)
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'x-api-key',
    'x-scanwarp-project-id',
  ],
});

// Security headers + rate limiting
registerSecurityHeaders(fastify);
const rateLimiter = registerRateLimiting(fastify);

// Serve the dashboard SPA if the built files exist
const dashboardDir = path.join(__dirname, 'dashboard');
if (fs.existsSync(dashboardDir) && fs.existsSync(path.join(dashboardDir, 'index.html'))) {
  fastify.register(fastifyStatic, {
    root: dashboardDir,
    prefix: '/',
    // Don't interfere with API routes
    wildcard: false,
    // Set correct MIME types for JavaScript modules
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      } else if (filePath.endsWith('.ts') || filePath.endsWith('.tsx')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      } else if (filePath.endsWith('.css')) {
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
      }
    },
  });

  // SPA fallback: serve index.html for any non-API, non-file route
  fastify.setNotFoundHandler(async (_request, reply) => {
    reply.type('text/html');
    return fs.readFileSync(path.join(dashboardDir, 'index.html'), 'utf-8');
  });

  console.log('Dashboard enabled — serving from', dashboardDir);
}

// Serve the landing / marketing page at /landing
const landingPagePath = path.join(__dirname, '..', 'src', 'landing', 'index.html');
if (fs.existsSync(landingPagePath)) {
  fastify.get('/landing', async (_request, reply) => {
    reply.type('text/html');
    return fs.readFileSync(landingPagePath, 'utf-8');
  });
  console.log('Landing page enabled at /landing');
}

// Serve the public status page at /status (standalone HTML, no SPA required)
const statusPagePath = path.join(__dirname, '..', 'src', 'status', 'index.html');
if (fs.existsSync(statusPagePath)) {
  fastify.get('/status', async (_request, reply) => {
    reply.type('text/html');
    return fs.readFileSync(statusPagePath, 'utf-8');
  });
  console.log('Public status page enabled at /status');
}

// Serve browser monitoring script
fastify.get('/browser.js', async (_request, reply) => {
  // Look for the @scanwarp/browser package in node_modules
  const browserScriptPath = path.join(__dirname, '..', 'node_modules', '@scanwarp', 'browser', 'dist', 'index.min.js');

  if (fs.existsSync(browserScriptPath)) {
    reply.type('application/javascript');
    return fs.readFileSync(browserScriptPath, 'utf-8');
  }

  // Fallback: return a minimal error handler if package not found
  reply.type('application/javascript');
  return `console.warn('[ScanWarp] Browser monitoring script not found. Install @scanwarp/browser package.');`;
});

// Add raw body support for webhook signature verification
fastify.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
  try {
    const json = JSON.parse(body.toString());
    (req as { rawBody?: Buffer }).rawBody = body as Buffer;
    done(null, json);
  } catch (err) {
    done(err instanceof Error ? err : new Error(String(err)), undefined);
  }
});

// Initialize monitoring components
const monitorRunner = new MonitorRunner(db);
const anomalyDetector = new AnomalyDetector(db);
const incidentService = new IncidentService(db, process.env.ANTHROPIC_API_KEY);
const statusChecker = new StatusChecker(db);
const notificationManager = new NotificationManager(db);
const providerTracker = new ProviderStatusTracker();

// Wire provider tracker into incident service for outage correlation
incidentService.setProviderTracker(providerTracker);

// Wire anomaly detector into monitor runner for response time tracking
monitorRunner.setAnomalyDetector(anomalyDetector);

// Initialize alert rules engine
const alertEngine = new AlertEngine(db, notificationManager);

// Initialize optional integrations based on env vars
let supabasePoller: SupabasePoller | null = null;
if (process.env.SUPABASE_PROJECT_REF && process.env.SUPABASE_SERVICE_KEY) {
  supabasePoller = new SupabasePoller(
    db,
    process.env.SUPABASE_PROJECT_REF,
    process.env.SUPABASE_SERVICE_KEY
  );
  console.log('Supabase integration enabled');
} else {
  console.log('Supabase integration disabled (missing env vars)');
}

fastify.get('/health', async () => {
  return { status: 'ok', timestamp: new Date().toISOString() };
});

fastify.get('/provider-status', async () => {
  const statuses = providerTracker.getAll();
  const nonOperational = providerTracker.getNonOperational();

  return {
    providers: statuses.map((s) => ({
      provider: s.provider,
      displayName: s.displayName,
      status: s.status,
      description: s.description,
      lastCheckedAt: s.lastCheckedAt.toISOString(),
    })),
    hasIssues: nonOperational.length > 0,
    issueCount: nonOperational.length,
  };
});

// GET /api/stack — integration status for the Stack page
fastify.get('/api/stack', async (request) => {
  const { project_id } = request.query as { project_id?: string };

  const recentEvents = project_id
    ? await db.getRecentEventsBySource(project_id)
    : [];

  const sourceActivity: Record<string, { count: number; lastEventAt: string }> = {};
  for (const row of recentEvents) {
    sourceActivity[row.source] = { count: row.count, lastEventAt: row.last_event_at };
  }

  const providerStatuses = providerTracker.getAll();
  const providers: Record<string, { status: string; displayName: string }> = {};
  for (const p of providerStatuses) {
    providers[p.provider] = { status: p.status, displayName: p.displayName };
  }

  const configured: Record<string, boolean> = {
    stripe: !!process.env.STRIPE_WEBHOOK_SECRET,
    github: !!process.env.GITHUB_WEBHOOK_SECRET,
    supabase: !!(process.env.SUPABASE_PROJECT_REF && process.env.SUPABASE_SERVICE_KEY),
    vercel: true,
    otel: true,
    browser: true,
    monitor: true,
  };

  return { sourceActivity, configured, providers };
});

// GET /api/service-map — service graph from OTLP span data
fastify.get('/api/service-map', async (request) => {
  const { project_id } = request.query as { project_id: string };
  if (!project_id) return { nodes: [], edges: [] };

  const [nodes, edges] = await Promise.all([
    db.getServiceMapNodes(project_id),
    db.getServiceMapEdges(project_id),
  ]);

  return { nodes, edges };
});

// Register cloud platform routes (auth, billing, SSE)
registerAuthRoutes(fastify, db);
registerBillingRoutes(fastify, db);
registerSSERoutes(fastify, db);

if (isCloudMode()) {
  console.log('Cloud mode enabled (SUPABASE_URL configured)');
} else {
  console.log('Self-hosted mode (no auth)');
}

// Register provider webhooks
registerStripeWebhook(fastify, db, process.env.STRIPE_WEBHOOK_SECRET);
registerGitHubWebhook(fastify, db, process.env.GITHUB_WEBHOOK_SECRET);

// Register OTLP trace/metric ingest routes
registerOtlpRoutes(fastify, db, anomalyDetector, incidentService, analytics);

// Register ClickHouse analytics routes
registerAnalyticsRoutes(fastify, analytics);

// Register alert rules routes
registerAlertRoutes(fastify, db);

// Register data export routes (CSV/JSON)
registerExportRoutes(fastify, db);

// Register uptime report / SLA routes
registerUptimeRoutes(fastify, db);

// Project management endpoints
fastify.post('/projects', async (request, reply) => {
  const body = validate(CreateProjectBody, request.body, reply);
  if (!body) return;

  try {
    const result = await db.createProject(body.name);
    return { success: true, id: result.id };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to create project' };
  }
});

fastify.get('/projects', async (request) => {
  const { name } = request.query as { name?: string };
  const projects = await db.getProjects(name || undefined);
  return projects;
});

// Monitor management endpoints
fastify.post('/monitors', async (request, reply) => {
  const body = validate(CreateMonitorBody, request.body, reply);
  if (!body) return;

  try {
    const monitor = await db.createMonitor(body.project_id, body.url, body.check_interval_seconds);
    return { success: true, monitor };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to create monitor' };
  }
});

fastify.get('/monitors', async () => {
  const monitors = await db.getMonitors();
  return { monitors };
});

fastify.get<{ Params: { id: string } }>('/monitors/:id', async (request, reply) => {
  const { id } = request.params;
  const monitor = await db.getMonitorById(id);

  if (!monitor) {
    reply.code(404);
    return { error: 'Monitor not found' };
  }

  return { monitor };
});

// Monitor uptime history (for real uptime bars)
fastify.get<{ Params: { id: string } }>('/monitors/:id/uptime', async (request, reply) => {
  const { id } = request.params;
  const { days = 90 } = request.query as { days?: number };

  const monitor = await db.getMonitorById(id);
  if (!monitor) {
    reply.code(404);
    return { error: 'Monitor not found' };
  }

  const history = await db.getMonitorUptimeHistory(id, Number(days));
  return { monitor_id: id, days: Number(days), history };
});

// Events endpoints
fastify.get('/events', async (request, reply) => {
  const query = validate(GetEventsQuery, request.query, reply);
  if (!query) return;

  const events = await db.getEvents(query);
  return { events };
});

// Vercel log drain webhook endpoint
fastify.post<{ Body: VercelLogDrainPayload[] }>('/ingest/vercel', async (request, reply) => {
  const logs = Array.isArray(request.body) ? request.body : [request.body];

  try {
    let errorCount = 0;

    for (const log of logs) {
      // Send ALL log levels to ClickHouse analytics
      const logProjectId = log.deploymentId || log.source || 'unknown';
      analytics.insertLog({
        project_id: logProjectId,
        log_id: crypto.randomUUID(),
        level: log.level || 'info',
        source: 'vercel',
        service: log.source || 'unknown',
        message: log.message,
        fingerprint: computeFingerprint('vercel', log.level || 'info', log.message),
        trace_id: '',
        span_id: '',
        metadata: JSON.stringify(log),
        timestamp: new Date(log.timestamp),
      });

      // Only process error-level logs for events/incidents
      if (log.level === 'error') {
        // Find or create a project for this deployment
        const { id: projectId } = await db.getOrCreateProject(log.deploymentId || log.source);

        // Create event
        const eventRow = await db.createEvent({
          project_id: projectId,
          type: 'error',
          source: 'vercel',
          message: log.message,
          raw_data: log as unknown as Record<string, unknown>,
          severity: 'high',
        });

        // Dual-write to ClickHouse analytics
        analytics.insertEvent({
          project_id: projectId,
          event_id: eventRow.id,
          type: 'error',
          source: 'vercel',
          severity: 'high',
          message: log.message,
          raw_data: JSON.stringify(log),
          timestamp: new Date(),
        });

        // Track usage + broadcast to SSE
        await db.incrementEventCount(projectId);
        broadcastEvent(eventRow);

        // Evaluate alert rules
        alertEngine.evaluate(eventRow).catch((err) =>
          request.log.error({ err }, 'Alert evaluation failed'));

        // Run anomaly detection
        const event = {
          id: eventRow.id,
          project_id: eventRow.project_id,
          monitor_id: eventRow.monitor_id || undefined,
          type: eventRow.type as 'error',
          source: eventRow.source as 'vercel',
          message: eventRow.message,
          raw_data: eventRow.raw_data || undefined,
          severity: eventRow.severity as 'high',
          created_at: eventRow.created_at,
        };
        const anomalyResult = await anomalyDetector.analyzeEvent(event);

        if (anomalyResult.shouldDiagnose) {
          await anomalyDetector.markForDiagnosis(event.id, anomalyResult.reason || 'Anomaly detected');

          // Create incident with AI diagnosis
          try {
            await incidentService.createIncident([event.id]);
          } catch (err) {
            request.log.error({ err }, 'Failed to create incident');
          }
        }

        errorCount++;
      }
    }

    return {
      success: true,
      message: `Processed ${logs.length} logs, created ${errorCount} error events`,
    };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to process Vercel logs' };
  }
});

// Legacy webhook endpoint
fastify.post('/webhook', async (request, reply) => {
  const body = validate(WebhookBody, request.body, reply);
  if (!body) return;

  try {
    await db.insertWebhookEvent(body.event, body.service, body.data, body.timestamp);

    return { success: true, message: 'Webhook received' };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to process webhook' };
  }
});

// Incident management endpoints
fastify.get('/incidents', async (request, reply) => {
  const query = validate(GetIncidentsQuery, request.query, reply);
  if (!query) return;

  const incidents = await db.getIncidents(query);
  return { incidents };
});

fastify.get<{ Params: { id: string } }>('/incidents/:id', async (request, reply) => {
  const { id } = request.params;

  const incident = await incidentService.getIncident(id);

  if (!incident) {
    reply.code(404);
    return { error: 'Incident not found' };
  }

  // Also fetch the related events
  const events = await db.getEventsByIds(incident.events);

  return {
    incident,
    events,
  };
});

fastify.post<{ Params: { id: string } }>('/incidents/:id/resolve', async (request, reply) => {
  const { id } = request.params;

  try {
    await incidentService.resolveIncident(id);
    return { success: true, message: 'Incident resolved' };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to resolve incident' };
  }
});

// Notification channel management endpoints
fastify.post('/channels', async (request, reply) => {
  const body = validate(CreateChannelBody, request.body, reply);
  if (!body) return;

  try {
    const channel = await notificationManager.createChannel(
      body.project_id,
      body.type,
      body.webhook_url
    );
    return { success: true, channel };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to create channel' };
  }
});

fastify.get('/channels', async (request) => {
  const { project_id } = request.query as { project_id?: string };

  if (!project_id) {
    return { error: 'project_id is required' };
  }

  try {
    const channels = await notificationManager.getChannels(project_id);
    return { channels };
  } catch (error) {
    return { error: 'Failed to fetch channels' };
  }
});

fastify.delete<{ Params: { id: string } }>('/channels/:id', async (request, reply) => {
  const { id } = request.params;

  try {
    await notificationManager.deleteChannel(id);
    return { success: true, message: 'Channel deleted' };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to delete channel' };
  }
});

fastify.post<{ Params: { id: string } }>(
  '/channels/:id/toggle',
  async (request, reply) => {
    const { id } = request.params;
    const body = validate(ToggleChannelBody, request.body, reply);
    if (!body) return;

    try {
      await notificationManager.toggleChannel(id, body.enabled);
      return { success: true, message: `Channel ${body.enabled ? 'enabled' : 'disabled'}` };
    } catch (error) {
      request.log.error(error);
      reply.code(500);
      return { success: false, message: 'Failed to toggle channel' };
    }
  }
);

fastify.post<{ Params: { id: string } }>('/channels/:id/test', async (request, reply) => {
  const { id } = request.params;

  try {
    await notificationManager.testChannel(id);
    return { success: true, message: 'Test notification sent' };
  } catch (error) {
    request.log.error(error);
    reply.code(500);
    return { success: false, message: 'Failed to send test notification' };
  }
});

// ===== WAITLIST ENDPOINTS =====

// Submit email to waitlist
fastify.post('/waitlist', async (request, reply) => {
  const body = validate(WaitlistBody, request.body, reply);
  if (!body) return;

  try {
    await db.addToWaitlist(body.email);

    return { success: true, message: 'Added to waitlist' };
  } catch (err) {
    request.log.error({ err }, 'Failed to add to waitlist');
    return reply.code(500).send({ error: 'Failed to add to waitlist' });
  }
});

// Get all waitlist entries (admin only - requires API token)
fastify.get('/waitlist', async (request, reply) => {
  const token = request.headers.authorization?.replace('Bearer ', '');
  const apiToken = process.env.API_TOKEN;

  if (!apiToken || token !== apiToken) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }

  try {
    const entries = await db.getWaitlist();

    return {
      count: entries.length,
      entries: entries.map(e => ({
        id: e.id,
        email: e.email,
        created_at: e.created_at,
      })),
    };
  } catch (err) {
    request.log.error({ err }, 'Failed to fetch waitlist');
    return reply.code(500).send({ error: 'Failed to fetch waitlist' });
  }
});

// Browser error tracking endpoint
fastify.post('/api/browser-errors', async (request, reply) => {
  const projectId = (request.headers as Record<string, string>)['x-scanwarp-project-id'];

  if (!projectId) {
    return reply.code(400).send({ error: 'Missing x-scanwarp-project-id header' });
  }

  const body = validate(BrowserErrorsBody, request.body, reply);
  if (!body) return;

  const { errors } = body;

  try {
    let createdCount = 0;

    for (const error of errors) {
      // Create event for each browser error
      const eventRow = await db.createEvent({
        project_id: projectId,
        type: 'error',
        source: 'browser',
        message: `[${error.type}] ${error.message}`,
        raw_data: error as unknown as Record<string, unknown>,
        severity: error.type === 'blank_screen' || error.type === 'unhandled_error' ? 'high' : 'medium',
      });

      // Dual-write to ClickHouse analytics
      analytics.insertEvent({
        project_id: projectId,
        event_id: eventRow.id,
        type: 'error',
        source: 'browser',
        severity: error.type === 'blank_screen' || error.type === 'unhandled_error' ? 'high' : 'medium',
        message: eventRow.message,
        raw_data: JSON.stringify(error),
        timestamp: new Date(),
      });

      // Evaluate alert rules
      alertEngine.evaluate(eventRow).catch((err) =>
        request.log.error({ err }, 'Alert evaluation failed'));

      // Run anomaly detection
      const event = {
        id: eventRow.id,
        project_id: eventRow.project_id,
        monitor_id: eventRow.monitor_id || undefined,
        type: eventRow.type as 'error',
        source: eventRow.source as 'browser',
        message: eventRow.message,
        raw_data: eventRow.raw_data || undefined,
        severity: eventRow.severity as 'high' | 'medium',
        created_at: eventRow.created_at,
      };

      const anomalyResult = await anomalyDetector.analyzeEvent(event);

      if (anomalyResult.shouldDiagnose) {
        await anomalyDetector.markForDiagnosis(event.id, anomalyResult.reason || 'Browser error anomaly detected');

        // Create incident with AI diagnosis
        try {
          await incidentService.createIncident([event.id]);
        } catch (err) {
          request.log.error({ err }, 'Failed to create incident for browser error');
        }
      }

      createdCount++;
    }

    return {
      success: true,
      message: `Processed ${errors.length} browser errors`,
      created: createdCount,
    };
  } catch (error) {
    request.log.error(error);
    return reply.code(500).send({ success: false, message: 'Failed to process browser errors' });
  }
});

// Initialize retention worker
const retentionWorker = new RetentionWorker(db);

const start = async () => {
  try {
    // Initialize ClickHouse analytics (no-op if CLICKHOUSE_URL not set)
    await analytics.init();

    const port = parseInt(process.env.PORT || '3000');
    await fastify.listen({ port, host: '0.0.0.0' });

    // Start the monitoring engine
    await monitorRunner.start();

    // Start the provider status checker (DB-backed)
    await statusChecker.start();

    // Start the in-memory provider status tracker (for incident correlation)
    await providerTracker.start();

    // Start data retention worker
    await retentionWorker.start();

    // Start optional integrations
    if (supabasePoller) {
      await supabasePoller.start();
    }

    console.log(`Server listening on port ${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await monitorRunner.stop();
  await statusChecker.stop();
  await providerTracker.stop();
  await retentionWorker.stop();
  notificationManager.stop();
  rateLimiter.stop();
  if (supabasePoller) {
    await supabasePoller.stop();
  }
  await analytics.flush();
  await analytics.close();
  await fastify.close();
  await db.close();
  process.exit(0);
});

start();
