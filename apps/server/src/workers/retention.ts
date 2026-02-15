/**
 * Data retention worker.
 * Runs daily to prune events/spans older than the org's retention period.
 * Free: 24hr, Pro: 30 days, Team: 90 days
 */

import type { Database } from '../db/index.js';

export class RetentionWorker {
  private db: Database;
  private timer: NodeJS.Timeout | null = null;

  constructor(db: Database) {
    this.db = db;
  }

  async start() {
    // Run once on startup, then every hour
    await this.run();
    this.timer = setInterval(() => this.run(), 60 * 60 * 1000);
    console.log('Retention worker started (runs every hour)');
  }

  async stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async run() {
    try {
      const projects = await this.db.getProjects();

      for (const project of projects) {
        // Get the org's retention period
        let retentionDays = 1; // default for self-hosted/free
        if (project.organization_id) {
          const org = await this.db.getOrganization(project.organization_id);
          if (org) {
            retentionDays = org.retention_days;
          }
        }

        const eventsDeleted = await this.db.deleteEventsOlderThan(project.id, retentionDays);
        const spansDeleted = await this.db.deleteSpansOlderThan(project.id, retentionDays);

        if (eventsDeleted > 0 || spansDeleted > 0) {
          console.log(`Retention: project=${project.id} deleted ${eventsDeleted} events, ${spansDeleted} spans (retention=${retentionDays}d)`);
        }
      }
    } catch (err) {
      console.error('Retention worker error:', err);
    }
  }
}
