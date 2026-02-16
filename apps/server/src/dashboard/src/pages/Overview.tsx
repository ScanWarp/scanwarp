import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Badge } from '../components/Badge';
import { usePolling, timeAgo, useSSE } from '../hooks';

/* Plain-English source names */
const sourceLabels: Record<string, string> = {
  monitor: 'Health Check',
  otel: 'App Code',
  github: 'GitHub',
  stripe: 'Stripe',
  supabase: 'Supabase',
  vercel: 'Vercel',
  'provider-status': 'External Service',
  browser: 'Browser',
};

function friendlySource(source: string) {
  return sourceLabels[source] || source;
}

export function Overview() {
  const monitors = usePolling(() => api.getMonitors(), 15000);
  const incidents = usePolling(() => api.getIncidents({ status: 'open' }), 15000);
  const events = usePolling(() => api.getEvents({ limit: '50' }), 15000);

  // Live event toast state
  const [liveToasts, setLiveToasts] = useState<Array<{
    id: string; message: string; severity: string; source: string; ts: number;
  }>>([]);

  // SSE: real-time event feed
  const onSSEEvent = useCallback((evt: { id: string; message: string; severity: string; source: string }) => {
    setLiveToasts((prev) => [
      { id: evt.id, message: evt.message, severity: evt.severity, source: evt.source, ts: Date.now() },
      ...prev.slice(0, 4), // keep max 5 toasts
    ]);
    // Auto-remove after 8 seconds
    setTimeout(() => {
      setLiveToasts((prev) => prev.filter((t) => t.id !== evt.id));
    }, 8000);
    // Trigger data refresh
    events.refetch();
  }, [events]);

  const onSSEIncident = useCallback(() => {
    incidents.refetch();
  }, [incidents]);

  const { connected: sseConnected } = useSSE({
    projectId: 'default',
    onEvent: onSSEEvent,
    onIncident: onSSEIncident,
  });

  const monitorList = monitors.data?.monitors ?? [];
  const incidentList = incidents.data?.incidents ?? [];
  const eventList = events.data?.events ?? [];

  const healthyCount = monitorList.filter((m) => m.status === 'up').length;
  const downCount = monitorList.filter((m) => m.status === 'down').length;
  const errorEvents = eventList.filter(
    (e) => e.severity === 'critical' || e.severity === 'high',
  );

  /* Overall health summary */
  const allGood = downCount === 0 && incidentList.length === 0 && errorEvents.length === 0;

  return (
    <div className="space-y-8">
      {/* Live event toasts */}
      {liveToasts.length > 0 && (
        <div className="fixed top-16 right-4 z-40 space-y-2 w-80">
          {liveToasts.map((toast) => (
            <div
              key={toast.id}
              className="card p-3 border-accent-orange animate-slide-in"
              style={{ animation: 'slideIn 0.3s ease-out' }}
            >
              <div className="flex items-start gap-2">
                <Badge label={toast.severity} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs truncate">{toast.message}</p>
                  <p className="text-[10px] text-brown mt-0.5 font-mono">{friendlySource(toast.source)} &middot; just now</p>
                </div>
                <button
                  onClick={() => setLiveToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                  className="text-brown text-xs hover:text-accent-orange"
                >&times;</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Hero / Status Banner */}
      <div className={`card p-6 ${allGood ? 'border-accent-green' : 'border-accent-red'}`}>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: 'clamp(0.8rem, 2vw, 1.1rem)' }}>
          {allGood ? 'Everything looks good.' : 'Heads up — some things need attention.'}
        </h1>
        <div className="flex items-center justify-between">
          <p className="text-brown mt-2 text-sm">
            {allGood
              ? 'All your services are running smoothly. ScanWarp is keeping watch.'
              : `ScanWarp found ${downCount > 0 ? `${downCount} service${downCount > 1 ? 's' : ''} offline` : ''}${downCount > 0 && incidentList.length > 0 ? ' and ' : ''}${incidentList.length > 0 ? `${incidentList.length} issue${incidentList.length > 1 ? 's' : ''} to look at` : ''}.`
            }
          </p>
          <span className="flex items-center gap-1.5 text-[10px] font-mono text-brown shrink-0">
            <span className={`w-1.5 h-1.5 ${sseConnected ? 'bg-accent-green animate-blink' : 'bg-sand-dark'}`} />
            {sseConnected ? 'LIVE' : 'CONNECTING'}
          </span>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Services Online" hint="How many of your sites/APIs are responding" value={healthyCount} color="text-accent-green" />
        <StatCard label="Services Offline" hint="Sites or APIs that aren't responding" value={downCount} color={downCount > 0 ? 'text-accent-red' : 'text-brown'} />
        <StatCard label="Open Issues" hint="Problems that haven't been fixed yet" value={incidentList.length} color={incidentList.length > 0 ? 'text-accent-red' : 'text-brown'} />
        <StatCard label="Recent Activity" hint="Things that happened recently" value={eventList.length} color="text-accent-orange" />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Open Issues */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="section-title">Open Issues</h2>
              <p className="text-xs text-brown mt-1">Problems ScanWarp detected that need your attention</p>
            </div>
            <Link to="/incidents" className="link-brand text-xs">View all</Link>
          </div>
          <div className="card divide-y divide-sand-dark">
            {incidentList.length === 0 ? (
              <div className="p-5 text-center">
                <p className="text-brown text-sm">No open issues — you're in the clear!</p>
              </div>
            ) : (
              incidentList.slice(0, 5).map((inc) => (
                <Link key={inc.id} to={`/incidents/${inc.id}`} className="flex items-center justify-between p-4 hover:bg-sand-dark/30 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Badge label={inc.severity} />
                    <span className="text-sm truncate">{inc.diagnosis_text?.slice(0, 80) || `Issue with ${inc.events.length} related event${inc.events.length > 1 ? 's' : ''}`}</span>
                  </div>
                  <span className="text-xs text-brown shrink-0 ml-3 font-mono">{timeAgo(inc.created_at)}</span>
                </Link>
              ))
            )}
          </div>
        </section>

        {/* Service Health */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="section-title">Service Health</h2>
              <p className="text-xs text-brown mt-1">Sites and APIs that ScanWarp is checking on</p>
            </div>
            <Link to="/monitors" className="link-brand text-xs">View all</Link>
          </div>
          <div className="card divide-y divide-sand-dark">
            {monitorList.length === 0 ? (
              <div className="p-5 text-center">
                <p className="text-brown text-sm">No health checks set up yet.</p>
                <p className="text-xs text-brown mt-1">Run <code className="text-accent-orange font-mono bg-accent-orange/10 px-1.5 py-0.5">scanwarp init</code> to get started.</p>
              </div>
            ) : (
              monitorList.map((m) => (
                <Link key={m.id} to={`/monitors/${m.id}`} className="flex items-center justify-between p-4 hover:bg-sand-dark/30 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-2 h-2 shrink-0 ${
                        m.status === 'up' ? 'bg-accent-green' : m.status === 'down' ? 'bg-accent-red animate-blink' : 'bg-sand-dark'
                      }`}
                      title={m.status === 'up' ? 'Responding normally' : m.status === 'down' ? 'Not responding' : 'Haven\'t checked yet'}
                    />
                    <span className="text-sm font-mono truncate">{m.url}</span>
                  </div>
                  <span className="text-xs text-brown shrink-0 ml-3 font-mono">{m.last_checked_at ? `checked ${timeAgo(m.last_checked_at)}` : 'not checked yet'}</span>
                </Link>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Analytics: Event Volume Chart */}
      <EventVolumeChart />

      {/* Analytics: Top Errors */}
      <TopErrorsTable />

      {/* Recent problems */}
      {errorEvents.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="section-title">Recent Problems</h2>
              <p className="text-xs text-brown mt-1">High-priority errors ScanWarp caught recently</p>
            </div>
            <Link to="/events" className="link-brand text-xs">View all activity</Link>
          </div>
          <div className="card divide-y divide-sand-dark">
            {errorEvents.slice(0, 5).map((e) => (
              <div key={e.id} className="p-4 flex items-start gap-3">
                <Badge label={e.type} />
                <div className="min-w-0">
                  <p className="text-sm">{e.message}</p>
                  <p className="text-xs text-brown mt-1">from <span className="text-brown-dark font-mono">{friendlySource(e.source)}</span> · {timeAgo(e.created_at)}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function StatCard({ label, hint, value, color }: { label: string; hint: string; value: number; color: string }) {
  return (
    <div className="stat-card" title={hint}>
      <p className="text-xs text-brown font-medium">{label}</p>
      <p className={`text-2xl font-bold mt-1.5 ${color}`}>{value}</p>
      <p className="text-[11px] text-brown mt-1">{hint}</p>
    </div>
  );
}

/**
 * Event volume bar chart — events per hour over the last 24h.
 * Rendered as inline SVG, no charting library needed.
 */
function EventVolumeChart() {
  const [buckets, setBuckets] = useState<Array<{ bucket: string; count: number }>>([]);

  useEffect(() => {
    const now = new Date();
    const from = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    api.getEventTimeSeries({
      project_id: 'default',
      interval: '1h',
      from: from.toISOString(),
      to: now.toISOString(),
    }).then((res) => setBuckets(res.buckets || [])).catch(() => {});
  }, []);

  if (buckets.length === 0) return null;

  const maxCount = Math.max(...buckets.map((b) => b.count), 1);
  const barWidth = 100 / buckets.length;
  const chartHeight = 120;

  return (
    <section>
      <div className="mb-3">
        <h2 className="section-title">Event Volume</h2>
        <p className="text-xs text-brown mt-1">Events per hour over the last 24 hours</p>
      </div>
      <div className="card p-4">
        <svg viewBox={`0 0 ${buckets.length * 20} ${chartHeight}`} className="w-full" style={{ height: chartHeight }}>
          {buckets.map((b, i) => {
            const barH = (b.count / maxCount) * (chartHeight - 20);
            return (
              <g key={i}>
                <rect
                  x={i * 20 + 2}
                  y={chartHeight - barH - 10}
                  width={barWidth > 1 ? 16 : barWidth * 18}
                  height={barH}
                  rx={2}
                  className="fill-accent-orange"
                  opacity={0.8}
                >
                  <title>{`${b.bucket}: ${b.count} events`}</title>
                </rect>
              </g>
            );
          })}
        </svg>
        <div className="flex justify-between text-[10px] text-brown mt-1 font-mono">
          <span>24h ago</span>
          <span>now</span>
        </div>
      </div>
    </section>
  );
}

/**
 * Top errors table — top 5 error fingerprints with count and last seen.
 */
function TopErrorsTable() {
  const [errors, setErrors] = useState<Array<{ fingerprint: string; message: string; count: number; last_seen: string }>>([]);

  useEffect(() => {
    const now = new Date();
    const from = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    api.getTopErrors({
      project_id: 'default',
      from: from.toISOString(),
      to: now.toISOString(),
      limit: '5',
    }).then((res) => setErrors(res.errors || [])).catch(() => {});
  }, []);

  if (errors.length === 0) return null;

  return (
    <section>
      <div className="mb-3">
        <h2 className="section-title">Top Errors</h2>
        <p className="text-xs text-brown mt-1">Most frequent errors in the last 24 hours</p>
      </div>
      <div className="card divide-y divide-sand-dark">
        {errors.map((err) => (
          <div key={err.fingerprint} className="p-4 flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm truncate">{err.message}</p>
              <p className="text-xs text-brown mt-1 font-mono">{err.fingerprint.substring(0, 12)}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-sm font-bold text-accent-red">{err.count}x</p>
              <p className="text-[10px] text-brown">{timeAgo(err.last_seen)}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
