/**
 * Alert Rules Engine.
 *
 * Evaluates user-defined alert rules against incoming events and triggers
 * notifications when conditions are met. Rules support:
 *
 * - Threshold-based: trigger when error count exceeds N in a time window
 * - Pattern-based: trigger on specific error message patterns
 * - Source-based: filter by event source (vercel, otel, browser, etc.)
 * - Severity-based: filter by severity level
 *
 * Rules are stored in the DB and evaluated in real-time as events arrive.
 */

import type { Database, EventRow } from '../db/index.js';
import type { NotificationManager } from '../notifications/manager.js';
import type { Incident } from '@scanwarp/core';

export interface AlertRule {
  id: string;
  project_id: string;
  name: string;
  enabled: boolean;
  // Conditions
  condition_type: 'threshold' | 'pattern' | 'any_error';
  threshold_count: number | null;      // e.g. 5 errors
  threshold_window_minutes: number | null; // e.g. in last 10 minutes
  pattern: string | null;              // regex or substring match
  source_filter: string | null;        // e.g. 'vercel', 'browser'
  severity_filter: string | null;      // e.g. 'critical', 'high'
  // Notification
  cooldown_minutes: number;            // don't re-fire within this window
  last_triggered_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface AlertRuleRow {
  id: string;
  project_id: string;
  name: string;
  enabled: number;
  condition_type: string;
  threshold_count: number | null;
  threshold_window_minutes: number | null;
  pattern: string | null;
  source_filter: string | null;
  severity_filter: string | null;
  cooldown_minutes: number;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

export class AlertEngine {
  constructor(
    private db: Database,
    private notificationManager: NotificationManager,
  ) {}

  /**
   * Evaluate all enabled rules for a project against a new event.
   * Called from the event ingestion pipeline.
   */
  async evaluate(event: EventRow): Promise<void> {
    const rules = await this.db.getAlertRules(event.project_id);

    for (const ruleRow of rules) {
      if (!ruleRow.enabled) continue;

      const rule = this.fromRow(ruleRow);

      // Check cooldown
      if (rule.last_triggered_at && rule.cooldown_minutes > 0) {
        const cooldownMs = rule.cooldown_minutes * 60 * 1000;
        const timeSince = Date.now() - rule.last_triggered_at.getTime();
        if (timeSince < cooldownMs) continue;
      }

      const matches = await this.matchesRule(rule, event);
      if (matches) {
        await this.fireRule(rule, event);
      }
    }
  }

  private async matchesRule(rule: AlertRule, event: EventRow): Promise<boolean> {
    // Source filter
    if (rule.source_filter && event.source !== rule.source_filter) {
      return false;
    }

    // Severity filter
    if (rule.severity_filter && event.severity !== rule.severity_filter) {
      return false;
    }

    switch (rule.condition_type) {
      case 'any_error':
        return event.type === 'error' || event.type === 'trace_error';

      case 'pattern':
        if (!rule.pattern) return false;
        try {
          const regex = new RegExp(rule.pattern, 'i');
          return regex.test(event.message);
        } catch {
          // If regex is invalid, try substring match
          return event.message.toLowerCase().includes(rule.pattern.toLowerCase());
        }

      case 'threshold': {
        if (!rule.threshold_count || !rule.threshold_window_minutes) return false;
        const count = await this.db.getRecentEventCountForProject(
          event.project_id,
          rule.threshold_window_minutes,
          rule.source_filter || undefined,
          rule.severity_filter || undefined,
        );
        return count >= rule.threshold_count;
      }

      default:
        return false;
    }
  }

  private async fireRule(rule: AlertRule, event: EventRow): Promise<void> {
    // Update last triggered timestamp
    await this.db.updateAlertRuleTriggered(rule.id);

    // Log the alert firing
    await this.db.logAlertFiring(rule.id, event.id);

    // Create a synthetic incident-like notification
    const alertIncident: Incident = {
      id: `alert-${rule.id}-${Date.now()}`,
      project_id: rule.project_id,
      events: [event.id],
      status: 'open',
      severity: (['critical', 'warning', 'info'].includes(event.severity) ? event.severity : 'warning') as 'critical' | 'warning' | 'info',
      diagnosis_text: `Alert rule "${rule.name}" triggered: ${event.message}`,
      diagnosis_fix: this.generateFixHint(rule, event),
      fix_prompt: `Alert rule "${rule.name}" was triggered. Investigate the recent ${rule.source_filter || 'all'} events.`,
      created_at: new Date(),
    };

    await this.notificationManager.notify(alertIncident);

    console.log(`Alert rule "${rule.name}" fired for project ${rule.project_id}`);
  }

  private generateFixHint(rule: AlertRule, event: EventRow): string {
    switch (rule.condition_type) {
      case 'threshold':
        return `Error count exceeded ${rule.threshold_count} in the last ${rule.threshold_window_minutes} minutes. Check ${rule.source_filter || 'all sources'} for recurring issues.`;
      case 'pattern':
        return `Error matching pattern "${rule.pattern}" detected: ${event.message}`;
      case 'any_error':
        return `New error detected from ${event.source}: ${event.message}`;
      default:
        return `Check the event details for more information.`;
    }
  }

  private fromRow(row: AlertRuleRow): AlertRule {
    return {
      id: row.id,
      project_id: row.project_id,
      name: row.name,
      enabled: !!row.enabled,
      condition_type: row.condition_type as AlertRule['condition_type'],
      threshold_count: row.threshold_count,
      threshold_window_minutes: row.threshold_window_minutes,
      pattern: row.pattern,
      source_filter: row.source_filter,
      severity_filter: row.severity_filter,
      cooldown_minutes: row.cooldown_minutes,
      last_triggered_at: row.last_triggered_at ? new Date(row.last_triggered_at) : null,
      created_at: new Date(row.created_at),
      updated_at: new Date(row.updated_at),
    };
  }
}
