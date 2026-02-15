/**
 * Usage / Costs page for cloud mode.
 * Shows daily event usage vs limits, plan comparison.
 */

import { useAuth, useAuthHeaders } from '../contexts/AuthContext';
import { usePolling } from '../hooks';

interface UsageData {
  events: { used: number; limit: number; percent: number };
  spans: { used: number };
  plan: string;
  retention_days: number;
  check_interval: number;
}

const PLAN_COMPARISON = [
  { feature: 'Projects', free: '1', pro: '5', team: '20' },
  { feature: 'Events/Day', free: '10,000', pro: '100,000', team: '1,000,000' },
  { feature: 'Retention', free: '24 hours', pro: '30 days', team: '90 days' },
  { feature: 'Team Members', free: '1', pro: '5', team: '20' },
  { feature: 'Check Interval', free: '5 min', pro: '1 min', team: '30 sec' },
  { feature: 'AI Diagnosis', free: '✓', pro: '✓', team: '✓' },
  { feature: 'MCP Tools', free: '✓', pro: '✓', team: '✓' },
  { feature: 'SSE Real-time', free: '—', pro: '✓', team: '✓' },
  { feature: 'Price', free: 'Free', pro: '$9/mo', team: '$29/mo' },
];

export function Usage() {
  const { organization, isCloudMode, session } = useAuth();
  const headers = useAuthHeaders();

  // In self-hosted mode, show simplified usage
  if (!isCloudMode) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '1rem' }}>Usage</h1>
          <p className="text-brown text-sm mt-2">Self-hosted mode — no usage limits.</p>
        </div>
        <div className="card p-6">
          <p className="text-sm text-brown">
            You're running ScanWarp in self-hosted mode. There are no event limits or retention caps.
            Data is retained until you manually clean it up.
          </p>
        </div>
      </div>
    );
  }

  return <CloudUsage headers={headers} organization={organization} accessToken={session?.access_token} />;
}

function CloudUsage({ headers, organization, accessToken }: {
  headers: Record<string, string>;
  organization: { plan: string } | null;
  accessToken?: string;
}) {
  // We need a project ID — get the first project
  const projects = usePolling(async () => {
    const res = await fetch('/api/projects', { headers });
    if (!res.ok) return { projects: [] };
    return res.json() as Promise<{ projects: Array<{ id: string; name: string }> }>;
  }, 30000, [accessToken]);

  const firstProject = projects.data?.projects?.[0];

  const usage = usePolling(async () => {
    if (!firstProject) return null;
    const res = await fetch(`/api/usage?project_id=${firstProject.id}`, { headers });
    if (!res.ok) return null;
    return res.json() as Promise<UsageData>;
  }, 15000, [firstProject?.id, accessToken]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '1rem' }}>Usage & Costs</h1>
        <p className="text-brown text-sm mt-2">
          Monitor your event usage and plan limits.
        </p>
      </div>

      {/* Current usage */}
      {usage.data && (
        <section>
          <h2 className="section-title mb-3">Today's Usage</h2>
          <div className="card p-6 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-brown">Events</span>
              <span className="text-sm font-mono">
                <span className="text-brown-darker font-bold">{usage.data.events.used.toLocaleString()}</span>
                <span className="text-brown"> / {usage.data.events.limit.toLocaleString()}</span>
              </span>
            </div>

            {/* Progress bar */}
            <div className="w-full h-4 bg-sand-dark border-[2px] border-brown relative">
              <div
                className={`h-full transition-all duration-500 ${
                  usage.data.events.percent >= 90 ? 'bg-accent-red' :
                  usage.data.events.percent >= 70 ? 'bg-accent-orange' :
                  'bg-accent-green'
                }`}
                style={{ width: `${Math.min(usage.data.events.percent, 100)}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div className="text-center">
                <p className="text-[10px] text-brown font-mono uppercase">Plan</p>
                <p className="text-lg font-bold text-accent-orange capitalize mt-1">{usage.data.plan}</p>
              </div>
              <div className="text-center">
                <p className="text-[10px] text-brown font-mono uppercase">Retention</p>
                <p className="text-lg font-bold text-brown-darker mt-1">{usage.data.retention_days}d</p>
              </div>
              <div className="text-center">
                <p className="text-[10px] text-brown font-mono uppercase">Spans Today</p>
                <p className="text-lg font-bold text-brown-darker mt-1">{usage.data.spans.used.toLocaleString()}</p>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Plan comparison */}
      <section>
        <h2 className="section-title mb-3">Plan Comparison</h2>
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b-[3px] border-brown-dark bg-sand">
                <th className="text-left p-3 font-mono text-xs text-brown">Feature</th>
                <th className={`text-center p-3 font-mono text-xs ${organization?.plan === 'free' ? 'text-accent-orange' : 'text-brown'}`}>Free</th>
                <th className={`text-center p-3 font-mono text-xs ${organization?.plan === 'pro' ? 'text-accent-orange' : 'text-brown'}`}>Pro</th>
                <th className={`text-center p-3 font-mono text-xs ${organization?.plan === 'team' ? 'text-accent-orange' : 'text-brown'}`}>Team</th>
              </tr>
            </thead>
            <tbody>
              {PLAN_COMPARISON.map((row) => (
                <tr key={row.feature} className="border-b border-sand-dark">
                  <td className="p-3 font-mono text-xs text-brown-darker">{row.feature}</td>
                  <td className={`text-center p-3 font-mono text-xs ${organization?.plan === 'free' ? 'font-bold text-brown-darker' : 'text-brown'}`}>{row.free}</td>
                  <td className={`text-center p-3 font-mono text-xs ${organization?.plan === 'pro' ? 'font-bold text-brown-darker' : 'text-brown'}`}>{row.pro}</td>
                  <td className={`text-center p-3 font-mono text-xs ${organization?.plan === 'team' ? 'font-bold text-brown-darker' : 'text-brown'}`}>{row.team}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
