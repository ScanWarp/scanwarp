#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { ScanWarpAPI } from './api.js';
import {
  getAppStatus,
  getIncidents,
  getIncidentDetail,
  getEvents,
  resolveIncident,
  getFixPrompt,
  getRecentTraces,
  getTraceDetail,
  getTraceForIncident,
  getServiceHealth,
  searchEvents,
  getAnalytics,
} from './tools.js';

// Parse command line arguments
function parseArgs(): { serverUrl: string; apiToken?: string; projectId?: string } {
  const args = process.argv.slice(2);
  let serverUrl =
    process.env.SCANWARP_SERVER_URL || 'http://localhost:3000';
  let apiToken = process.env.SCANWARP_API_TOKEN;
  let projectId = process.env.SCANWARP_PROJECT_ID;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--server' && args[i + 1]) {
      serverUrl = args[i + 1];
      i++;
    } else if (args[i] === '--token' && args[i + 1]) {
      apiToken = args[i + 1];
      i++;
    } else if (args[i] === '--project' && args[i + 1]) {
      projectId = args[i + 1];
      i++;
    }
  }

  return { serverUrl, apiToken, projectId };
}

const config = parseArgs();

if (!config.serverUrl) {
  console.error(
    '❌ Error: SCANWARP_SERVER_URL is not configured. Pass --server or set SCANWARP_SERVER_URL env var.'
  );
  process.exit(1);
}

// Initialize API client
const api = new ScanWarpAPI(config.serverUrl, config.apiToken);

// Create MCP server
const server = new Server(
  {
    name: 'scanwarp',
    version: '0.1.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'get_app_status',
        description:
          'Get overall health status of your application. Shows monitor status, active incidents, and provider health. Returns a concise plain English summary.',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID to check status for',
            },
          },
          required: ['project_id'],
        },
      },
      {
        name: 'get_incidents',
        description:
          'List incidents with their diagnosis and fix suggestions. Can filter by status (open/resolved) and severity (critical/warning/info).',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID',
            },
            status: {
              type: 'string',
              description: 'Filter by status: open or resolved',
              enum: ['open', 'resolved'],
            },
            severity: {
              type: 'string',
              description: 'Filter by severity: critical, warning, or info',
              enum: ['critical', 'warning', 'info'],
            },
            limit: {
              type: 'number',
              description: 'Maximum number of incidents to return (default: 10)',
            },
          },
          required: ['project_id'],
        },
      },
      {
        name: 'get_incident_detail',
        description:
          'Get full details for a specific incident including root cause, timeline, correlated events, and the complete fix prompt ready to use.',
        inputSchema: {
          type: 'object',
          properties: {
            incident_id: {
              type: 'string',
              description: 'Incident ID',
            },
          },
          required: ['incident_id'],
        },
      },
      {
        name: 'get_events',
        description:
          'Get recent events with optional filters. Useful for understanding patterns and troubleshooting.',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID',
            },
            type: {
              type: 'string',
              description: 'Filter by event type (error, slow, down, up)',
            },
            source: {
              type: 'string',
              description:
                'Filter by source (monitor, vercel, stripe, github, supabase, provider-status)',
            },
            severity: {
              type: 'string',
              description: 'Filter by severity (critical, high, medium, low)',
            },
            limit: {
              type: 'number',
              description: 'Maximum number of events to return (default: 20)',
            },
          },
          required: ['project_id'],
        },
      },
      {
        name: 'resolve_incident',
        description:
          'Mark an incident as resolved. This will trigger resolution notifications to configured channels.',
        inputSchema: {
          type: 'object',
          properties: {
            incident_id: {
              type: 'string',
              description: 'Incident ID to resolve',
            },
          },
          required: ['incident_id'],
        },
      },
      {
        name: 'get_fix_prompt',
        description:
          'Get JUST the fix prompt for an incident - the exact text that can be used in an AI coding tool to fix the issue.',
        inputSchema: {
          type: 'object',
          properties: {
            incident_id: {
              type: 'string',
              description: 'Incident ID',
            },
          },
          required: ['incident_id'],
        },
      },
      {
        name: 'get_recent_traces',
        description:
          'List recent request traces from OpenTelemetry instrumentation. Shows root spans with summary info (duration, span count, error status). Filter by status to find failing requests.',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID',
            },
            limit: {
              type: 'number',
              description: 'Maximum number of traces to return (default: 10)',
            },
            status: {
              type: 'string',
              description: 'Filter by trace status: "error" for traces with errors, "ok" for successful traces',
              enum: ['error', 'ok'],
            },
          },
          required: ['project_id'],
        },
      },
      {
        name: 'get_trace_detail',
        description:
          'Get the full request waterfall for a specific trace. Shows all spans as an indented tree with timing, status, and error details. Use this to understand exactly what happened during a request.',
        inputSchema: {
          type: 'object',
          properties: {
            trace_id: {
              type: 'string',
              description: 'Trace ID to inspect',
            },
          },
          required: ['trace_id'],
        },
      },
      {
        name: 'get_trace_for_incident',
        description:
          'Get the most relevant trace data for an incident, combined with the AI diagnosis and fix prompt. Shows the request waterfall alongside the root cause analysis.',
        inputSchema: {
          type: 'object',
          properties: {
            incident_id: {
              type: 'string',
              description: 'Incident ID',
            },
          },
          required: ['incident_id'],
        },
      },
      {
        name: 'get_service_health',
        description:
          'Get a comprehensive health summary for a project. Shows monitor status (up/down), external provider health (Vercel, Supabase, Stripe, GitHub), and active incident counts. Use this for a quick overview before diving into details.',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID to check health for',
            },
          },
          required: ['project_id'],
        },
      },
      {
        name: 'search_events',
        description:
          'Search for events matching a text query across all sources. Useful for finding specific errors, tracing issues across services, or investigating patterns. Returns matching events with their source, type, severity, and timing.',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID to search in',
            },
            query: {
              type: 'string',
              description: 'Search text to match against event messages, sources, and types',
            },
            source: {
              type: 'string',
              description: 'Optional: filter by source (vercel, supabase, stripe, github, monitor, otel, browser)',
            },
            limit: {
              type: 'number',
              description: 'Maximum number of results (default: 20)',
            },
          },
          required: ['project_id', 'query'],
        },
      },
      {
        name: 'get_analytics',
        description:
          'Get analytics data powered by ClickHouse — event volume over time, top errors, service performance, latency percentiles. Use this for trend analysis and capacity planning.',
        inputSchema: {
          type: 'object',
          properties: {
            project_id: {
              type: 'string',
              description: 'Project ID',
            },
            type: {
              type: 'string',
              description: 'Type of analytics query',
              enum: ['timeseries', 'errors', 'services', 'latency', 'volume'],
            },
            from: {
              type: 'string',
              description: 'Start time (ISO 8601). Defaults to 24h ago.',
            },
            to: {
              type: 'string',
              description: 'End time (ISO 8601). Defaults to now.',
            },
            interval: {
              type: 'string',
              description: 'Time bucket interval for timeseries (1m, 5m, 1h, 1d). Default: 1h',
              enum: ['1m', '5m', '1h', '1d'],
            },
            service_name: {
              type: 'string',
              description: 'Filter by service name (for latency queries)',
            },
            limit: {
              type: 'number',
              description: 'Max results for errors query (default: 10)',
            },
          },
          required: ['project_id', 'type'],
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'get_app_status': {
        const projectId = (args as { project_id: string }).project_id;
        const result = await getAppStatus(api, projectId);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_incidents': {
        const { project_id, status, severity, limit } = args as {
          project_id: string;
          status?: 'open' | 'resolved';
          severity?: 'critical' | 'warning' | 'info';
          limit?: number;
        };
        const result = await getIncidents(api, project_id, {
          status,
          severity,
          limit,
        });
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_incident_detail': {
        const { incident_id } = args as { incident_id: string };
        const result = await getIncidentDetail(api, incident_id);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_events': {
        const { project_id, type, source, severity, limit } = args as {
          project_id: string;
          type?: string;
          source?: string;
          severity?: string;
          limit?: number;
        };
        const result = await getEvents(api, project_id, {
          type,
          source,
          severity,
          limit,
        });
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'resolve_incident': {
        const { incident_id } = args as { incident_id: string };
        const result = await resolveIncident(api, incident_id);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_fix_prompt': {
        const { incident_id } = args as { incident_id: string };
        const result = await getFixPrompt(api, incident_id);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_recent_traces': {
        const { project_id, limit, status } = args as {
          project_id: string;
          limit?: number;
          status?: 'error' | 'ok';
        };
        const result = await getRecentTraces(api, project_id, { limit, status });
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_trace_detail': {
        const { trace_id } = args as { trace_id: string };
        const result = await getTraceDetail(api, trace_id);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_trace_for_incident': {
        const { incident_id } = args as { incident_id: string };
        const result = await getTraceForIncident(api, incident_id);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_service_health': {
        const { project_id } = args as { project_id: string };
        const result = await getServiceHealth(api, project_id);
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'search_events': {
        const { project_id, query, source, limit } = args as {
          project_id: string;
          query: string;
          source?: string;
          limit?: number;
        };
        const result = await searchEvents(api, project_id, query, { source, limit });
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      case 'get_analytics': {
        const { project_id, type, from, to, interval, service_name, limit } = args as {
          project_id: string;
          type: 'timeseries' | 'errors' | 'services' | 'latency' | 'volume';
          from?: string;
          to?: string;
          interval?: string;
          service_name?: string;
          limit?: number;
        };
        const result = await getAnalytics(api, {
          projectId: project_id,
          type,
          from,
          to,
          interval,
          serviceName: service_name,
          limit,
        });
        return {
          content: [{ type: 'text', text: result }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: 'text', text: `Error: ${errorMessage}` }],
      isError: true,
    };
  }
});

// List resources
server.setRequestHandler(ListResourcesRequestSchema, async () => {
  if (!config.projectId) {
    return { resources: [] };
  }

  return {
    resources: [
      {
        uri: 'scanwarp://status',
        name: 'Application Status',
        description:
          'Current health status of your application including monitors, incidents, and provider status',
        mimeType: 'text/plain',
      },
      {
        uri: 'scanwarp://incidents',
        name: 'Active Incidents',
        description: 'List of currently active incidents requiring attention',
        mimeType: 'text/plain',
      },
    ],
  };
});

// Handle resource reads
server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  const { uri } = request.params;

  if (!config.projectId) {
    return {
      contents: [
        {
          uri,
          mimeType: 'text/plain',
          text: 'Error: SCANWARP_PROJECT_ID not configured. Pass --project or set SCANWARP_PROJECT_ID env var.',
        },
      ],
    };
  }

  try {
    switch (uri) {
      case 'scanwarp://status': {
        const status = await getAppStatus(api, config.projectId);
        return {
          contents: [
            {
              uri,
              mimeType: 'text/plain',
              text: status,
            },
          ],
        };
      }

      case 'scanwarp://incidents': {
        const incidents = await getIncidents(api, config.projectId, {
          status: 'open',
        });
        return {
          contents: [
            {
              uri,
              mimeType: 'text/plain',
              text: incidents,
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown resource: ${uri}`);
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    return {
      contents: [
        {
          uri,
          mimeType: 'text/plain',
          text: `Error: ${errorMessage}`,
        },
      ],
    };
  }
});

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('ScanWarp MCP server running on stdio');
  console.error(`Connected to: ${config.serverUrl}`);
  if (config.projectId) {
    console.error(`Default project: ${config.projectId}`);
  }
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
