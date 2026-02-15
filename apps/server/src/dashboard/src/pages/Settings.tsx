/**
 * Settings page.
 * Sections: Plan & Billing, Projects & API Keys, Notification Channels, Team Members
 */

import { useState } from 'react';
import { useAuth, useAuthHeaders } from '../contexts/AuthContext';
import { useFetch, usePolling } from '../hooks';
import { api } from '../api';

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

      {/* Notification Channels */}
      <NotificationChannelsSection headers={headers} projectId={projects.data?.projects?.[0]?.id} />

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

interface NotificationChannel {
  id: string;
  project_id: string;
  type: 'discord' | 'slack' | 'email';
  webhook_url: string;
  enabled: boolean;
  created_at: string;
}

function NotificationChannelsSection({ headers, projectId }: {
  headers: Record<string, string>;
  projectId?: string;
}) {
  const [addType, setAddType] = useState<'discord' | 'slack' | 'email' | ''>('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [testingId, setTestingId] = useState('');

  const channels = usePolling(
    async () => {
      if (!projectId) return [];
      const res = await fetch(`/notifications/channels?project_id=${projectId}`, { headers });
      if (!res.ok) return [];
      return res.json() as Promise<NotificationChannel[]>;
    },
    30000,
    [projectId],
  );

  const channelList = Array.isArray(channels.data) ? channels.data : [];

  async function handleCreate() {
    if (!addType || !webhookUrl.trim() || !projectId) return;
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/notifications/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ project_id: projectId, type: addType, webhook_url: webhookUrl }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || 'Failed to create channel');
        return;
      }
      setWebhookUrl('');
      setAddType('');
      channels.refetch();
    } catch {
      setError('Failed to connect to server');
    } finally {
      setCreating(false);
    }
  }

  async function handleToggle(id: string, enabled: boolean) {
    await fetch(`/notifications/channels/${id}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ enabled: !enabled }),
    });
    channels.refetch();
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this notification channel?')) return;
    await fetch(`/notifications/channels/${id}`, {
      method: 'DELETE',
      headers,
    });
    channels.refetch();
  }

  async function handleTest(id: string) {
    setTestingId(id);
    try {
      await fetch(`/notifications/channels/${id}/test`, { method: 'POST', headers });
    } finally {
      setTestingId('');
    }
  }

  const typeLabels: Record<string, string> = {
    discord: 'Discord',
    slack: 'Slack',
    email: 'Email',
  };

  const typePlaceholders: Record<string, string> = {
    discord: 'https://discord.com/api/webhooks/...',
    slack: 'https://hooks.slack.com/services/...',
    email: 'alerts@yourteam.com',
  };

  return (
    <section>
      <h2 className="section-title mb-3">Notification Channels</h2>

      {/* Existing channels */}
      <div className="card divide-y divide-sand-dark">
        {channelList.length === 0 && !addType && (
          <div className="p-5 text-center text-brown text-sm">
            No notification channels configured yet.
          </div>
        )}
        {channelList.map((ch) => (
          <div key={ch.id} className="p-4 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className={`text-[0.45rem] font-pixel uppercase px-1.5 py-0.5 border ${
                  ch.type === 'discord' ? 'border-[#5865F2] text-[#5865F2]' :
                  ch.type === 'slack' ? 'border-[#4A154B] text-[#4A154B]' :
                  'border-accent-orange text-accent-orange'
                }`}>
                  {typeLabels[ch.type]}
                </span>
                <span className={`w-2 h-2 rounded-full ${ch.enabled ? 'bg-accent-green' : 'bg-sand-dark'}`} />
                <span className="text-xs text-brown font-mono">
                  {ch.enabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>
              <p className="text-xs font-mono text-brown mt-1 truncate">
                {ch.type === 'email' ? ch.webhook_url : ch.webhook_url.substring(0, 50) + '...'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleTest(ch.id)}
                disabled={testingId === ch.id}
                className="text-xs font-mono text-brown hover:text-accent-orange"
              >
                {testingId === ch.id ? 'Sending...' : 'Test'}
              </button>
              <button
                onClick={() => handleToggle(ch.id, ch.enabled)}
                className="text-xs font-mono text-brown hover:text-accent-orange"
              >
                {ch.enabled ? 'Disable' : 'Enable'}
              </button>
              <button
                onClick={() => handleDelete(ch.id)}
                className="text-xs font-mono text-accent-red hover:underline"
              >
                Delete
              </button>
            </div>
          </div>
        ))}

        {/* Add channel form */}
        {addType ? (
          <div className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-brown-dark">
                Add {typeLabels[addType]} channel
              </span>
              <button onClick={() => { setAddType(''); setError(''); }} className="text-xs text-brown hover:text-accent-orange ml-auto">
                Cancel
              </button>
            </div>
            <input
              type={addType === 'email' ? 'email' : 'url'}
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={typePlaceholders[addType]}
              className="w-full bg-cream border-[2px] border-brown-dark px-3 py-2 text-xs font-mono focus:outline-none focus:border-accent-orange"
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
            {error && (
              <p className="text-xs text-accent-red font-mono">{error}</p>
            )}
            <button
              onClick={handleCreate}
              disabled={creating || !webhookUrl.trim()}
              className="btn-primary"
            >
              {creating ? 'Creating...' : 'Add Channel'}
            </button>
          </div>
        ) : (
          <div className="p-4 flex items-center gap-2">
            <button onClick={() => setAddType('discord')} className="text-xs font-mono text-accent-orange hover:underline">
              + Discord
            </button>
            <button onClick={() => setAddType('slack')} className="text-xs font-mono text-accent-orange hover:underline">
              + Slack
            </button>
            <button onClick={() => setAddType('email')} className="text-xs font-mono text-accent-orange hover:underline">
              + Email
            </button>
          </div>
        )}
      </div>
    </section>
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
