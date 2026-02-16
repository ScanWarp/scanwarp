/**
 * useSSE — React hook for real-time Server-Sent Events.
 *
 * Connects to /events/stream and dispatches events to callbacks.
 * Automatically reconnects on disconnect with exponential backoff.
 */

import { useEffect, useRef, useCallback, useState } from 'react';

export interface SSEEvent {
  type: 'event' | 'incident' | 'connected';
  event?: {
    id: string;
    project_id: string;
    type: string;
    source: string;
    message: string;
    severity: string;
    created_at: string;
  };
  incident?: {
    id: string;
    severity: string;
    diagnosis_text?: string;
  };
  clientId?: string;
}

interface UseSSEOptions {
  projectId: string;
  onEvent?: (event: NonNullable<SSEEvent['event']>) => void;
  onIncident?: (incident: NonNullable<SSEEvent['incident']>) => void;
  enabled?: boolean;
}

export function useSSE({ projectId, onEvent, onIncident, enabled = true }: UseSSEOptions) {
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<SSEEvent | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const retryRef = useRef(0);

  const connect = useCallback(() => {
    if (!projectId || !enabled) return;

    try {
      const es = new EventSource(`/events/stream?project_id=${projectId}`);
      esRef.current = es;

      es.onopen = () => {
        setConnected(true);
        retryRef.current = 0;
      };

      es.onmessage = (msg) => {
        try {
          const data: SSEEvent = JSON.parse(msg.data);
          setLastEvent(data);

          if (data.type === 'event' && data.event && onEvent) {
            onEvent(data.event);
          }

          if (data.type === 'incident' && data.incident && onIncident) {
            onIncident(data.incident);
          }
        } catch {
          // Ignore unparseable messages (heartbeats, etc.)
        }
      };

      es.onerror = () => {
        setConnected(false);
        es.close();
        esRef.current = null;

        // Exponential backoff reconnect (max 30s)
        const delay = Math.min(1000 * Math.pow(2, retryRef.current), 30000);
        retryRef.current++;
        setTimeout(connect, delay);
      };
    } catch {
      setConnected(false);
    }
  }, [projectId, enabled, onEvent, onIncident]);

  useEffect(() => {
    connect();
    return () => {
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
    };
  }, [connect]);

  return { connected, lastEvent };
}
