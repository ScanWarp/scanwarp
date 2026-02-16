/**
 * Auth & organization management routes.
 * Only active in cloud mode (SUPABASE_URL set).
 */

import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/index.js';
import { PLAN_LIMITS } from '../db/index.js';
import { requireAuth, isCloudMode, getSupabaseClient } from './middleware.js';

export function registerAuthRoutes(fastify: FastifyInstance, db: Database) {
  if (!isCloudMode()) {
    console.log('Auth routes disabled (self-hosted mode)');
    return;
  }

  // POST /auth/signup — create user + org after Supabase Auth signup
  // Called by the dashboard after Supabase Auth returns a session
  fastify.post<{
    Body: { access_token: string; email: string; name?: string };
  }>('/auth/signup', async (request, reply) => {
    const { access_token, email, name } = request.body;

    const client = getSupabaseClient();
    if (!client) {
      return reply.code(500).send({ error: 'Auth not configured' });
    }

    // Verify the token
    const { data: { user: authUser }, error } = await client.auth.getUser(access_token);
    if (error || !authUser) {
      return reply.code(401).send({ error: 'Invalid token' });
    }

    // Check if user already exists
    const existingUser = await db.getUser(authUser.id);
    if (existingUser) {
      // Already signed up, return existing data
      const org = existingUser.organization_id
        ? await db.getOrganization(existingUser.organization_id)
        : null;
      return {
        user: existingUser,
        organization: org,
      };
    }

    // Create organization
    const orgName = name || email.split('@')[0] + "'s team";
    const org = await db.createOrganization({
      name: orgName,
      owner_user_id: authUser.id,
      plan: 'free',
    });

    // Create user
    const user = await db.createUser({
      id: authUser.id,
      email: authUser.email || email,
      organization_id: org.id,
      role: 'owner',
    });

    return {
      user,
      organization: org,
    };
  });

  // GET /auth/me — get current user + org
  fastify.get('/auth/me', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.user) {
      return reply.code(401).send({ error: 'Not authenticated' });
    }

    return {
      user: request.user,
      organization: request.organization,
    };
  });

  // POST /projects — create a new project (cloud mode: requires auth)
  fastify.post<{
    Body: { name: string; url?: string; description?: string };
  }>('/api/projects', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.organization) {
      return reply.code(400).send({ error: 'No organization found' });
    }

    // Check project limit
    const projects = await db.getProjectsByOrganization(request.organization.id);
    if (projects.length >= request.organization.max_projects) {
      return reply.code(403).send({
        error: 'Project limit reached',
        limit: request.organization.max_projects,
        plan: request.organization.plan,
      });
    }

    const result = await db.createProject(request.body.name, request.organization.id);

    return {
      success: true,
      project: {
        id: result.id,
        api_key: result.api_key,
        name: request.body.name,
      },
    };
  });

  // GET /api/projects — list projects for current user's org
  fastify.get('/api/projects', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.organization) {
      return reply.code(400).send({ error: 'No organization found' });
    }

    const projects = await db.getProjectsByOrganization(request.organization.id);
    return { projects };
  });

  // POST /api/projects/:id/regenerate-key — regenerate API key
  fastify.post<{ Params: { id: string } }>('/api/projects/:id/regenerate-key', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.organization) {
      return reply.code(400).send({ error: 'No organization found' });
    }

    const projects = await db.getProjectsByOrganization(request.organization.id);
    if (!projects.some(p => p.id === request.params.id)) {
      return reply.code(403).send({ error: 'Access denied' });
    }

    const newKey = await db.regenerateApiKey(request.params.id);
    return { success: true, api_key: newKey };
  });

  // GET /api/usage — get usage for current project
  fastify.get<{ Querystring: { project_id: string } }>('/api/usage', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    const { project_id } = request.query;
    if (!project_id || !request.organization) {
      return reply.code(400).send({ error: 'project_id required' });
    }

    const usage = await db.getDailyUsage(project_id);
    const limits = PLAN_LIMITS[request.organization.plan];

    return {
      events: {
        used: usage?.event_count || 0,
        limit: request.organization.max_events_per_day,
        percent: Math.round(((usage?.event_count || 0) / request.organization.max_events_per_day) * 100),
      },
      spans: {
        used: usage?.span_count || 0,
      },
      plan: request.organization.plan,
      retention_days: request.organization.retention_days,
      check_interval: limits.check_interval_seconds,
    };
  });

  // GET /api/organization — get current org details
  fastify.get('/api/organization', {
    preHandler: requireAuth(db),
  }, async (request, reply) => {
    if (!request.organization) {
      return reply.code(400).send({ error: 'No organization found' });
    }

    const members = await db.getOrganizationMembers(request.organization.id);
    const projects = await db.getProjectsByOrganization(request.organization.id);

    return {
      organization: request.organization,
      members,
      project_count: projects.length,
    };
  });
}
