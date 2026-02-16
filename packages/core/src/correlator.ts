import type { Event, ProviderStatus } from './types.js';
import { couldCause } from './dependency-map.js';
import { computeFingerprint } from './fingerprint.js';

export type CorrelationStrategy = 'trace' | 'provider-outage' | 'fingerprint' | 'temporal' | 'causal-chain' | 'endpoint' | 'payment-checkout' | 'multi-failure';

export interface CorrelationResult {
  shouldCorrelate: boolean;
  correlationGroup?: string;
  existingIncidentId?: string;
  reason?: string;
  strategy?: CorrelationStrategy;
  relatedTraceIds?: string[];
}

export class Correlator {
  /**
   * Analyzes if a new event should be correlated with existing events/incidents
   */
  async correlate(
    newEvent: Event,
    recentEvents: Event[],
    openIncidents: Array<{ id: string; events: string[]; correlation_group?: string }>,
    providerStatuses: ProviderStatus[]
  ): Promise<CorrelationResult> {
    // Strategy 1 (highest priority): Trace-based correlation
    // If events share a trace_id, they're definitionally related
    const traceCorrelation = this.checkTraceCorrelation(newEvent, recentEvents, openIncidents);
    if (traceCorrelation) return traceCorrelation;

    // Strategy 2: Provider outage (existing Rule 1)
    const providerOutage = this.checkProviderOutage(newEvent, providerStatuses);
    if (providerOutage) {
      return {
        shouldCorrelate: true,
        correlationGroup: `provider-${providerOutage.provider}`,
        reason: `${providerOutage.provider} is experiencing ${providerOutage.status}`,
        strategy: 'provider-outage',
      };
    }

    // Strategy 3: Fingerprint-based correlation
    // If the event's fingerprint matches events in an open incident
    const fingerprintCorrelation = this.checkFingerprintCorrelation(newEvent, recentEvents, openIncidents);
    if (fingerprintCorrelation) return fingerprintCorrelation;

    // Strategy 4: Causal chain (uses dependency map)
    // If upstream service has errors and downstream times out within 2 minutes
    const causalChain = this.checkCausalChain(newEvent, recentEvents, openIncidents);
    if (causalChain) return causalChain;

    // Strategy 5: Same URL/endpoint within 5 minutes (existing Rule 2)
    const sameEndpoint = this.findSameEndpoint(newEvent, recentEvents);
    if (sameEndpoint) {
      const incident = this.findIncidentWithEvent(sameEndpoint.id, openIncidents);
      if (incident) {
        return {
          shouldCorrelate: true,
          correlationGroup: incident.correlation_group || `endpoint-${this.extractEndpoint(newEvent)}`,
          existingIncidentId: incident.id,
          reason: 'Same endpoint affected within 5 minutes',
          strategy: 'endpoint',
        };
      }
    }

    // Strategy 6: Stripe payment + checkout correlation (existing Rule 3)
    if (newEvent.source === 'stripe' || this.isCheckoutEndpoint(newEvent)) {
      const correlated = this.correlatePaymentAndCheckout(newEvent, recentEvents);
      if (correlated) {
        const incident = this.findIncidentWithEvent(correlated.id, openIncidents);
        if (incident) {
          return {
            shouldCorrelate: true,
            correlationGroup: incident.correlation_group || 'payment-checkout-failure',
            existingIncidentId: incident.id,
            reason: 'Payment failure correlated with checkout endpoint error',
            strategy: 'payment-checkout',
          };
        }
        return {
          shouldCorrelate: true,
          correlationGroup: 'payment-checkout-failure',
          reason: 'Payment failure correlated with checkout endpoint error',
          strategy: 'payment-checkout',
        };
      }
    }

    // Strategy 7: Multiple monitors/services failing (existing Rule 4 + temporal grouping)
    const multipleFailures = this.checkMultipleMonitorFailures(newEvent, recentEvents);
    if (multipleFailures.length >= 2) {
      const burstIncident = openIncidents.find((inc) =>
        inc.correlation_group?.startsWith('multi-failure-')
      );
      if (burstIncident) {
        return {
          shouldCorrelate: true,
          correlationGroup: burstIncident.correlation_group,
          existingIncidentId: burstIncident.id,
          reason: 'Part of multi-monitor failure burst',
          strategy: 'temporal',
        };
      }
      return {
        shouldCorrelate: true,
        correlationGroup: `multi-failure-${Date.now()}`,
        reason: `${multipleFailures.length + 1} monitors failing simultaneously`,
        strategy: 'temporal',
      };
    }

    // No correlation found
    return { shouldCorrelate: false };
  }

  /**
   * Strategy 1: Trace-based correlation.
   * Events sharing a trace_id are definitionally related.
   */
  private checkTraceCorrelation(
    newEvent: Event,
    recentEvents: Event[],
    openIncidents: Array<{ id: string; events: string[]; correlation_group?: string }>
  ): CorrelationResult | null {
    const traceId = newEvent.raw_data?.trace_id as string | undefined;
    if (!traceId) return null;

    const sameTrace = recentEvents.filter(e =>
      e.id !== newEvent.id && (e.raw_data?.trace_id as string) === traceId
    );

    if (sameTrace.length === 0) return null;

    // Check if any of the correlated events are in an open incident
    for (const event of sameTrace) {
      const incident = this.findIncidentWithEvent(event.id, openIncidents);
      if (incident) {
        return {
          shouldCorrelate: true,
          correlationGroup: incident.correlation_group || `trace-${traceId}`,
          existingIncidentId: incident.id,
          reason: `Events share trace_id ${traceId.slice(0, 8)}...`,
          strategy: 'trace',
          relatedTraceIds: [traceId],
        };
      }
    }

    return {
      shouldCorrelate: true,
      correlationGroup: `trace-${traceId}`,
      reason: `${sameTrace.length + 1} events share trace_id ${traceId.slice(0, 8)}...`,
      strategy: 'trace',
      relatedTraceIds: [traceId],
    };
  }

  /**
   * Strategy 3: Fingerprint-based correlation.
   * Similar error messages (after normalization) get grouped.
   */
  private checkFingerprintCorrelation(
    newEvent: Event,
    recentEvents: Event[],
    openIncidents: Array<{ id: string; events: string[]; correlation_group?: string }>
  ): CorrelationResult | null {
    const fingerprint = computeFingerprint(newEvent.source, newEvent.type, newEvent.message);
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

    const sameFingerprint = recentEvents.filter(e => {
      if (e.id === newEvent.id) return false;
      if (e.created_at < fiveMinutesAgo) return false;
      return computeFingerprint(e.source, e.type, e.message) === fingerprint;
    });

    if (sameFingerprint.length === 0) return null;

    // Check if any matching events are in an open incident
    for (const event of sameFingerprint) {
      const incident = this.findIncidentWithEvent(event.id, openIncidents);
      if (incident) {
        return {
          shouldCorrelate: true,
          correlationGroup: incident.correlation_group || `fingerprint-${fingerprint}`,
          existingIncidentId: incident.id,
          reason: `Similar error pattern (${sameFingerprint.length} occurrences in 5min)`,
          strategy: 'fingerprint',
        };
      }
    }

    return {
      shouldCorrelate: true,
      correlationGroup: `fingerprint-${fingerprint}`,
      reason: `Similar error pattern (${sameFingerprint.length + 1} occurrences in 5min)`,
      strategy: 'fingerprint',
    };
  }

  /**
   * Strategy 4: Causal chain correlation using the service dependency map.
   * If Supabase has errors and Vercel times out within 2 minutes, infer causation.
   */
  private checkCausalChain(
    newEvent: Event,
    recentEvents: Event[],
    openIncidents: Array<{ id: string; events: string[]; correlation_group?: string }>
  ): CorrelationResult | null {
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);

    // Look for recent error events from services that could cause this event
    const upstreamErrors = recentEvents.filter(e => {
      if (e.id === newEvent.id) return false;
      if (e.created_at < twoMinutesAgo) return false;
      if (e.type !== 'error' && e.type !== 'down' && e.type !== 'slow') return false;
      return couldCause(e.source, newEvent.source);
    });

    if (upstreamErrors.length === 0) return null;

    const rootCause = upstreamErrors[0];

    // Check if the root cause event is in an incident
    const incident = this.findIncidentWithEvent(rootCause.id, openIncidents);
    if (incident) {
      return {
        shouldCorrelate: true,
        correlationGroup: incident.correlation_group || `causal-${rootCause.source}-${newEvent.source}`,
        existingIncidentId: incident.id,
        reason: `${rootCause.source} error likely caused ${newEvent.source} failure (causal chain)`,
        strategy: 'causal-chain',
      };
    }

    return {
      shouldCorrelate: true,
      correlationGroup: `causal-${rootCause.source}-${newEvent.source}`,
      reason: `${rootCause.source} error likely caused ${newEvent.source} failure (causal chain)`,
      strategy: 'causal-chain',
    };
  }

  private checkProviderOutage(
    event: Event,
    providerStatuses: ProviderStatus[]
  ): ProviderStatus | null {
    // Map event sources to provider names
    const providerMap: Record<string, string> = {
      vercel: 'vercel',
      supabase: 'supabase',
      stripe: 'stripe',
      github: 'github',
    };

    const provider = providerMap[event.source];
    if (!provider) return null;

    const status = providerStatuses.find((p) => p.provider === provider);
    if (status && (status.status === 'degraded' || status.status === 'outage')) {
      return status;
    }

    return null;
  }

  private findSameEndpoint(newEvent: Event, recentEvents: Event[]): Event | null {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const newEndpoint = this.extractEndpoint(newEvent);

    if (!newEndpoint) return null;

    return (
      recentEvents.find((event) => {
        if (event.created_at < fiveMinutesAgo) return false;
        if (event.id === newEvent.id) return false;

        const endpoint = this.extractEndpoint(event);
        return endpoint === newEndpoint;
      }) || null
    );
  }

  private extractEndpoint(event: Event): string | null {
    // Try to extract URL from monitor or raw_data
    if (event.monitor_id && event.raw_data?.url) {
      return String(event.raw_data.url);
    }

    // Try to extract from message (basic pattern matching)
    const urlMatch = event.message.match(/https?:\/\/[^\s]+/);
    if (urlMatch) {
      return urlMatch[0];
    }

    // Extract path from message like "POST /api/checkout failed"
    const pathMatch = event.message.match(/\/(api|checkout|webhook|auth)\/[^\s]*/);
    if (pathMatch) {
      return pathMatch[0];
    }

    return null;
  }

  private isCheckoutEndpoint(event: Event): boolean {
    const endpoint = this.extractEndpoint(event);
    if (!endpoint) return false;

    return (
      endpoint.includes('/checkout') ||
      endpoint.includes('/payment') ||
      endpoint.includes('/stripe')
    );
  }

  private correlatePaymentAndCheckout(newEvent: Event, recentEvents: Event[]): Event | null {
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);

    // If this is a stripe event, look for recent checkout errors
    if (newEvent.source === 'stripe') {
      return (
        recentEvents.find((event) => {
          if (event.created_at < twoMinutesAgo) return false;
          if (event.source === 'stripe') return false;
          return this.isCheckoutEndpoint(event) && event.type === 'error';
        }) || null
      );
    }

    // If this is a checkout error, look for recent stripe failures
    if (this.isCheckoutEndpoint(newEvent) && newEvent.type === 'error') {
      return (
        recentEvents.find((event) => {
          if (event.created_at < twoMinutesAgo) return false;
          return event.source === 'stripe' && event.type === 'error';
        }) || null
      );
    }

    return null;
  }

  private checkMultipleMonitorFailures(newEvent: Event, recentEvents: Event[]): Event[] {
    if (newEvent.type !== 'down' && newEvent.type !== 'error') return [];

    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);

    return recentEvents.filter((event) => {
      if (event.created_at < twoMinutesAgo) return false;
      if (event.id === newEvent.id) return false;
      if (event.type !== 'down' && event.type !== 'error') return false;

      // Must be from different monitors
      if (event.monitor_id && newEvent.monitor_id && event.monitor_id === newEvent.monitor_id) {
        return false;
      }

      return true;
    });
  }

  private findIncidentWithEvent(
    eventId: string,
    incidents: Array<{ id: string; events: string[]; correlation_group?: string }>
  ): typeof incidents[0] | null {
    return incidents.find((inc) => inc.events.includes(eventId)) || null;
  }
}
