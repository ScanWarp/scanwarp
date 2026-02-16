import { useState, useMemo } from 'react';
import { api, type ServiceMapNode, type ServiceMapEdge } from '../api';
import { usePolling } from '../hooks';

// ─── Layout helpers ─────────────────────────────────────────────

interface PositionedNode extends ServiceMapNode {
  x: number;
  y: number;
}

function layoutNodes(nodes: ServiceMapNode[]): PositionedNode[] {
  if (nodes.length === 0) return [];

  const W = 800;
  const H = 500;
  const cx = W / 2;
  const cy = H / 2;

  if (nodes.length === 1) {
    return [{ ...nodes[0], x: cx, y: cy }];
  }

  // Sort: highest span_count in the center
  const sorted = [...nodes].sort((a, b) => b.span_count - a.span_count);

  return sorted.map((n, i) => {
    if (i === 0) return { ...n, x: cx, y: cy };
    const angle = ((2 * Math.PI) / (sorted.length - 1)) * (i - 1) - Math.PI / 2;
    const radius = Math.min(W, H) * 0.32;
    return {
      ...n,
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
    };
  });
}

function friendlyDuration(ms: number): string {
  if (ms < 1) return '<1ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

// ─── Component ──────────────────────────────────────────────────

export function ServiceMap() {
  const [projectId, setProjectId] = useState('');

  const projects = usePolling(
    () => fetch('/projects').then((r) => r.json()) as Promise<Array<{ id: string; name: string }>>,
    60000,
  );
  const projectList = Array.isArray(projects.data) ? projects.data : [];
  const activeProjectId = projectId || projectList[0]?.id || '';

  const { data, loading } = usePolling(
    () => activeProjectId
      ? api.getServiceMap({ project_id: activeProjectId })
      : Promise.resolve({ nodes: [], edges: [] }),
    15000,
    [activeProjectId],
  );

  const nodes = data?.nodes ?? [];
  const edges = data?.edges ?? [];

  const positioned = useMemo(() => layoutNodes(nodes), [nodes]);
  const nodeMap = useMemo(() => {
    const m = new Map<string, PositionedNode>();
    for (const n of positioned) m.set(n.service_name, n);
    return m;
  }, [positioned]);

  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);

  const focusNode = selectedNode || hoveredNode;

  // Filter edges to show when a node is focused
  const highlightedEdges = focusNode
    ? edges.filter(e => e.source_service === focusNode || e.target_service === focusNode)
    : edges;

  const totalSpans = nodes.reduce((s, n) => s + n.span_count, 0);
  const totalErrors = nodes.reduce((s, n) => s + n.error_count, 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: 'clamp(0.8rem, 2vw, 1.1rem)' }}>
          Service Map
        </h1>
        <p className="text-sm text-brown mt-1">
          Visualize how your services communicate. Derived from OpenTelemetry span data (last 24h).
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        {projectList.length > 1 && (
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="filter-select"
          >
            {projectList.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        )}
        {nodes.length > 0 && (
          <div className="flex items-center gap-4 ml-auto text-xs font-mono text-brown">
            <span>{nodes.length} service{nodes.length !== 1 ? 's' : ''}</span>
            <span>{totalSpans.toLocaleString()} spans</span>
            {totalErrors > 0 && (
              <span className="text-accent-red">{totalErrors} errors</span>
            )}
          </div>
        )}
      </div>

      {/* Map */}
      {!activeProjectId ? (
        <EmptyState message="No projects found" hint="Create a project and instrument your services with OpenTelemetry." />
      ) : loading && nodes.length === 0 ? (
        <p className="text-brown text-sm">Loading service map...</p>
      ) : nodes.length === 0 ? (
        <EmptyState
          message="No services detected"
          hint="Instrument your app with @scanwarp/instrument or any OTLP exporter to see your service graph."
        />
      ) : (
        <div className="card p-4 overflow-hidden">
          <svg
            viewBox="0 0 800 500"
            className="w-full"
            style={{ minHeight: 400 }}
          >
            <defs>
              <marker
                id="arrowhead"
                markerWidth="8"
                markerHeight="6"
                refX="8"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#6d5537" />
              </marker>
              <marker
                id="arrowhead-error"
                markerWidth="8"
                markerHeight="6"
                refX="8"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#ba4135" />
              </marker>
              <marker
                id="arrowhead-highlight"
                markerWidth="8"
                markerHeight="6"
                refX="8"
                refY="3"
                orient="auto"
              >
                <polygon points="0 0, 8 3, 0 6" fill="#a44200" />
              </marker>
            </defs>

            {/* Edges */}
            {edges.map((edge, i) => {
              const from = nodeMap.get(edge.source_service);
              const to = nodeMap.get(edge.target_service);
              if (!from || !to) return null;

              const isHighlighted = focusNode
                ? edge.source_service === focusNode || edge.target_service === focusNode
                : true;
              const hasErrors = edge.error_count > 0;
              const errorRate = edge.call_count > 0 ? edge.error_count / edge.call_count : 0;

              // Shorten the line so arrow doesn't overlap node
              const dx = to.x - from.x;
              const dy = to.y - from.y;
              const len = Math.sqrt(dx * dx + dy * dy);
              const offset = 42;
              const x2 = to.x - (dx / len) * offset;
              const y2 = to.y - (dy / len) * offset;
              const x1 = from.x + (dx / len) * 34;
              const y1 = from.y + (dy / len) * 34;

              return (
                <g key={i} opacity={isHighlighted ? 1 : 0.15}>
                  <line
                    x1={x1} y1={y1} x2={x2} y2={y2}
                    stroke={
                      isHighlighted && focusNode
                        ? (hasErrors ? '#ba4135' : '#a44200')
                        : (hasErrors ? '#ba4135' : '#6d5537')
                    }
                    strokeWidth={Math.min(4, 1 + Math.log2(edge.call_count + 1))}
                    strokeDasharray={errorRate > 0.5 ? '6,3' : undefined}
                    markerEnd={
                      isHighlighted && focusNode
                        ? (hasErrors ? 'url(#arrowhead-error)' : 'url(#arrowhead-highlight)')
                        : (hasErrors ? 'url(#arrowhead-error)' : 'url(#arrowhead)')
                    }
                  />
                  {/* Edge label */}
                  {isHighlighted && (
                    <text
                      x={(x1 + x2) / 2}
                      y={(y1 + y2) / 2 - 6}
                      textAnchor="middle"
                      fill="#6d5537"
                      fontSize="9"
                      fontFamily="'Space Mono', monospace"
                    >
                      {edge.call_count} call{edge.call_count !== 1 ? 's' : ''} · {friendlyDuration(edge.avg_duration_ms)}
                      {hasErrors ? ` · ${edge.error_count} err` : ''}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Nodes */}
            {positioned.map((node) => {
              const isActive = focusNode === node.service_name;
              const hasErrors = node.error_count > 0;
              const errorRate = node.span_count > 0 ? node.error_count / node.span_count : 0;

              return (
                <g
                  key={node.service_name}
                  transform={`translate(${node.x}, ${node.y})`}
                  onMouseEnter={() => setHoveredNode(node.service_name)}
                  onMouseLeave={() => setHoveredNode(null)}
                  onClick={() => setSelectedNode(
                    selectedNode === node.service_name ? null : node.service_name
                  )}
                  style={{ cursor: 'pointer' }}
                  opacity={focusNode && !isActive && !highlightedEdges.some(
                    e => e.source_service === node.service_name || e.target_service === node.service_name
                  ) ? 0.25 : 1}
                >
                  {/* Node background */}
                  <rect
                    x={-34} y={-22} width={68} height={44} rx={0}
                    fill={
                      isActive ? '#FAF6F0' :
                      errorRate > 0.3 ? '#ba4135' :
                      hasErrors ? '#a44200' :
                      '#5C4A32'
                    }
                    stroke={isActive ? '#a44200' : '#3D2E1C'}
                    strokeWidth={isActive ? 3 : 2}
                  />

                  {/* Service name */}
                  <text
                    textAnchor="middle"
                    y={-4}
                    fill={isActive ? '#3D2E1C' : '#FAF6F0'}
                    fontSize="10"
                    fontFamily="'Space Mono', monospace"
                    fontWeight="bold"
                  >
                    {node.service_name.length > 10
                      ? node.service_name.substring(0, 9) + '…'
                      : node.service_name}
                  </text>

                  {/* Stats line */}
                  <text
                    textAnchor="middle"
                    y={12}
                    fill={isActive ? '#6d5537' : '#D4C4A8'}
                    fontSize="8"
                    fontFamily="'Space Mono', monospace"
                  >
                    {node.span_count} spans · {friendlyDuration(node.avg_duration_ms)}
                  </text>

                  {/* Error indicator */}
                  {hasErrors && (
                    <circle
                      cx={30} cy={-18} r={6}
                      fill="#ba4135"
                      stroke="#3D2E1C"
                      strokeWidth={1}
                    />
                  )}
                  {hasErrors && (
                    <text
                      x={30} y={-15}
                      textAnchor="middle"
                      fill="#FAF6F0"
                      fontSize="7"
                      fontFamily="'Space Mono', monospace"
                    >
                      {node.error_count}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Legend */}
          <div className="flex items-center gap-6 mt-3 pt-3 border-t border-sand-dark text-xs font-mono text-brown">
            <div className="flex items-center gap-2">
              <span className="w-4 h-3 bg-[#5C4A32] border border-[#3D2E1C]" />
              <span>Healthy</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-3 bg-[#a44200] border border-[#3D2E1C]" />
              <span>Has errors</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-3 bg-[#ba4135] border border-[#3D2E1C]" />
              <span>High error rate</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-0 border-t-2 border-[#6d5537]" />
              <span>Calls</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-8 h-0 border-t-2 border-dashed border-[#ba4135]" />
              <span>Error calls</span>
            </div>
          </div>
        </div>
      )}

      {/* Selected node details */}
      {selectedNode && (() => {
        const node = positioned.find(n => n.service_name === selectedNode);
        if (!node) return null;
        const inboundEdges = edges.filter(e => e.target_service === selectedNode);
        const outboundEdges = edges.filter(e => e.source_service === selectedNode);
        const errorRate = node.span_count > 0
          ? ((node.error_count / node.span_count) * 100).toFixed(1)
          : '0';

        return (
          <div className="card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="section-title">{node.service_name}</h2>
              <button
                onClick={() => setSelectedNode(null)}
                className="text-xs text-brown font-mono hover:text-accent-orange"
              >
                Close
              </button>
            </div>

            {/* Stats grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatBox label="Spans" value={node.span_count.toLocaleString()} />
              <StatBox label="Errors" value={String(node.error_count)} accent={node.error_count > 0} />
              <StatBox label="Error Rate" value={`${errorRate}%`} accent={parseFloat(errorRate) > 5} />
              <StatBox label="Avg Latency" value={friendlyDuration(node.avg_duration_ms)} />
            </div>

            {/* Connections */}
            {(inboundEdges.length > 0 || outboundEdges.length > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {inboundEdges.length > 0 && (
                  <div>
                    <h3 className="text-xs font-mono text-brown-dark font-bold mb-2">
                      Inbound ({inboundEdges.length})
                    </h3>
                    {inboundEdges.map((e, i) => (
                      <div key={i} className="flex items-center justify-between text-xs font-mono py-1 border-b border-sand-dark last:border-0">
                        <span className="text-brown-darker">{e.source_service}</span>
                        <span className="text-brown">
                          {e.call_count} calls · {friendlyDuration(e.avg_duration_ms)}
                          {e.error_count > 0 && <span className="text-accent-red ml-1">({e.error_count} err)</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {outboundEdges.length > 0 && (
                  <div>
                    <h3 className="text-xs font-mono text-brown-dark font-bold mb-2">
                      Outbound ({outboundEdges.length})
                    </h3>
                    {outboundEdges.map((e, i) => (
                      <div key={i} className="flex items-center justify-between text-xs font-mono py-1 border-b border-sand-dark last:border-0">
                        <span className="text-brown-darker">{e.target_service}</span>
                        <span className="text-brown">
                          {e.call_count} calls · {friendlyDuration(e.avg_duration_ms)}
                          {e.error_count > 0 && <span className="text-accent-red ml-1">({e.error_count} err)</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

function StatBox({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="bg-sand-dark/30 p-3 border-2 border-brown">
      <p className="text-[0.5rem] font-pixel uppercase text-brown tracking-wider">{label}</p>
      <p className={`text-lg font-mono font-bold mt-1 ${accent ? 'text-accent-red' : 'text-brown-darker'}`}>
        {value}
      </p>
    </div>
  );
}

function EmptyState({ message, hint }: { message: string; hint: string }) {
  return (
    <div className="card p-8 text-center">
      <div className="mb-4">
        <svg viewBox="0 0 24 24" className="w-12 h-12 mx-auto text-brown/30" fill="currentColor">
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="6" r="2.5" />
          <circle cx="18" cy="18" r="2.5" />
          <line x1="8.5" y1="11" x2="15.5" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="8.5" y1="13" x2="15.5" y2="17" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </div>
      <p className="text-brown-dark">{message}</p>
      <p className="text-xs text-brown mt-1">{hint}</p>
    </div>
  );
}
