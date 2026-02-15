/**
 * Public status page.
 * Accessible without auth — shows service health for a project.
 * Designed to be embeddable or shared as a public URL.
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

  const allUp = !health.data?.hasIssues &&
    (monitors.data?.monitors ?? []).every(m => m.status !== 'down');

  return (
    <div className="min-h-screen bg-sand-light text-brown-darker">
      {/* Header */}
      <div className="border-b-[3px] border-brown-dark bg-sand-light">
        <div className="max-w-3xl mx-auto px-4 py-6">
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
        </div>
      </div>

      <div className="max-w-3xl mx-auto px-4 py-8 space-y-8">
        {/* Overall status */}
        <div className={`card p-6 ${allUp ? 'border-accent-green' : 'border-accent-red'}`}>
          <div className="flex items-center gap-3">
            <span className={`w-4 h-4 ${allUp ? 'bg-accent-green' : 'bg-accent-red animate-blink'}`} />
            <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '0.9rem' }}>
              {allUp ? 'All Systems Operational' : 'Some Systems Degraded'}
            </h1>
          </div>
          <p className="text-brown text-sm mt-2 ml-7">
            {allUp
              ? 'Everything is running smoothly.'
              : `${health.data?.issueCount || 0} provider issue(s) detected.`}
          </p>
        </div>

        {/* Service monitors */}
        {monitors.data && monitors.data.monitors.length > 0 && (
          <section>
            <h2 className="section-title mb-3">Service Health</h2>
            <div className="card divide-y divide-sand-dark">
              {monitors.data.monitors.map((m) => (
                <div key={m.id} className="p-4 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className={`w-2.5 h-2.5 ${
                      m.status === 'up' ? 'bg-accent-green' :
                      m.status === 'down' ? 'bg-accent-red animate-blink' :
                      'bg-sand-dark'
                    }`} />
                    <span className="text-sm font-mono">{m.url}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`text-xs font-pixel uppercase ${
                      m.status === 'up' ? 'text-accent-green' :
                      m.status === 'down' ? 'text-accent-red' :
                      'text-brown'
                    }`}>
                      {m.status}
                    </span>
                    {m.last_checked_at && (
                      <span className="text-xs text-brown font-mono">
                        {timeAgo(m.last_checked_at)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Provider status */}
        {health.data && health.data.providers.length > 0 && (
          <section>
            <h2 className="section-title mb-3">External Providers</h2>
            <div className="card divide-y divide-sand-dark">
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

        {/* Footer */}
        <div className="text-center text-xs text-brown font-mono pt-4">
          Powered by ScanWarp · Updated every 30 seconds
        </div>
      </div>
    </div>
  );
}
