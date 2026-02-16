/**
 * Authentication middleware for Fastify.
 *
 * Two modes:
 * 1. Cloud mode (SUPABASE_URL set): JWT verification via Supabase Auth
 * 2. Self-hosted mode (no SUPABASE_URL): No auth, backward compatible
 *
 * Two auth strategies:
 * - Bearer token (JWT): For dashboard/API requests from authenticated users
 * - API key (x-api-key header): For ingest endpoints from user apps
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database, UserRow, OrganizationRow, ProjectRow } from '../db/index.js';

// Extend FastifyRequest with auth context
declare module 'fastify' {
  interface FastifyRequest {
    user?: UserRow;
    organization?: OrganizationRow;
    project?: ProjectRow;
    authMode: 'cloud' | 'self-hosted';
  }
}

let supabase: SupabaseClient | null = null;

export function isCloudMode(): boolean {
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!isCloudMode()) return null;

  if (!supabase) {
    supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return supabase;
}

export function getSupabaseAnonClient(): SupabaseClient | null {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) return null;
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
}

/**
 * JWT auth middleware — verifies Supabase JWT and loads user + org context.
 * In self-hosted mode, this is a no-op (passes through).
 */
export function requireAuth(db: Database) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    if (!isCloudMode()) {
      request.authMode = 'self-hosted';
      return;
    }

    request.authMode = 'cloud';

    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Missing or invalid Authorization header' });
    }

    const token = authHeader.slice(7);
    const client = getSupabaseClient();
    if (!client) {
      return reply.code(500).send({ error: 'Auth not configured' });
    }

    const { data: { user: authUser }, error } = await client.auth.getUser(token);
    if (error || !authUser) {
      return reply.code(401).send({ error: 'Invalid or expired token' });
    }

    // Load user from our DB
    const user = await db.getUser(authUser.id);
    if (!user) {
      return reply.code(401).send({ error: 'User not found. Complete signup first.' });
    }

    request.user = user;

    // Load organization
    if (user.organization_id) {
      const org = await db.getOrganization(user.organization_id);
      if (org) {
        request.organization = org;
      }
    }
  };
}

/**
 * API key auth middleware — authenticates ingest requests via x-api-key header.
 * Loads the associated project into request context.
 * In self-hosted mode, falls back to x-scanwarp-project-id header (existing behavior).
 */
export function requireApiKey(db: Database) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    if (!isCloudMode()) {
      request.authMode = 'self-hosted';
      return;
    }

    request.authMode = 'cloud';

    const apiKey = (request.headers as Record<string, string>)['x-api-key'];
    if (!apiKey) {
      return reply.code(401).send({ error: 'Missing x-api-key header' });
    }

    const project = await db.getProjectByApiKey(apiKey);
    if (!project) {
      return reply.code(401).send({ error: 'Invalid API key' });
    }

    request.project = project;

    // Load org for limit checking
    if (project.organization_id) {
      const org = await db.getOrganization(project.organization_id);
      if (org) {
        request.organization = org;
      }
    }
  };
}

/**
 * Ensures the authenticated user has access to the given project.
 * The project must belong to the user's organization.
 */
export function requireProjectAccess(db: Database) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    if (!isCloudMode()) {
      request.authMode = 'self-hosted';
      return;
    }

    // Project ID can come from query, params, or body
    const query = request.query as Record<string, string>;
    const params = request.params as Record<string, string>;
    const body = request.body as Record<string, string> | null;
    const projectId = query?.project_id || params?.project_id || body?.project_id;

    if (!projectId || !request.organization) {
      return; // Let the route handler deal with missing project_id
    }

    const projects = await db.getProjectsByOrganization(request.organization.id);
    const hasAccess = projects.some(p => p.id === projectId);

    if (!hasAccess) {
      return reply.code(403).send({ error: 'Access denied to this project' });
    }
  };
}

/**
 * Rate-limits event ingestion based on the org's plan limits.
 * Returns 429 if the daily limit is exceeded.
 */
export function enforceEventLimit(db: Database) {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    if (!isCloudMode() || !request.organization || !request.project) {
      return;
    }

    const usage = await db.getDailyUsage(request.project.id);
    const currentCount = usage?.event_count || 0;
    const limit = request.organization.max_events_per_day;

    if (currentCount >= limit) {
      return reply.code(429).send({
        error: 'Daily event limit reached',
        limit,
        current: currentCount,
        plan: request.organization.plan,
        upgrade_url: '/dashboard/settings',
      });
    }
  };
}
