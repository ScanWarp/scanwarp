import type { Database } from '../db/index.js';
import type { Incident } from '@scanwarp/core';
import {
  createChannel,
  createResolutionChannel,
  type NotificationChannel,
  type NotificationPayload,
} from './channels.js';

// ── Delayed notification queue entry ──

interface DelayedEntry {
  incident: Incident;
  providerContext?: { isProviderIssue: boolean; affectedProviders: string[] };
  scheduledAt: number;
}

// ── Digest bucket ──

interface DigestBucket {
  projectId: string;
  incidents: Incident[];
  lastAddedAt: number;
}

export class NotificationManager {
  // Delayed warnings: wait 5 minutes to see if they resolve
  private delayedQueue: Map<string, DelayedEntry> = new Map();
  private delayCheckInterval: ReturnType<typeof setInterval> | null = null;
  private readonly DELAY_MS = 5 * 60_000; // 5 minutes

  // Digest: batch info-level incidents per project, flush every 15 minutes
  private digestBuckets: Map<string, DigestBucket> = new Map();
  private digestInterval: ReturnType<typeof setInterval> | null = null;
  private readonly DIGEST_INTERVAL_MS = 15 * 60_000; // 15 minutes

  constructor(private db: Database) {
    // Start the delayed-check loop (every 30 seconds)
    this.delayCheckInterval = setInterval(() => this.processDelayedQueue(), 30_000);

    // Start digest flush loop (every 15 minutes)
    this.digestInterval = setInterval(() => this.flushDigests(), this.DIGEST_INTERVAL_MS);
  }

  stop(): void {
    if (this.delayCheckInterval) clearInterval(this.delayCheckInterval);
    if (this.digestInterval) clearInterval(this.digestInterval);
  }

  async notify(
    incident: Incident,
    providerContext?: { isProviderIssue: boolean; affectedProviders: string[] }
  ): Promise<void> {
    // Get enabled channels for this project
    const rows = await this.db.getEnabledChannels(incident.project_id);
    const channels: NotificationChannel[] = rows.map((r) => ({
      id: r.id,
      project_id: r.project_id,
      type: r.type as 'discord' | 'slack' | 'email',
      webhook_url: r.webhook_url,
      enabled: r.enabled,
      created_at: r.created_at,
    }));

    if (channels.length === 0) {
      return;
    }

    // Route by severity
    const action = this.classifyNotification(incident.severity);

    if (action === 'delay') {
      // Queue it — will fire in 5 minutes if still open
      this.delayedQueue.set(incident.id, {
        incident,
        providerContext,
        scheduledAt: Date.now() + this.DELAY_MS,
      });
      console.log(
        `Delaying warning notification for incident ${incident.id} (5 min window)`
      );
      return;
    }

    if (action === 'digest') {
      // Add to digest bucket for this project
      const bucket = this.digestBuckets.get(incident.project_id) || {
        projectId: incident.project_id,
        incidents: [],
        lastAddedAt: Date.now(),
      };
      bucket.incidents.push(incident);
      bucket.lastAddedAt = Date.now();
      this.digestBuckets.set(incident.project_id, bucket);
      console.log(
        `Buffered info incident ${incident.id} into digest (${bucket.incidents.length} pending)`
      );
      return;
    }

    // action === 'immediate' — send now
    await this.sendToChannels(incident, channels, providerContext);
  }

  async notifyResolution(incident: Incident): Promise<void> {
    // If a delayed warning was waiting, cancel it
    if (this.delayedQueue.has(incident.id)) {
      this.delayedQueue.delete(incident.id);
      console.log(`Cancelled delayed notification for resolved incident ${incident.id}`);
      return; // No need to notify resolution if we never notified about it
    }

    // Get enabled channels for this project
    const rows = await this.db.getEnabledChannels(incident.project_id);
    const channels: NotificationChannel[] = rows.map((r) => ({
      id: r.id,
      project_id: r.project_id,
      type: r.type as 'discord' | 'slack' | 'email',
      webhook_url: r.webhook_url,
      enabled: r.enabled,
      created_at: r.created_at,
    }));

    if (channels.length === 0) {
      return;
    }

    const payload: NotificationPayload = {
      incident,
    };

    // Send resolution notification to all channels (with retry)
    for (const channel of channels) {
      try {
        const resolutionChannel = createResolutionChannel(channel);
        await resolutionChannel.sendWithRetry(payload);

        console.log(
          `Sent resolution notification to ${channel.type} channel ${channel.id}`
        );
      } catch (error) {
        console.error(
          `Failed to send resolution notification to channel ${channel.id} (after retries):`,
          error
        );
      }
    }
  }

  // ── Delayed Queue Processor ──

  private async processDelayedQueue(): Promise<void> {
    const now = Date.now();

    for (const [incidentId, entry] of this.delayedQueue) {
      if (now < entry.scheduledAt) continue;

      // Time's up — check if incident is still open
      this.delayedQueue.delete(incidentId);

      try {
        const current = await this.db.getIncident(incidentId);
        if (!current || current.status === 'resolved') {
          console.log(
            `Delayed incident ${incidentId} already resolved — skipping notification`
          );
          continue;
        }

        // Still open after delay — send it
        const rows = await this.db.getEnabledChannels(entry.incident.project_id);
        const channels: NotificationChannel[] = rows.map((r) => ({
          id: r.id,
          project_id: r.project_id,
          type: r.type as 'discord' | 'slack' | 'email',
          webhook_url: r.webhook_url,
          enabled: r.enabled,
          created_at: r.created_at,
        }));

        if (channels.length > 0) {
          console.log(`Sending delayed warning notification for incident ${incidentId}`);
          await this.sendToChannels(entry.incident, channels, entry.providerContext);
        }
      } catch (error) {
        console.error(`Error processing delayed notification for ${incidentId}:`, error);
      }
    }
  }

  // ── Digest Flusher ──

  private async flushDigests(): Promise<void> {
    for (const [projectId, bucket] of this.digestBuckets) {
      if (bucket.incidents.length === 0) continue;

      this.digestBuckets.delete(projectId);

      try {
        const rows = await this.db.getEnabledChannels(projectId);
        const channels: NotificationChannel[] = rows.map((r) => ({
          id: r.id,
          project_id: r.project_id,
          type: r.type as 'discord' | 'slack' | 'email',
          webhook_url: r.webhook_url,
          enabled: r.enabled,
          created_at: r.created_at,
        }));

        if (channels.length === 0) continue;

        // Build a digest "incident" summarizing all buffered info incidents
        const digestIncident: Incident = {
          id: `digest-${projectId}-${Date.now()}`,
          project_id: projectId,
          events: bucket.incidents.flatMap((i) => i.events).slice(0, 20),
          status: 'open',
          severity: 'info',
          diagnosis_text: `Digest: ${bucket.incidents.length} info-level incident(s) in the last 15 minutes.\n\n` +
            bucket.incidents
              .slice(0, 10)
              .map((i, idx) => `${idx + 1}. ${i.diagnosis_text || 'No diagnosis'}`)
              .join('\n'),
          diagnosis_fix: bucket.incidents.length === 1
            ? bucket.incidents[0].diagnosis_fix
            : `Review ${bucket.incidents.length} incidents in the ScanWarp dashboard.`,
          fix_prompt: undefined,
          created_at: new Date(),
        };

        const payload: NotificationPayload = { incident: digestIncident };

        for (const channel of channels) {
          try {
            const canSend = await this.checkRateLimit(channel.id, digestIncident.id);
            if (!canSend) continue;

            const notificationChannel = createChannel(channel);
            await notificationChannel.sendWithRetry(payload);
            await this.db.logNotification(channel.id, digestIncident.id);

            console.log(
              `Sent digest (${bucket.incidents.length} incidents) to ${channel.type} channel ${channel.id}`
            );
          } catch (error) {
            console.error(`Failed to send digest to channel ${channel.id} (after retries):`, error);
          }
        }
      } catch (error) {
        console.error(`Error flushing digest for project ${projectId}:`, error);
      }
    }
  }

  // ── Core send logic ──

  private async sendToChannels(
    incident: Incident,
    channels: NotificationChannel[],
    providerContext?: { isProviderIssue: boolean; affectedProviders: string[] },
  ): Promise<void> {
    const correlatedEvents = await this.getCorrelatedEvents(incident);

    const payload: NotificationPayload = {
      incident,
      correlatedEvents,
      isProviderIssue: providerContext?.isProviderIssue,
      affectedProviders: providerContext?.affectedProviders,
    };

    for (const channel of channels) {
      try {
        const canSend = await this.checkRateLimit(channel.id, incident.id);
        if (!canSend) {
          console.log(
            `Rate limit exceeded for channel ${channel.id}, skipping notification`
          );
          continue;
        }

        const notificationChannel = createChannel(channel);
        await notificationChannel.sendWithRetry(payload);

        await this.db.logNotification(channel.id, incident.id);

        console.log(
          `Sent ${incident.severity} notification to ${channel.type} channel ${channel.id}`
        );
      } catch (error) {
        console.error(
          `Failed to send notification to channel ${channel.id} (after retries):`,
          error
        );
      }
    }
  }

  private async getCorrelatedEvents(incident: Incident): Promise<
    Array<{
      type: string;
      source: string;
      message: string;
      created_at: Date;
    }>
  > {
    const eventIds = Array.isArray(incident.events) ? incident.events : [];

    if (eventIds.length === 0) {
      return [];
    }

    return await this.db.getCorrelatedEvents(eventIds);
  }

  private classifyNotification(severity: string): 'immediate' | 'delay' | 'digest' {
    if (severity === 'critical' || severity === 'high') return 'immediate';
    if (severity === 'warning') return 'delay';
    if (severity === 'info') return 'digest';
    return 'immediate';
  }

  private async checkRateLimit(
    channelId: string,
    incidentId: string
  ): Promise<boolean> {
    // Rule 1: Max 1 notification per incident per channel
    const alreadySent = await this.db.hasNotificationForIncident(channelId, incidentId);
    if (alreadySent) {
      return false;
    }

    // Rule 2: Max 10 notifications per hour per channel
    const recentCount = await this.db.getRecentNotificationCount(channelId);
    if (recentCount >= 10) {
      return false;
    }

    return true;
  }

  // API methods for channel management
  async createChannel(
    projectId: string,
    type: 'discord' | 'slack' | 'email',
    webhookUrl: string
  ): Promise<NotificationChannel> {
    const row = await this.db.createChannel(projectId, type, webhookUrl);
    return {
      id: row.id,
      project_id: row.project_id,
      type: row.type as 'discord' | 'slack' | 'email',
      webhook_url: row.webhook_url,
      enabled: row.enabled,
      created_at: row.created_at,
    };
  }

  async getChannels(projectId: string): Promise<NotificationChannel[]> {
    const rows = await this.db.getChannels(projectId);
    return rows.map((r) => ({
      id: r.id,
      project_id: r.project_id,
      type: r.type as 'discord' | 'slack' | 'email',
      webhook_url: r.webhook_url,
      enabled: r.enabled,
      created_at: r.created_at,
    }));
  }

  async deleteChannel(channelId: string): Promise<void> {
    await this.db.deleteChannel(channelId);
  }

  async toggleChannel(channelId: string, enabled: boolean): Promise<void> {
    await this.db.toggleChannel(channelId, enabled);
  }

  async testChannel(channelId: string): Promise<void> {
    const channel = await this.db.getChannelById(channelId);

    if (!channel) {
      throw new Error('Channel not found');
    }

    // Create a test incident
    const testIncident: Incident = {
      id: 'test-incident',
      project_id: channel.project_id,
      events: [],
      status: 'open',
      severity: 'info',
      diagnosis_text: 'This is a test notification from ScanWarp.',
      diagnosis_fix:
        'No action needed. This is just a test to verify your notification channel is working correctly.',
      fix_prompt: 'This is a test notification. Your channel is configured correctly!',
      created_at: new Date(),
    };

    const payload: NotificationPayload = {
      incident: testIncident,
    };

    const notificationChannel = createChannel({
      id: channel.id,
      project_id: channel.project_id,
      type: channel.type as 'discord' | 'slack',
      webhook_url: channel.webhook_url,
      enabled: channel.enabled,
      created_at: channel.created_at,
    });
    await notificationChannel.send(payload);
  }
}
