/**
 * Zod validation schemas for all API endpoints.
 *
 * Centralised so that schemas can be shared between server routes,
 * tests, and (eventually) auto-generated OpenAPI docs.
 */

import { z } from 'zod';

// ── Primitives ──

const uuid = z.string().min(1).max(200);
const safeString = z.string().min(1).max(2000);
const email = z.string().email();
const url = z.string().url().max(2048);
const webhookUrl = z.string().min(1).max(2048);
const positiveInt = z.number().int().positive();

// ── Projects ──

export const CreateProjectBody = z.object({
  name: safeString,
});

export const GetProjectsQuery = z.object({
  name: z.string().max(200).optional(),
});

// ── Monitors ──

export const CreateMonitorBody = z.object({
  project_id: uuid,
  url: url,
  check_interval_seconds: z.number().int().min(10).max(86400).default(60),
});

// ── Events ──

export const GetEventsQuery = z.object({
  monitor_id: uuid.optional(),
  project_id: uuid.optional(),
  type: z.string().max(50).optional(),
  source: z.string().max(50).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});

// ── Incidents ──

export const GetIncidentsQuery = z.object({
  project_id: uuid.optional(),
  status: z.string().max(50).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

// ── Notification Channels ──

export const CreateChannelBody = z.object({
  project_id: uuid,
  type: z.enum(['discord', 'slack', 'email']),
  webhook_url: webhookUrl,
});

export const ToggleChannelBody = z.object({
  enabled: z.boolean(),
});

// ── Waitlist ──

export const WaitlistBody = z.object({
  email: email,
});

// ── Browser Errors ──

const BrowserError = z.object({
  type: safeString,
  message: safeString,
  stack: z.string().max(10_000).optional(),
  timestamp: z.number(),
  url: z.string().max(2048),
  userAgent: z.string().max(1000),
  filename: z.string().max(2048).optional(),
  lineno: z.number().int().optional(),
  colno: z.number().int().optional(),
  sessionId: z.string().max(200),
});

export const BrowserErrorsBody = z.object({
  errors: z.array(BrowserError).min(1).max(100),
});

// ── Alert Rules ──

export const CreateAlertRuleBody = z.object({
  project_id: uuid,
  name: safeString,
  condition_type: z.enum(['threshold', 'pattern', 'any_error']),
  threshold_count: positiveInt.optional(),
  threshold_window_minutes: positiveInt.optional(),
  pattern: z.string().max(2000).optional(),
  source_filter: z.string().max(100).optional(),
  severity_filter: z.string().max(100).optional(),
  cooldown_minutes: z.number().int().min(1).max(1440).default(15),
});

export const UpdateAlertRuleBody = z.object({
  name: safeString.optional(),
  enabled: z.boolean().optional(),
  condition_type: z.enum(['threshold', 'pattern', 'any_error']).optional(),
  threshold_count: positiveInt.nullable().optional(),
  threshold_window_minutes: positiveInt.nullable().optional(),
  pattern: z.string().max(2000).nullable().optional(),
  source_filter: z.string().max(100).nullable().optional(),
  severity_filter: z.string().max(100).nullable().optional(),
  cooldown_minutes: z.number().int().min(1).max(1440).optional(),
});

export const GetAlertHistoryQuery = z.object({
  project_id: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

// ── Auth (Cloud mode) ──

export const AuthSignupBody = z.object({
  access_token: z.string().min(1),
  email: email,
  name: z.string().max(200).optional(),
});

export const CreateCloudProjectBody = z.object({
  name: safeString,
  url: z.string().max(2048).optional(),
  description: z.string().max(5000).optional(),
});

// ── Legacy Webhook ──

export const WebhookBody = z.object({
  event: safeString,
  service: safeString,
  data: z.unknown(),
  timestamp: z.string(),
});

// ── Helper: parse or 400 ──

import type { FastifyReply } from 'fastify';

/**
 * Validate input against a Zod schema. Returns parsed data on success,
 * or sends a 400 response with structured errors and returns null.
 */
export function validate<T>(
  schema: z.ZodType<T>,
  data: unknown,
  reply: FastifyReply,
): T | null {
  const result = schema.safeParse(data);
  if (result.success) {
    return result.data;
  }

  reply.code(400).send({
    error: 'Validation failed',
    issues: result.error.issues.map((i) => ({
      path: i.path.map(String).join('.'),
      message: i.message,
    })),
  });
  return null;
}
