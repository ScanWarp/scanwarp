/**
 * Public status page.
 * Accessible without auth — shows service health for a project.
 * Designed to be embeddable or shared as a public URL.
 *
 * Features:
 * - Overall status banner with summary counts
 * - Monitor uptime bars (90 day visual history)
 * - External provider status grid
 * - Recent incidents timeline
 */

import { usePolling, timeAgo } from '../hooks';

interface ProviderStatus {
  provider: string;
  displayName: string;
  status: string;
  description: string;
  lastCheckedAt: string;
}

interface HealthData {
  providers: ProviderStatus[];
  hasIssues: boolean;
  issueCount: number;
}

interface MonitorItem {
  id: string;
  url: string;
  status: 'up' | 'down' | 'unknown';
  last_checked_at: string | null;
}

interface UptimeDaySummary {
  date: string;
  total_checks: number;
  up_checks: number;
  down_checks: number;
  avg_response_time_ms: number;
}

interface IncidentItem {
  id: string;
  status: string;
  severity: string;
  diagnosis_text: string | null;
  created_at: string;
  resolved_at: string | null;
}

export function StatusPage() {
  const health = usePolling(async () => {
    const res = await fetch('/provider-status');
    if (!res.ok) return null;
    return res.json() as Promise<HealthData>;
  }, 30000);

  const monitors = usePolling(async () => {
    const res = await fetch('/monitors');
    if (!res.ok) return { monitors: [] };
    return res.json() as Promise<{ monitors: MonitorItem[] }>;
  }, 30000);

  const incidents = usePolling(async () => {
    const res = await fetch('/incidents?limit=10');
    if (!res.ok) return { incidents: [] };
    return res.json() as Promise<{ incidents: IncidentItem[] }>;
  }, 60000);

  const monitorList = monitors.data?.monitors ?? [];
  const incidentList = incidents.data?.incidents ?? [];
  const recentIncidents = incidentList.slice(0, 8);
  const openIncidents = incidentList.filter(i => i.status === 'open');

  const allUp = !health.data?.hasIssues &&
    monitorList.every(m => m.status !== 'down') &&
    openIncidents.length === 0;

  const upCount = monitorList.filter(m => m.status === 'up').length;
  const downCount = monitorList.filter(m => m.status === 'down').length;

  return (
    <div className="min-h-screen bg-sand-light text-brown-darker">
      {/* Header */}
      <div className="border-b-[3px] border-brown-dark bg-sand-light">
        <div className="max-w-3xl mx-auto px-4 py-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <svg width="28" height="28" viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">
                <rect width="28" height="28" fill="#a44200" stroke="#5C4A32" strokeWidth="2" />
                <rect x="6" y="6" width="5" height="5" fill="#FAF6F0" />
                <rect x="14" y="6" width="5" height="5" fill="#FAF6F0" />
                <rect x="6" y="14" width="5" height="5" fill="#FAF6F0" />
              </svg>
              <span className="font-pixel text-[0.85rem] text-brown-darker tracking-[2px]">
                SCANWARP STATUS
              </span>
            </div>
            <span className="text-xs text-brown font-mono">
              Auto-refreshes every 30s
            </span>
          </div>
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
        {/* Overall status banner */}
        <div className={`bg-cream border-[3px] p-6 ${allUp ? 'border-accent-green' : 'border-accent-red'}`}>
          <div className="flex items-center gap-3">
            <span className={`w-4 h-4 ${allUp ? 'bg-accent-green' : 'bg-accent-red animate-blink'}`} />
            <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '0.9rem' }}>
              {allUp ? 'All Systems Operational' : 'Some Systems Degraded'}
            </h1>
          </div>
          <p className="text-brown text-sm mt-2 ml-7">
            {allUp
              ? 'Everything is running smoothly.'
              : openIncidents.length > 0
                ? `${openIncidents.length} open incident(s), ${health.data?.issueCount || 0} provider issue(s).`
                : `${health.data?.issueCount || 0} provider issue(s) detected.`}
          </p>

          {/* Summary counts */}
          {monitorList.length > 0 && (
            <div className="flex gap-4 mt-4 ml-7">
              <span className="text-xs font-mono">
                <span className="text-accent-green font-bold">{upCount}</span> up
              </span>
              {downCount > 0 && (
                <span className="text-xs font-mono">
                  <span className="text-accent-red font-bold">{downCount}</span> down
                </span>
              )}
              <span className="text-xs font-mono">
                <span className="text-brown font-bold">{monitorList.length}</span> monitors
              </span>
              {openIncidents.length > 0 && (
                <span className="text-xs font-mono">
                  <span className="text-accent-orange font-bold">{openIncidents.length}</span> incident(s)
                </span>
              )}
            </div>
          )}
        </div>

        {/* Service monitors with uptime bars */}
        {monitorList.length > 0 && (
          <section>
            <h2 className="section-title mb-3">Service Health</h2>
            <div className="bg-cream border-[3px] border-brown-dark divide-y divide-sand-dark">
              {monitorList.map((m) => (
                <MonitorRow key={m.id} monitor={m} />
              ))}
            </div>
          </section>
        )}

        {/* External provider status */}
        {health.data && health.data.providers.length > 0 && (
          <section>
            <h2 className="section-title mb-3">External Providers</h2>
            <div className="bg-cream border-[3px] border-brown-dark divide-y divide-sand-dark">
              {health.data.providers.map((p) => (
                <div key={p.provider} className="p-4 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className={`w-2.5 h-2.5 ${
                      p.status === 'operational' ? 'bg-accent-green' :
                      p.status === 'degraded' ? 'bg-accent-orange' :
                      'bg-accent-red animate-blink'
                    }`} />
                    <span className="text-sm font-mono">{p.displayName}</span>
                  </div>
                  <div className="text-right">
                    <span className={`text-xs font-pixel uppercase ${
                      p.status === 'operational' ? 'text-accent-green' :
                      p.status === 'degraded' ? 'text-accent-orange' :
                      'text-accent-red'
                    }`}>
                      {p.status}
                    </span>
                    <p className="text-[10px] text-brown mt-0.5">{p.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Recent incidents timeline */}
        <section>
          <h2 className="section-title mb-3">Recent Incidents</h2>
          {recentIncidents.length === 0 ? (
            <div className="bg-cream border-[3px] border-brown-dark p-6 text-center">
              <p className="text-sm text-brown font-mono">No recent incidents. All clear!</p>
            </div>
          ) : (
            <div className="space-y-3">
              {recentIncidents.map((incident) => (
                <IncidentCard key={incident.id} incident={incident} />
              ))}
            </div>
          )}
        </section>

        {/* Footer */}
        <div className="text-center text-xs text-brown font-mono pt-4 pb-8">
          Powered by ScanWarp
        </div>
      </div>
    </div>
  );
}

function MonitorRow({ monitor }: { monitor: MonitorItem }) {
  const uptime = usePolling(async () => {
    const res = await fetch(`/monitors/${monitor.id}/uptime?days=90`);
    if (!res.ok) return { history: [] };
    return res.json() as Promise<{ history: UptimeDaySummary[] }>;
  }, 120000);

  const history = uptime.data?.history ?? [];
  const days = 90;

  // Build a date → summary map
  const historyMap = new Map<string, UptimeDaySummary>();
  for (const h of history) {
    historyMap.set(h.date, h);
  }

  // Generate 90 days of bars using real data
  const today = new Date();
  const bars: Array<{ status: 'up' | 'down' | 'unknown'; uptime: number; tooltip: string }> = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - (days - 1 - i));
    const dateStr = d.toISOString().split('T')[0];
    const summary = historyMap.get(dateStr);

    if (summary) {
      const uptimePct = summary.total_checks > 0
        ? (summary.up_checks / summary.total_checks) * 100
        : 100;
      const status = summary.down_checks > 0
        ? (uptimePct < 50 ? 'down' : 'up')
        : 'up';
      bars.push({
        status: status as 'up' | 'down',
        uptime: uptimePct,
        tooltip: `${dateStr}: ${uptimePct.toFixed(1)}% uptime (${summary.total_checks} checks, avg ${Math.round(summary.avg_response_time_ms)}ms)`,
      });
    } else if (i === days - 1) {
      // Today with no history yet — use current status
      bars.push({ status: monitor.status, uptime: monitor.status === 'up' ? 100 : 0, tooltip: `${dateStr}: ${monitor.status}` });
    } else {
      bars.push({ status: 'unknown', uptime: 0, tooltip: `${dateStr}: no data` });
    }
  }

  // Compute overall uptime percentage
  const totalChecks = history.reduce((sum, h) => sum + h.total_checks, 0);
  const totalUp = history.reduce((sum, h) => sum + h.up_checks, 0);
  const overallUptime = totalChecks > 0 ? ((totalUp / totalChecks) * 100).toFixed(2) : '--';

  return (
    <div className="p-4">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-3">
          <span className={`w-2.5 h-2.5 ${
            monitor.status === 'up' ? 'bg-accent-green' :
            monitor.status === 'down' ? 'bg-accent-red animate-blink' :
            'bg-sand-dark'
          }`} />
          <span className="text-sm font-mono">{monitor.url}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-brown font-mono">
            {overallUptime}% uptime
          </span>
          <span className={`text-xs font-pixel uppercase ${
            monitor.status === 'up' ? 'text-accent-green' :
            monitor.status === 'down' ? 'text-accent-red' :
            'text-brown'
          }`}>
            {monitor.status}
          </span>
          {monitor.last_checked_at && (
            <span className="text-xs text-brown font-mono">
              {timeAgo(monitor.last_checked_at)}
            </span>
          )}
        </div>
      </div>

      {/* Uptime bar — 90 narrow columns with real data */}
      <div className="flex gap-[1px] h-6 items-end">
        {bars.map((bar, i) => (
          <div
            key={i}
            className={`flex-1 min-w-[2px] rounded-[1px] ${
              bar.status === 'up' ? 'bg-accent-green' :
              bar.status === 'down' ? 'bg-accent-red' :
              'bg-sand-dark'
            }`}
            style={{
              height: bar.status === 'down' ? '100%' : bar.status === 'unknown' ? '30%' : '60%',
              opacity: bar.status === 'unknown' ? 0.3 : bar.uptime < 100 && bar.status === 'up' ? 0.7 : 1,
            }}
            title={bar.tooltip}
          />
        ))}
      </div>
      <div className="flex justify-between mt-1">
        <span className="text-[9px] text-brown font-mono">90 days ago</span>
        <span className="text-[9px] text-brown font-mono">Today</span>
      </div>
    </div>
  );
}

function IncidentCard({ incident }: { incident: IncidentItem }) {
  const isResolved = incident.status === 'resolved';
  const duration = incident.resolved_at
    ? Math.round(
        (new Date(incident.resolved_at).getTime() - new Date(incident.created_at).getTime()) / 60000
      )
    : null;

  return (
    <div className={`bg-cream border-[3px] p-4 ${
      isResolved ? 'border-brown-dark' : 'border-accent-red'
    }`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className={`w-2 h-2 ${
              isResolved ? 'bg-accent-green' : 'bg-accent-red animate-blink'
            }`} />
            <span className={`text-[0.4rem] font-pixel uppercase px-1.5 py-0.5 border ${
              incident.severity === 'critical' ? 'border-accent-red text-accent-red' :
              incident.severity === 'high' ? 'border-accent-orange text-accent-orange' :
              incident.severity === 'warning' ? 'border-accent-orange text-accent-orange' :
              'border-brown text-brown'
            }`}>
              {incident.severity}
            </span>
            <span className={`text-[0.4rem] font-pixel uppercase ${
              isResolved ? 'text-accent-green' : 'text-accent-red'
            }`}>
              {isResolved ? 'Resolved' : 'Open'}
            </span>
          </div>
          <p className="text-sm text-brown-darker font-mono truncate">
            {incident.diagnosis_text || 'Investigating...'}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-xs text-brown font-mono">{timeAgo(incident.created_at)}</p>
          {duration !== null && (
            <p className="text-[10px] text-brown font-mono mt-0.5">
              {duration < 60
                ? `${duration}m`
                : `${Math.floor(duration / 60)}h ${duration % 60}m`}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
