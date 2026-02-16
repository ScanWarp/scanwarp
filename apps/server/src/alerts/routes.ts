/**
 * Alert rules REST API.
 *
 * CRUD endpoints for managing alert rules and viewing alert history.
 */

import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/index.js';
import {
  validate,
  CreateAlertRuleBody,
  UpdateAlertRuleBody,
  GetAlertHistoryQuery,
} from '../validation.js';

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
  fastify.post('/alerts/rules', async (request, reply) => {
    const body = validate(CreateAlertRuleBody, request.body, reply);
    if (!body) return;

    try {
      const rule = await db.createAlertRule({
        project_id: body.project_id,
        name: body.name,
        condition_type: body.condition_type,
        threshold_count: body.threshold_count ?? null,
        threshold_window_minutes: body.threshold_window_minutes ?? null,
        pattern: body.pattern ?? null,
        source_filter: body.source_filter ?? null,
        severity_filter: body.severity_filter ?? null,
        cooldown_minutes: body.cooldown_minutes,
      });
      return { success: true, rule };
    } catch (error) {
      request.log.error(error);
      reply.code(500);
      return { success: false, message: 'Failed to create alert rule' };
    }
  });

  // Update an alert rule
  fastify.put<{ Params: { id: string } }>('/alerts/rules/:id', async (request, reply) => {
    const body = validate(UpdateAlertRuleBody, request.body, reply);
    if (!body) return;

    try {
      await db.updateAlertRule(request.params.id, body);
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
  fastify.post<{ Params: { id: string } }>(
    '/alerts/rules/:id/toggle',
    async (request, reply) => {
      const body = validate(UpdateAlertRuleBody, request.body, reply);
      if (!body) return;

      try {
        await db.updateAlertRule(request.params.id, { enabled: body.enabled });
        return { success: true };
      } catch (error) {
        request.log.error(error);
        reply.code(500);
        return { success: false, message: 'Failed to toggle alert rule' };
      }
    },
  );

  // Get alert firing history for a project
  fastify.get('/alerts/history', async (request, reply) => {
    const query = validate(GetAlertHistoryQuery, request.query, reply);
    if (!query) return;

    if (!query.project_id) return { history: [] };

    const history = await db.getAlertHistory(query.project_id, query.limit);
    return { history };
  });
}
