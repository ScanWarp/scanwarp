import axios from 'axios';
import type { Incident } from '@scanwarp/core';

export interface NotificationChannel {
  id: string;
  project_id: string;
  type: 'discord' | 'slack' | 'email';
  webhook_url: string;  // For email channels: the recipient email address
  enabled: boolean;
  created_at: Date;
}

export interface NotificationPayload {
  incident: Incident;
  correlatedEvents?: Array<{
    type: string;
    source: string;
    message: string;
    created_at: Date;
  }>;
  isProviderIssue?: boolean;
  affectedProviders?: string[];
}

const MAX_RETRIES = 3;
const INITIAL_BACKOFF_MS = 1000;

export abstract class Channel {
  constructor(protected channel: NotificationChannel) {}

  abstract send(payload: NotificationPayload): Promise<void>;

  /**
   * Send with exponential backoff retry.
   * Retries up to 3 times with delays: 1s, 2s, 4s.
   * Only retries on network errors and 5xx status codes.
   */
  async sendWithRetry(payload: NotificationPayload): Promise<void> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        await this.send(payload);
        return;
      } catch (error) {
        lastError = error;

        // Don't retry on client errors (4xx) — those won't resolve
        if (axios.isAxiosError(error) && error.response && error.response.status >= 400 && error.response.status < 500) {
          throw error;
        }

        // Last attempt — don't wait, just throw
        if (attempt === MAX_RETRIES) break;

        const delay = INITIAL_BACKOFF_MS * Math.pow(2, attempt);
        console.log(
          `Notification retry ${attempt + 1}/${MAX_RETRIES} for ${this.channel.type} channel ${this.channel.id} in ${delay}ms`
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  protected getSeverityEmoji(severity: string): string {
    switch (severity) {
      case 'critical':
        return '🔴';
      case 'warning':
        return '🟡';
      case 'info':
        return '🔵';
      default:
        return '⚪';
    }
  }

  protected getSeverityColor(severity: string): number {
    switch (severity) {
      case 'critical':
        return 0xff0000; // Red
      case 'warning':
        return 0xff9900; // Orange
      case 'info':
        return 0x0099ff; // Blue
      default:
        return 0x808080; // Gray
    }
  }

  protected formatTimestamp(date: Date): string {
    return new Date(date).toISOString();
  }
}

export class DiscordChannel extends Channel {
  async send(payload: NotificationPayload): Promise<void> {
    const { incident, correlatedEvents, isProviderIssue, affectedProviders } = payload;
    const emoji = this.getSeverityEmoji(incident.severity);
    const color = this.getSeverityColor(incident.severity);

    // Build fields
    const fields: Array<{ name: string; value: string; inline?: boolean }> = [];

    // What happened
    if (incident.diagnosis_text) {
      fields.push({
        name: '📊 What Happened',
        value: incident.diagnosis_text.substring(0, 1024),
        inline: false,
      });
    }

    // Suggested fix
    if (incident.diagnosis_fix) {
      fields.push({
        name: '🔧 Suggested Fix',
        value: incident.diagnosis_fix.substring(0, 1024),
        inline: false,
      });
    }

    // Correlated events
    if (correlatedEvents && correlatedEvents.length > 0) {
      const eventsList = correlatedEvents
        .slice(0, 5)
        .map(
          (e) =>
            `• **${e.source}**: ${e.type} - ${e.message.substring(0, 100)}`
        )
        .join('\n');

      fields.push({
        name: '🔗 Related Events',
        value: eventsList,
        inline: false,
      });
    }

    // Severity and status
    fields.push(
      {
        name: 'Severity',
        value: incident.severity.toUpperCase(),
        inline: true,
      },
      {
        name: 'Status',
        value: incident.status.toUpperCase(),
        inline: true,
      }
    );

    // Provider issue badge
    if (isProviderIssue && affectedProviders && affectedProviders.length > 0) {
      fields.unshift({
        name: '☁️ Provider Issue',
        value: `Likely caused by: ${affectedProviders.join(', ')}`,
        inline: false,
      });
    }

    const providerBadge = isProviderIssue ? ' ☁️ Provider Issue' : '';

    const embed = {
      title: `${emoji} ScanWarp — ${incident.severity.toUpperCase()} Incident${providerBadge}`,
      description: isProviderIssue
        ? `This incident appears to be caused by a provider outage, not a bug in your code.`
        : `Incident detected in your application`,
      color,
      fields,
      footer: {
        text: incident.fix_prompt
          ? `Fix Prompt: ${incident.fix_prompt.substring(0, 200)}${incident.fix_prompt.length > 200 ? '...' : ''}`
          : 'No fix prompt available',
      },
      timestamp: this.formatTimestamp(incident.created_at),
    };

    // If fix_prompt is too long for footer, add as a field
    if (incident.fix_prompt && incident.fix_prompt.length > 200) {
      fields.push({
        name: '💬 Fix Prompt (Copy to your AI tool)',
        value: `\`\`\`\n${incident.fix_prompt.substring(0, 900)}\n\`\`\``,
        inline: false,
      });
    }

    await axios.post(this.channel.webhook_url, {
      embeds: [embed],
    });
  }
}

export class SlackChannel extends Channel {
  async send(payload: NotificationPayload): Promise<void> {
    const { incident, correlatedEvents, isProviderIssue, affectedProviders } = payload;
    const emoji = this.getSeverityEmoji(incident.severity);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const blocks: any[] = [];

    const providerBadge = isProviderIssue ? ' ☁️ Provider Issue' : '';

    // Header
    blocks.push({
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${emoji} ScanWarp ${incident.severity.toUpperCase()} Incident${providerBadge}`,
      },
    });

    // Provider issue callout
    if (isProviderIssue && affectedProviders && affectedProviders.length > 0) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*☁️ Provider Issue:* This incident appears to be caused by a provider outage (${affectedProviders.join(', ')}), not a bug in your code.`,
        },
      });
    }

    // What happened
    if (incident.diagnosis_text) {
      blocks.push({
        type: 'section',
        fields: [
          {
            type: 'mrkdwn',
            text: `*What Happened:*\n${incident.diagnosis_text}`,
          },
        ],
      });
    }

    // Suggested fix
    if (incident.diagnosis_fix) {
      blocks.push({
        type: 'section',
        fields: [
          {
            type: 'mrkdwn',
            text: `*Suggested Fix:*\n${incident.diagnosis_fix}`,
          },
        ],
      });
    }

    // Impact (severity + status)
    blocks.push({
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: `*Severity:*\n${incident.severity.toUpperCase()}`,
        },
        {
          type: 'mrkdwn',
          text: `*Status:*\n${incident.status.toUpperCase()}`,
        },
      ],
    });

    // Correlated events
    if (correlatedEvents && correlatedEvents.length > 0) {
      const eventsList = correlatedEvents
        .slice(0, 5)
        .map((e) => `• *${e.source}*: ${e.type} - ${e.message.substring(0, 100)}`)
        .join('\n');

      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Related Events:*\n${eventsList}`,
        },
      });
    }

    blocks.push({
      type: 'divider',
    });

    // Fix prompt
    if (incident.fix_prompt) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '*Copy this to your AI coding tool:*',
        },
      });

      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `\`\`\`\n${incident.fix_prompt.substring(0, 2900)}\n\`\`\``,
        },
      });
    }

    // Context (timestamp)
    blocks.push({
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `Incident created: ${this.formatTimestamp(incident.created_at)}`,
        },
      ],
    });

    await axios.post(this.channel.webhook_url, {
      blocks,
    });
  }
}

export class DiscordResolutionChannel extends Channel {
  async send(payload: NotificationPayload): Promise<void> {
    const { incident } = payload;

    const duration = incident.resolved_at
      ? Math.round(
          (new Date(incident.resolved_at).getTime() -
            new Date(incident.created_at).getTime()) /
            1000 /
            60
        )
      : 0;

    const embed = {
      title: '✅ Incident Resolved',
      description: `The ${incident.severity} incident has been resolved.`,
      color: 0x00ff00, // Green
      fields: [
        {
          name: 'Duration',
          value: `${duration} minutes`,
          inline: true,
        },
        {
          name: 'Status',
          value: incident.status.toUpperCase(),
          inline: true,
        },
      ],
      timestamp: this.formatTimestamp(incident.resolved_at || new Date()),
    };

    await axios.post(this.channel.webhook_url, {
      embeds: [embed],
    });
  }
}

export class SlackResolutionChannel extends Channel {
  async send(payload: NotificationPayload): Promise<void> {
    const { incident } = payload;

    const duration = incident.resolved_at
      ? Math.round(
          (new Date(incident.resolved_at).getTime() -
            new Date(incident.created_at).getTime()) /
            1000 /
            60
        )
      : 0;

    const blocks = [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '✅ Incident Resolved',
        },
      },
      {
        type: 'section',
        fields: [
          {
            type: 'mrkdwn',
            text: `*Duration:*\n${duration} minutes`,
          },
          {
            type: 'mrkdwn',
            text: `*Status:*\n${incident.status.toUpperCase()}`,
          },
        ],
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Resolved at: ${this.formatTimestamp(incident.resolved_at || new Date())}`,
          },
        ],
      },
    ];

    await axios.post(this.channel.webhook_url, {
      blocks,
    });
  }
}

/**
 * Email notification channel.
 * Uses Resend API (RESEND_API_KEY env var) or falls back to a simple log.
 * The webhook_url field stores the recipient email address.
 */
export class EmailChannel extends Channel {
  async send(payload: NotificationPayload): Promise<void> {
    const { incident, correlatedEvents, isProviderIssue, affectedProviders } = payload;
    const recipientEmail = this.channel.webhook_url;
    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.RESEND_FROM_EMAIL || 'ScanWarp <alerts@scanwarp.dev>';

    const providerNote = isProviderIssue && affectedProviders?.length
      ? `\n\n☁️ PROVIDER ISSUE: This incident appears to be caused by a provider outage (${affectedProviders.join(', ')}), not a bug in your code.`
      : '';

    const eventsSection = correlatedEvents && correlatedEvents.length > 0
      ? '\n\nRelated Events:\n' + correlatedEvents.slice(0, 5).map(e =>
        `  • ${e.source}: ${e.type} — ${e.message.substring(0, 120)}`
      ).join('\n')
      : '';

    const fixSection = incident.fix_prompt
      ? `\n\n--- Copy this to your AI coding tool ---\n${incident.fix_prompt}\n--- End fix prompt ---`
      : '';

    const subject = `[ScanWarp] ${incident.severity.toUpperCase()} — ${(incident.diagnosis_text || 'New incident detected').substring(0, 80)}`;

    const textBody = [
      `${this.getSeverityEmoji(incident.severity)} ScanWarp ${incident.severity.toUpperCase()} Incident`,
      providerNote,
      incident.diagnosis_text ? `\nWhat Happened:\n${incident.diagnosis_text}` : '',
      incident.diagnosis_fix ? `\nSuggested Fix:\n${incident.diagnosis_fix}` : '',
      eventsSection,
      `\nSeverity: ${incident.severity.toUpperCase()}`,
      `Status: ${incident.status.toUpperCase()}`,
      `Created: ${this.formatTimestamp(incident.created_at)}`,
      fixSection,
    ].filter(Boolean).join('\n');

    const htmlBody = `
      <div style="font-family: 'Courier New', monospace; max-width: 600px; margin: 0 auto; background: #FAF6F0; border: 3px solid #5C4A32; padding: 24px;">
        <h2 style="color: #a44200; font-size: 14px; letter-spacing: 2px; text-transform: uppercase; margin: 0 0 16px;">
          ${this.getSeverityEmoji(incident.severity)} ScanWarp &mdash; ${incident.severity.toUpperCase()} Incident
        </h2>
        ${isProviderIssue ? `<div style="background: #4A7FB5; color: white; padding: 8px 12px; margin-bottom: 16px; font-size: 13px;">☁️ Provider Issue: ${affectedProviders?.join(', ')}</div>` : ''}
        ${incident.diagnosis_text ? `<div style="margin-bottom: 16px;"><strong style="color: #5C4A32;">What Happened:</strong><br/><span style="color: #3D2E1C;">${escapeHtml(incident.diagnosis_text)}</span></div>` : ''}
        ${incident.diagnosis_fix ? `<div style="margin-bottom: 16px;"><strong style="color: #5C4A32;">Suggested Fix:</strong><br/><span style="color: #3D2E1C;">${escapeHtml(incident.diagnosis_fix)}</span></div>` : ''}
        ${correlatedEvents && correlatedEvents.length > 0 ? `
          <div style="margin-bottom: 16px;">
            <strong style="color: #5C4A32;">Related Events:</strong>
            <ul style="padding-left: 20px; margin-top: 8px;">
              ${correlatedEvents.slice(0, 5).map(e => `<li style="color: #6d5537; font-size: 13px; margin-bottom: 4px;"><strong>${escapeHtml(e.source)}</strong>: ${escapeHtml(e.message.substring(0, 120))}</li>`).join('')}
            </ul>
          </div>
        ` : ''}
        <div style="display: flex; gap: 16px; margin-bottom: 16px;">
          <span style="background: ${incident.severity === 'critical' ? '#ba4135' : '#a44200'}; color: white; padding: 4px 8px; font-size: 11px;">${incident.severity.toUpperCase()}</span>
          <span style="background: #5C4A32; color: #FAF6F0; padding: 4px 8px; font-size: 11px;">${incident.status.toUpperCase()}</span>
        </div>
        ${incident.fix_prompt ? `
          <div style="background: #2A2318; color: #E8DCC8; padding: 16px; margin-top: 16px; font-size: 12px; white-space: pre-wrap; border: 2px solid #5C4A32;">
            <div style="font-size: 10px; color: #6d5537; margin-bottom: 8px; letter-spacing: 2px; text-transform: uppercase;">Copy to your AI tool</div>
            ${escapeHtml(incident.fix_prompt)}
          </div>
        ` : ''}
        <div style="margin-top: 16px; font-size: 11px; color: #6d5537;">
          ${this.formatTimestamp(incident.created_at)}
        </div>
      </div>
    `;

    if (resendApiKey) {
      await axios.post('https://api.resend.com/emails', {
        from: fromEmail,
        to: [recipientEmail],
        subject,
        text: textBody,
        html: htmlBody,
      }, {
        headers: { Authorization: `Bearer ${resendApiKey}` },
      });
    } else {
      // Fallback: log the email that would be sent
      console.log(`[Email Notification] To: ${recipientEmail}`);
      console.log(`[Email Notification] Subject: ${subject}`);
      console.log(`[Email Notification] Body: ${textBody.substring(0, 200)}...`);
    }
  }
}

export class EmailResolutionChannel extends Channel {
  async send(payload: NotificationPayload): Promise<void> {
    const { incident } = payload;
    const recipientEmail = this.channel.webhook_url;
    const resendApiKey = process.env.RESEND_API_KEY;
    const fromEmail = process.env.RESEND_FROM_EMAIL || 'ScanWarp <alerts@scanwarp.dev>';

    const duration = incident.resolved_at
      ? Math.round((new Date(incident.resolved_at).getTime() - new Date(incident.created_at).getTime()) / 1000 / 60)
      : 0;

    const subject = `[ScanWarp] ✅ Incident Resolved (${duration}min)`;
    const textBody = `✅ Incident Resolved\n\nThe ${incident.severity} incident has been resolved after ${duration} minutes.\n\nStatus: ${incident.status.toUpperCase()}\nResolved at: ${this.formatTimestamp(incident.resolved_at || new Date())}`;

    const htmlBody = `
      <div style="font-family: 'Courier New', monospace; max-width: 600px; margin: 0 auto; background: #FAF6F0; border: 3px solid #2c701d; padding: 24px;">
        <h2 style="color: #2c701d; font-size: 14px; letter-spacing: 2px; text-transform: uppercase;">✅ Incident Resolved</h2>
        <p style="color: #3D2E1C;">The ${incident.severity} incident has been resolved after <strong>${duration} minutes</strong>.</p>
        <div style="margin-top: 16px; font-size: 11px; color: #6d5537;">
          Resolved at: ${this.formatTimestamp(incident.resolved_at || new Date())}
        </div>
      </div>
    `;

    if (resendApiKey) {
      await axios.post('https://api.resend.com/emails', {
        from: fromEmail,
        to: [recipientEmail],
        subject,
        text: textBody,
        html: htmlBody,
      }, {
        headers: { Authorization: `Bearer ${resendApiKey}` },
      });
    } else {
      console.log(`[Email Notification] To: ${recipientEmail} | Subject: ${subject}`);
    }
  }
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function createChannel(channel: NotificationChannel): Channel {
  switch (channel.type) {
    case 'discord':
      return new DiscordChannel(channel);
    case 'slack':
      return new SlackChannel(channel);
    case 'email':
      return new EmailChannel(channel);
    default:
      throw new Error(`Unsupported channel type: ${channel.type}`);
  }
}

export function createResolutionChannel(
  channel: NotificationChannel
): Channel {
  switch (channel.type) {
    case 'discord':
      return new DiscordResolutionChannel(channel);
    case 'slack':
      return new SlackResolutionChannel(channel);
    case 'email':
      return new EmailResolutionChannel(channel);
    default:
      throw new Error(`Unsupported channel type: ${channel.type}`);
  }
}
