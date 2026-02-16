/**
 * Server-Sent Events endpoint for real-time event streaming.
 * Clients subscribe to GET /events/stream?project_id=xxx
 * and receive new events as they arrive.
 */

import type { FastifyInstance } from 'fastify';
import type { Database, EventRow } from '../db/index.js';

interface SSEClient {
  id: string;
  projectId: string;
  reply: { raw: { write: (data: string) => boolean; end: () => void } };
}

const clients: Map<string, SSEClient> = new Map();
let clientCounter = 0;

export function registerSSERoutes(fastify: FastifyInstance, _db: Database) {
  fastify.get<{
    Querystring: { project_id?: string };
  }>('/events/stream', async (request, reply) => {
    const projectId = request.query.project_id;
    if (!projectId) {
      return reply.code(400).send({ error: 'project_id is required' });
    }

    const clientId = `sse-${++clientCounter}`;

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });

    // Send initial heartbeat
    reply.raw.write(`data: ${JSON.stringify({ type: 'connected', clientId })}\n\n`);

    const client: SSEClient = {
      id: clientId,
      projectId,
      reply: reply as unknown as SSEClient['reply'],
    };
    clients.set(clientId, client);

    // Heartbeat every 30s to keep connection alive
    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(`:heartbeat\n\n`);
      } catch {
        clearInterval(heartbeat);
        clients.delete(clientId);
      }
    }, 30000);

    // Clean up on disconnect
    request.raw.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(clientId);
    });

    // Don't let Fastify close the connection
    return reply;
  });
}

/**
 * Broadcast an event to all SSE clients subscribed to the given project.
 * Call this from event creation code.
 */
export function broadcastEvent(event: EventRow) {
  const data = JSON.stringify({
    type: 'event',
    event: {
      id: event.id,
      project_id: event.project_id,
      type: event.type,
      source: event.source,
      message: event.message,
      severity: event.severity,
      created_at: event.created_at,
    },
  });

  for (const client of clients.values()) {
    if (client.projectId === event.project_id) {
      try {
        client.reply.raw.write(`data: ${data}\n\n`);
      } catch {
        clients.delete(client.id);
      }
    }
  }
}

/**
 * Broadcast an incident to all SSE clients subscribed to the given project.
 */
export function broadcastIncident(projectId: string, incident: {
  id: string;
  severity: string;
  diagnosis_text?: string | null;
}) {
  const data = JSON.stringify({
    type: 'incident',
    incident,
  });

  for (const client of clients.values()) {
    if (client.projectId === projectId) {
      try {
        client.reply.raw.write(`data: ${data}\n\n`);
      } catch {
        clients.delete(client.id);
      }
    }
  }
}

export function getConnectedClientCount(): number {
  return clients.size;
}
