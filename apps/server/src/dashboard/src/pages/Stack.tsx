import { usePolling, timeAgo } from '../hooks';
import { api } from '../api';

// ─── Types ──────────────────────────────────────────────────────

type IntegrationStatus = 'active' | 'configured' | 'available' | 'coming_soon';
type Category = 'monitoring' | 'hosting' | 'database' | 'payments' | 'devtools' | 'auth' | 'email';

interface IntegrationDef {
  id: string;
  name: string;
  description: string;
  category: Category;
  icon: React.FC<{ className?: string }>;
  source?: string;       // event source key (for active detection)
  configKey?: string;     // key in configured map
  docsHint?: string;      // setup hint text
  comingSoon?: boolean;
}

interface StackData {
  sourceActivity: Record<string, { count: number; lastEventAt: string }>;
  configured: Record<string, boolean>;
  providers: Record<string, { status: string; displayName: string }>;
}

// ─── SVG Icons (retro geometric style) ──────────────────────────

function VercelIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <polygon points="12,2 22,20 2,20" />
    </svg>
  );
}

function SupabaseIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M13.5 21.5c-.3.4-.9.1-.9-.4V13h7.3c.7 0 1.1.8.6 1.3L13.5 21.5z" opacity={0.6} />
      <path d="M10.5 2.5c.3-.4.9-.1.9.4V11H4.1c-.7 0-1.1-.8-.6-1.3L10.5 2.5z" />
    </svg>
  );
}

function StripeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M12 9c-2 0-3 .5-3 1.5s1 1.5 3 2c2 .5 3 1 3 2s-1 1.5-3 1.5" stroke="#FAF6F0" strokeWidth="1.5" fill="none" />
    </svg>
  );
}

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6C9 6 7 8.2 7 11c0 2.2 1.4 4 3.4 4.7.2 0 .3-.1.3-.2v-.8c-1.4.3-1.7-.7-1.7-.7-.2-.6-.6-.8-.6-.8-.5-.3 0-.3 0-.3.5 0 .8.5.8.5.5.8 1.2.6 1.5.4 0-.3.2-.6.3-.7-1.1-.1-2.3-.5-2.3-2.4 0-.5.2-1 .5-1.3 0-.1-.2-.6.1-1.3 0 0 .4-.1 1.4.5.4-.1.8-.2 1.3-.2s.9.1 1.3.2c1-.6 1.4-.5 1.4-.5.3.7.1 1.2.1 1.3.3.3.5.8.5 1.3 0 1.9-1.2 2.3-2.3 2.4.2.2.3.5.3.9v1.3c0 .1.1.3.3.2C16.6 15 18 13.2 18 11c0-2.8-2-5-6-5z" fill="#FAF6F0" />
    </svg>
  );
}

function OtelIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <line x1="8.5" y1="11" x2="15.5" y2="7" stroke="currentColor" strokeWidth="1.5" />
      <line x1="8.5" y1="13" x2="15.5" y2="17" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function BrowserIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="3" y1="9" x2="21" y2="9" stroke="#FAF6F0" strokeWidth="1" />
      <circle cx="6" cy="6.5" r="1" fill="#FAF6F0" />
      <circle cx="9" cy="6.5" r="1" fill="#FAF6F0" />
    </svg>
  );
}

function HealthIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M3 12h4l3-8 4 16 3-8h4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round" />
    </svg>
  );
}

function CloudIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M6 18h12a5 5 0 00.5-10A7 7 0 005.5 9.5 4 4 0 006 18z" />
    </svg>
  );
}

function DatabaseIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6" />
      <path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" opacity={0.6} />
    </svg>
  );
}

function KeyIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <circle cx="8" cy="15" r="5" />
      <path d="M12 11l8-8m-2 0h2v2" stroke="currentColor" strokeWidth="2" fill="none" />
    </svg>
  );
}

function MailIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" stroke="#FAF6F0" strokeWidth="1.5" fill="none" />
    </svg>
  );
}

function RailwayIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="7" y="3" width="10" height="18" rx="2" />
      <line x1="7" y1="8" x2="17" y2="8" stroke="#FAF6F0" strokeWidth="1" />
      <line x1="7" y1="13" x2="17" y2="13" stroke="#FAF6F0" strokeWidth="1" />
      <line x1="7" y1="18" x2="17" y2="18" stroke="#FAF6F0" strokeWidth="1" />
    </svg>
  );
}

function BoltIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
    </svg>
  );
}

function CodeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2">
      <polyline points="8,6 2,12 8,18" />
      <polyline points="16,6 22,12 16,18" />
      <line x1="14" y1="4" x2="10" y2="20" />
    </svg>
  );
}

function MobileIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <circle cx="12" cy="18" r="1.5" fill="#FAF6F0" />
      <line x1="9" y1="5" x2="15" y2="5" stroke="#FAF6F0" strokeWidth="1" />
    </svg>
  );
}

function ListIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <line x1="7" y1="9" x2="17" y2="9" stroke="#FAF6F0" strokeWidth="1.5" />
      <line x1="7" y1="13" x2="14" y2="13" stroke="#FAF6F0" strokeWidth="1.5" />
      <line x1="7" y1="17" x2="11" y2="17" stroke="#FAF6F0" strokeWidth="1.5" />
    </svg>
  );
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M12 2L4 6v5c0 5.5 3.4 10.7 8 12 4.6-1.3 8-6.5 8-12V6l-8-4z" />
      <path d="M9 12l2 2 4-4" stroke="#FAF6F0" strokeWidth="2" fill="none" />
    </svg>
  );
}

function FireIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M12 2c-1 4-4 6-4 10a4 4 0 008 0c0-4-3-6-4-10z" />
      <path d="M12 14c-.5 2-2 3-2 5a2 2 0 004 0c0-2-1.5-3-2-5z" fill="#FAF6F0" opacity={0.5} />
    </svg>
  );
}

// ─── Integration Catalog ────────────────────────────────────────

const INTEGRATIONS: IntegrationDef[] = [
  // Monitoring (supported)
  { id: 'otel', name: 'OpenTelemetry', description: 'App traces & spans', category: 'monitoring', icon: OtelIcon, source: 'otel', configKey: 'otel', docsHint: 'npm install @scanwarp/instrument' },
  { id: 'browser', name: 'Browser SDK', description: 'Frontend error tracking', category: 'monitoring', icon: BrowserIcon, source: 'browser', configKey: 'browser', docsHint: 'npm install @scanwarp/browser' },
  { id: 'monitor', name: 'Health Checks', description: 'HTTP uptime monitoring', category: 'monitoring', icon: HealthIcon, source: 'monitor', configKey: 'monitor', docsHint: 'Add monitors in the Health tab' },

  // Hosting (supported + coming soon)
  { id: 'vercel', name: 'Vercel', description: 'Hosting & serverless', category: 'hosting', icon: VercelIcon, source: 'vercel', configKey: 'vercel', docsHint: 'Log drain → /ingest/vercel' },
  { id: 'cloudflare', name: 'Cloudflare', description: 'CDN, Workers & Pages', category: 'hosting', icon: CloudIcon, comingSoon: true },
  { id: 'railway', name: 'Railway', description: 'App deployments', category: 'hosting', icon: RailwayIcon, comingSoon: true },
  { id: 'flyio', name: 'Fly.io', description: 'Edge compute', category: 'hosting', icon: BoltIcon, comingSoon: true },
  { id: 'render', name: 'Render', description: 'Simple hosting', category: 'hosting', icon: CloudIcon, comingSoon: true },
  { id: 'netlify', name: 'Netlify', description: 'JAMstack hosting', category: 'hosting', icon: CloudIcon, comingSoon: true },

  // Database & Backend (supported + coming soon)
  { id: 'supabase', name: 'Supabase', description: 'Postgres & Auth', category: 'database', icon: SupabaseIcon, source: 'supabase', configKey: 'supabase', docsHint: 'Set SUPABASE_PROJECT_REF + SUPABASE_SERVICE_KEY' },
  { id: 'neon', name: 'Neon', description: 'Serverless Postgres', category: 'database', icon: DatabaseIcon, comingSoon: true },
  { id: 'planetscale', name: 'PlanetScale', description: 'Serverless MySQL', category: 'database', icon: DatabaseIcon, comingSoon: true },
  { id: 'turso', name: 'Turso', description: 'SQLite at the edge', category: 'database', icon: DatabaseIcon, comingSoon: true },
  { id: 'upstash', name: 'Upstash', description: 'Redis & Kafka', category: 'database', icon: BoltIcon, comingSoon: true },
  { id: 'firebase', name: 'Firebase', description: 'Google BaaS', category: 'database', icon: FireIcon, comingSoon: true },
  { id: 'convex', name: 'Convex', description: 'Reactive backend', category: 'database', icon: BoltIcon, comingSoon: true },

  // Payments (supported)
  { id: 'stripe', name: 'Stripe', description: 'Payments & billing', category: 'payments', icon: StripeIcon, source: 'stripe', configKey: 'stripe', docsHint: 'Webhook → /ingest/stripe' },

  // DevTools (supported + coming soon)
  { id: 'github', name: 'GitHub', description: 'CI/CD & security alerts', category: 'devtools', icon: GitHubIcon, source: 'github', configKey: 'github', docsHint: 'Webhook → /ingest/github' },
  { id: 'linear', name: 'Linear', description: 'Issue tracking', category: 'devtools', icon: ListIcon, comingSoon: true },
  { id: 'expo', name: 'Expo', description: 'React Native', category: 'devtools', icon: MobileIcon, comingSoon: true },

  // Auth (coming soon)
  { id: 'clerk', name: 'Clerk', description: 'Authentication', category: 'auth', icon: KeyIcon, comingSoon: true },

  // Email (coming soon)
  { id: 'resend', name: 'Resend', description: 'Email API', category: 'email', icon: MailIcon, comingSoon: true },
  { id: 'sentry', name: 'Sentry', description: 'Error tracking import', category: 'monitoring', icon: ShieldIcon, comingSoon: true },
];

const CATEGORY_LABELS: Record<Category, string> = {
  monitoring: 'Monitoring',
  hosting: 'Hosting & Infrastructure',
  database: 'Database & Backend',
  payments: 'Payments',
  devtools: 'DevTools',
  auth: 'Auth',
  email: 'Email',
};

const CATEGORY_ORDER: Category[] = ['monitoring', 'hosting', 'database', 'payments', 'devtools', 'auth', 'email'];

// ─── Status helpers ─────────────────────────────────────────────

function getStatus(def: IntegrationDef, data: StackData | null): IntegrationStatus {
  if (def.comingSoon) return 'coming_soon';
  if (!data) return 'available';

  const hasActivity = def.source && data.sourceActivity[def.source];
  if (hasActivity) return 'active';

  const isConfigured = def.configKey && data.configured[def.configKey];
  if (isConfigured) return 'configured';

  return 'available';
}

const STATUS_CONFIG: Record<IntegrationStatus, { label: string; dotClass: string; borderClass: string; badgeClass: string }> = {
  active: {
    label: 'Active',
    dotClass: 'bg-accent-green',
    borderClass: 'border-l-accent-green',
    badgeClass: 'bg-accent-green/10 text-accent-green border-accent-green',
  },
  configured: {
    label: 'Configured',
    dotClass: 'bg-accent-orange',
    borderClass: 'border-l-accent-orange',
    badgeClass: 'bg-accent-orange/10 text-accent-orange border-accent-orange',
  },
  available: {
    label: 'Available',
    dotClass: 'bg-sand-dark',
    borderClass: 'border-l-sand-dark',
    badgeClass: 'bg-sand-dark/30 text-brown border-brown-dark',
  },
  coming_soon: {
    label: 'Coming Soon',
    dotClass: 'bg-sand-dark',
    borderClass: 'border-l-sand-dark',
    badgeClass: 'bg-sand-dark/30 text-brown border-brown-dark',
  },
};

// ─── Components ─────────────────────────────────────────────────

export function Stack() {
  const stack = usePolling(() => api.getStack(), 30000);
  const data = stack.data as StackData | null;

  const integrations = INTEGRATIONS.map(def => ({
    ...def,
    status: getStatus(def, data),
  }));

  const activeCount = integrations.filter(i => i.status === 'active').length;
  const configuredCount = integrations.filter(i => i.status === 'configured').length;
  const comingSoonCount = integrations.filter(i => i.status === 'coming_soon').length;

  const grouped = CATEGORY_ORDER.map(cat => ({
    category: cat,
    label: CATEGORY_LABELS[cat],
    items: integrations.filter(i => i.category === cat),
  })).filter(g => g.items.length > 0);

  return (
    <div className="space-y-8">
      {/* Hero */}
      <div className="card p-6">
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: 'clamp(0.7rem, 2vw, 1rem)' }}>
          Your Stack
        </h1>
        <p className="text-brown text-sm mt-2">
          Services ScanWarp is watching for you. Connect your stack to get full observability.
        </p>
        <div className="flex items-center gap-6 mt-4">
          <StatusPill dot="bg-accent-green" label={`${activeCount} active`} />
          <StatusPill dot="bg-accent-orange" label={`${configuredCount} configured`} />
          <StatusPill dot="bg-sand-dark" label={`${comingSoonCount} coming soon`} />
        </div>
      </div>

      {/* Category sections */}
      {grouped.map(group => (
        <section key={group.category}>
          <h2 className="section-title mb-3">{group.label}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {group.items.map(item => (
              <IntegrationCard
                key={item.id}
                def={item}
                status={item.status}
                activity={data?.sourceActivity[item.source || ''] || null}
                providerStatus={data?.providers[item.id] || null}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function StatusPill({ dot, label }: { dot: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`w-2.5 h-2.5 rounded-sm ${dot}`} />
      <span className="text-xs text-brown font-mono">{label}</span>
    </div>
  );
}

function IntegrationCard({
  def,
  status,
  activity,
  providerStatus,
}: {
  def: IntegrationDef & { status: IntegrationStatus };
  status: IntegrationStatus;
  activity: { count: number; lastEventAt: string } | null;
  providerStatus: { status: string; displayName: string } | null;
}) {
  const config = STATUS_CONFIG[status];
  const isComingSoon = status === 'coming_soon';
  const Icon = def.icon;

  return (
    <div
      className={`card border-l-[4px] ${config.borderClass} ${isComingSoon ? 'opacity-50' : ''}`}
    >
      <div className="p-4">
        {/* Header: Icon + Name + Badge */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-9 h-9 flex items-center justify-center rounded ${
              isComingSoon ? 'bg-sand-dark/40 text-brown' :
              status === 'active' ? 'bg-accent-green/10 text-accent-green' :
              status === 'configured' ? 'bg-accent-orange/10 text-accent-orange' :
              'bg-sand-dark/30 text-brown'
            }`}>
              <Icon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-brown-darker">{def.name}</h3>
              <p className="text-xs text-brown">{def.description}</p>
            </div>
          </div>
          <span className={`
            text-[0.45rem] font-pixel uppercase px-1.5 py-0.5 border shrink-0
            ${config.badgeClass}
          `}>
            {config.label}
          </span>
        </div>

        {/* Activity stats (active only) */}
        {status === 'active' && activity && (
          <div className="mt-3 pt-3 border-t border-sand-dark flex items-center justify-between">
            <span className="text-xs text-brown font-mono">
              {activity.count} event{activity.count !== 1 ? 's' : ''} <span className="text-brown/60">(24h)</span>
            </span>
            <span className="text-xs text-brown font-mono">
              last: {timeAgo(activity.lastEventAt)}
            </span>
          </div>
        )}

        {/* Configured but no data */}
        {status === 'configured' && (
          <div className="mt-3 pt-3 border-t border-sand-dark">
            <p className="text-xs text-accent-orange font-mono">Waiting for data...</p>
          </div>
        )}

        {/* Available — setup hint */}
        {status === 'available' && def.docsHint && (
          <div className="mt-3 pt-3 border-t border-sand-dark">
            <p className="text-xs text-brown font-mono">{def.docsHint}</p>
          </div>
        )}

        {/* Provider external status (if available) */}
        {providerStatus && status !== 'coming_soon' && providerStatus.status !== 'operational' && (
          <div className="mt-2">
            <span className="text-[0.5rem] font-pixel uppercase text-accent-red">
              {providerStatus.displayName}: {providerStatus.status.replace('_', ' ')}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
