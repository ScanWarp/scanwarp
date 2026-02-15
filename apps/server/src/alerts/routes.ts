/**
 * Alert rules REST API.
 *
 * CRUD endpoints for managing alert rules and viewing alert history.
 */

import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/index.js';

export function registerAlertRoutes(fastify: FastifyInstance, db: Database) {
  // List all alert rules for a project
  fastify.get('/alerts/rules', async (request) => {
    const { project_id } = request.query as { project_id?: string };
    if (!project_id) return { rules: [] };

    const rules = await db.getAlertRules(project_id);
    return { rules };
  });

  // Get a single alert rule
  fastify.get<{ Params: { id: string } }>('/alerts/rules/:id', async (request, reply) => {
    const rule = await db.getAlertRuleById(request.params.id);
    if (!rule) {
      reply.code(404);
      return { error: 'Alert rule not found' };
    }
    return { rule };
  });

  // Create a new alert rule
  fastify.post<{
    Body: {
      project_id: string;
      name: string;
      condition_type: 'threshold' | 'pattern' | 'any_error';
      threshold_count?: number;
      threshold_window_minutes?: number;
      pattern?: string;
      source_filter?: string;
      severity_filter?: string;
      cooldown_minutes?: number;
    };
  }>('/alerts/rules', async (request, reply) => {
    const {
      project_id,
      name,
      condition_type,
      threshold_count,
      threshold_window_minutes,
      pattern,
      source_filter,
      severity_filter,
      cooldown_minutes = 15,
    } = request.body;

    if (!project_id || !name || !condition_type) {
      reply.code(400);
      return { error: 'project_id, name, and condition_type are required' };
    }

    try {
      const rule = await db.createAlertRule({
        project_id,
        name,
        condition_type,
        threshold_count: threshold_count ?? null,
        threshold_window_minutes: threshold_window_minutes ?? null,
        pattern: pattern ?? null,
        source_filter: source_filter ?? null,
        severity_filter: severity_filter ?? null,
        cooldown_minutes,
      });
      return { success: true, rule };
    } catch (error) {
      request.log.error(error);
      reply.code(500);
      return { success: false, message: 'Failed to create alert rule' };
    }
  });

  // Update an alert rule
  fastify.put<{
    Params: { id: string };
    Body: {
      name?: string;
      enabled?: boolean;
      condition_type?: string;
      threshold_count?: number | null;
      threshold_window_minutes?: number | null;
      pattern?: string | null;
      source_filter?: string | null;
      severity_filter?: string | null;
      cooldown_minutes?: number;
    };
  }>('/alerts/rules/:id', async (request, reply) => {
    try {
      await db.updateAlertRule(request.params.id, request.body);
      const updated = await db.getAlertRuleById(request.params.id);
      return { success: true, rule: updated };
    } catch (error) {
      request.log.error(error);
      reply.code(500);
      return { success: false, message: 'Failed to update alert rule' };
    }
  });

  // Delete an alert rule
  fastify.delete<{ Params: { id: string } }>('/alerts/rules/:id', async (request, reply) => {
    try {
      await db.deleteAlertRule(request.params.id);
      return { success: true };
    } catch (error) {
      request.log.error(error);
      reply.code(500);
      return { success: false, message: 'Failed to delete alert rule' };
    }
  });

  // Toggle an alert rule on/off
  fastify.post<{ Params: { id: string }; Body: { enabled: boolean } }>(
    '/alerts/rules/:id/toggle',
    async (request, reply) => {
      try {
        await db.updateAlertRule(request.params.id, { enabled: request.body.enabled });
        return { success: true };
      } catch (error) {
        request.log.error(error);
        reply.code(500);
        return { success: false, message: 'Failed to toggle alert rule' };
      }
    },
  );

  // Get alert firing history for a project
  fastify.get('/alerts/history', async (request) => {
    const { project_id, limit = '50' } = request.query as { project_id?: string; limit?: string };
    if (!project_id) return { history: [] };

    const history = await db.getAlertHistory(project_id, parseInt(limit));
    return { history };
  });
}
