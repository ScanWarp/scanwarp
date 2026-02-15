/**
 * Settings page for cloud mode.
 * Sections: Plan & Billing, Projects & API Keys, Team Members
 */

import { useState } from 'react';
import { useAuth, useAuthHeaders } from '../contexts/AuthContext';
import { useFetch } from '../hooks';

interface ProjectWithKey {
  id: string;
  name: string;
  api_key: string | null;
  created_at: string;
}

interface OrgData {
  organization: {
    id: string;
    name: string;
    plan: string;
  };
  members: Array<{ id: string; email: string; role: string }>;
  project_count: number;
}

export function Settings() {
  const { organization, isCloudMode, session, refresh } = useAuth();
  const headers = useAuthHeaders();

  const projects = useFetch(async () => {
    const res = await fetch('/api/projects', { headers });
    if (!res.ok) return { projects: [] };
    return res.json() as Promise<{ projects: ProjectWithKey[] }>;
  }, [session?.access_token]);

  const orgData = useFetch(async () => {
    if (!isCloudMode) return null;
    const res = await fetch('/api/organization', { headers });
    if (!res.ok) return null;
    return res.json() as Promise<OrgData>;
  }, [session?.access_token]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '1rem' }}>Settings</h1>
        <p className="text-brown text-sm mt-2">Manage your plan, projects, and team.</p>
      </div>

      {/* Plan & Billing */}
      {isCloudMode && organization && (
        <PlanSection organization={organization} headers={headers} />
      )}

      {/* Projects & API Keys */}
      <section>
        <h2 className="section-title mb-3">Projects & API Keys</h2>
        <div className="card divide-y divide-sand-dark">
          {projects.data?.projects?.length === 0 && (
            <div className="p-5 text-center text-brown text-sm">No projects yet.</div>
          )}
          {projects.data?.projects?.map((p) => (
            <ProjectRow
              key={p.id}
              project={p}
              headers={headers}
              onRegenerate={projects.refetch}
            />
          ))}
        </div>
      </section>

      {/* Team Members */}
      {isCloudMode && orgData.data && (
        <section>
          <h2 className="section-title mb-3">Team Members</h2>
          <div className="card divide-y divide-sand-dark">
            {orgData.data.members.map((m) => (
              <div key={m.id} className="p-4 flex items-center justify-between">
                <div>
                  <span className="text-sm font-mono">{m.email}</span>
                </div>
                <span className="text-xs font-mono text-brown uppercase">{m.role}</span>
              </div>
            ))}
          </div>
          {organization && organization.plan === 'free' && (
            <p className="text-xs text-brown mt-2">
              Upgrade to Pro or Team to invite team members.
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function PlanSection({ organization, headers }: {
  organization: { plan: string; max_projects: number; max_events_per_day: number; retention_days: number; max_seats: number };
  headers: Record<string, string>;
}) {
  const [upgrading, setUpgrading] = useState(false);

  const planDetails: Record<string, { name: string; price: string; color: string }> = {
    free: { name: 'Free', price: '$0/mo', color: 'text-brown' },
    pro: { name: 'Pro', price: '$9/mo', color: 'text-accent-orange' },
    team: { name: 'Team', price: '$29/mo', color: 'text-accent-blue' },
  };

  const current = planDetails[organization.plan] || planDetails.free;

  async function handleUpgrade(plan: 'pro' | 'team') {
    setUpgrading(true);
    try {
      const res = await fetch('/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          plan,
          success_url: `${window.location.origin}/settings?upgraded=true`,
          cancel_url: `${window.location.origin}/settings`,
        }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      }
    } finally {
      setUpgrading(false);
    }
  }

  async function handleManageBilling() {
    try {
      const res = await fetch('/billing/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ return_url: `${window.location.origin}/settings` }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      }
    } catch {
      // ignore
    }
  }

  return (
    <section>
      <h2 className="section-title mb-3">Plan & Billing</h2>
      <div className="card p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <span className={`font-pixel text-sm ${current.color}`}>{current.name}</span>
            <span className="text-brown text-sm ml-2">({current.price})</span>
          </div>
          {organization.plan !== 'free' && (
            <button onClick={handleManageBilling} className="text-xs font-mono text-accent-orange hover:underline">
              Manage Billing
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
          <LimitCard label="Projects" value={`${organization.max_projects}`} />
          <LimitCard label="Events/Day" value={organization.max_events_per_day.toLocaleString()} />
          <LimitCard label="Retention" value={`${organization.retention_days}d`} />
          <LimitCard label="Seats" value={`${organization.max_seats}`} />
        </div>

        {organization.plan === 'free' && (
          <div className="flex gap-3 mt-4">
            <button onClick={() => handleUpgrade('pro')} disabled={upgrading} className="btn-primary">
              Upgrade to Pro — $9/mo
            </button>
            <button onClick={() => handleUpgrade('team')} disabled={upgrading}
              className="btn-primary" style={{ background: '#4A7FB5' }}>
              Upgrade to Team — $29/mo
            </button>
          </div>
        )}
        {organization.plan === 'pro' && (
          <button onClick={() => handleUpgrade('team')} disabled={upgrading}
            className="btn-primary" style={{ background: '#4A7FB5' }}>
            Upgrade to Team — $29/mo
          </button>
        )}
      </div>
    </section>
  );
}

function LimitCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-sand-light border-[2px] border-brown p-3 text-center">
      <p className="text-[10px] text-brown font-mono uppercase">{label}</p>
      <p className="text-lg font-bold text-brown-darker mt-1">{value}</p>
    </div>
  );
}

function ProjectRow({ project, headers, onRegenerate }: {
  project: ProjectWithKey;
  headers: Record<string, string>;
  onRegenerate: () => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  async function handleRegenerate() {
    if (!confirm('Regenerate API key? The old key will stop working immediately.')) return;
    setRegenerating(true);
    try {
      await fetch(`/api/projects/${project.id}/regenerate-key`, {
        method: 'POST',
        headers,
      });
      onRegenerate();
    } finally {
      setRegenerating(false);
    }
  }

  return (
    <div className="p-4">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-sm font-medium">{project.name}</span>
          <span className="text-xs text-brown ml-2 font-mono">{project.id.slice(0, 8)}...</span>
        </div>
      </div>

      {project.api_key && (
        <div className="mt-2 flex items-center gap-2">
          <code className="text-xs font-mono bg-charcoal text-accent-glow px-2 py-1 flex-1 overflow-hidden">
            {showKey ? project.api_key : project.api_key.slice(0, 6) + '•'.repeat(20)}
          </code>
          <button
            onClick={() => setShowKey(!showKey)}
            className="text-xs font-mono text-brown hover:text-accent-orange"
          >
            {showKey ? 'Hide' : 'Show'}
          </button>
          <button
            onClick={() => { navigator.clipboard.writeText(project.api_key!); }}
            className="text-xs font-mono text-brown hover:text-accent-orange"
          >
            Copy
          </button>
          <button
            onClick={handleRegenerate}
            disabled={regenerating}
            className="text-xs font-mono text-accent-red hover:underline"
          >
            {regenerating ? '...' : 'Regenerate'}
          </button>
        </div>
      )}
    </div>
  );
}
