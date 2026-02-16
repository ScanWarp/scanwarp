import { useState } from 'react';
import { api } from '../api';
import type { AlertRule, AlertFiring } from '../api';
import { Badge } from '../components/Badge';
import { usePolling, timeAgo } from '../hooks';

const CONDITION_LABELS: Record<string, string> = {
  any_error: 'Any Error',
  threshold: 'Error Threshold',
  pattern: 'Message Pattern',
};

const SOURCE_OPTIONS = [
  { value: '', label: 'All sources' },
  { value: 'vercel', label: 'Vercel' },
  { value: 'browser', label: 'Browser' },
  { value: 'otel', label: 'App code' },
  { value: 'github', label: 'GitHub' },
  { value: 'stripe', label: 'Stripe' },
  { value: 'monitor', label: 'Health checks' },
];

const SEVERITY_OPTIONS = [
  { value: '', label: 'All severities' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

// Hardcoded project_id for self-hosted mode (first project)
const PROJECT_ID = 'default';

export function Alerts() {
  const [tab, setTab] = useState<'rules' | 'history'>('rules');
  const [showCreate, setShowCreate] = useState(false);

  const { data: rulesData, refetch: refetchRules } = usePolling(
    () => api.getAlertRules({ project_id: PROJECT_ID }),
    15000,
    [],
  );

  const { data: historyData } = usePolling(
    () => api.getAlertHistory({ project_id: PROJECT_ID, limit: '50' }),
    15000,
    [],
  );

  const rules = rulesData?.rules ?? [];
  const history = historyData?.history ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="pixel-heading text-brown-darker" style={{ fontSize: 'clamp(0.8rem, 2vw, 1.1rem)' }}>
            Alerts
          </h1>
          <p className="text-sm text-brown mt-1">
            Set up rules to get notified when things go wrong. Alerts fire to your configured notification channels.
          </p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="btn-primary"
        >
          + New Rule
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-2">
        <button
          onClick={() => setTab('rules')}
          className={`px-4 py-2 text-xs font-mono uppercase border-2 transition-all ${
            tab === 'rules'
              ? 'border-brown-dark bg-cream text-accent-orange'
              : 'border-transparent text-brown hover:text-accent-orange'
          }`}
        >
          Rules ({rules.length})
        </button>
        <button
          onClick={() => setTab('history')}
          className={`px-4 py-2 text-xs font-mono uppercase border-2 transition-all ${
            tab === 'history'
              ? 'border-brown-dark bg-cream text-accent-orange'
              : 'border-transparent text-brown hover:text-accent-orange'
          }`}
        >
          History ({history.length})
        </button>
      </div>

      {/* Create rule modal */}
      {showCreate && (
        <CreateRuleForm
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); refetchRules(); }}
        />
      )}

      {tab === 'rules' ? (
        <RulesList rules={rules} onToggle={refetchRules} onDelete={refetchRules} />
      ) : (
        <HistoryList history={history} />
      )}
    </div>
  );
}

function RulesList({
  rules,
  onToggle,
  onDelete,
}: {
  rules: AlertRule[];
  onToggle: () => void;
  onDelete: () => void;
}) {
  if (rules.length === 0) {
    return (
      <div className="card p-8 text-center">
        <p className="text-brown-dark font-mono">No alert rules yet</p>
        <p className="text-xs text-brown mt-2">
          Create your first rule to start getting notified when errors happen.
        </p>
      </div>
    );
  }

  const handleToggle = async (rule: AlertRule) => {
    await api.toggleAlertRule(rule.id, !rule.enabled);
    onToggle();
  };

  const handleDelete = async (rule: AlertRule) => {
    await api.deleteAlertRule(rule.id);
    onDelete();
  };

  return (
    <div className="space-y-3">
      {rules.map((rule) => (
        <div key={rule.id} className="card p-4">
          <div className="flex items-start gap-4">
            {/* Toggle switch */}
            <button
              onClick={() => handleToggle(rule)}
              className={`mt-1 w-10 h-5 border-2 border-brown-dark relative transition-colors ${
                rule.enabled ? 'bg-accent-green' : 'bg-sand-dark'
              }`}
            >
              <span
                className={`absolute top-0.5 w-3 h-3 bg-cream border border-brown-dark transition-all ${
                  rule.enabled ? 'left-5' : 'left-0.5'
                }`}
              />
            </button>

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className={`font-mono text-sm font-bold ${rule.enabled ? 'text-brown-darker' : 'text-brown'}`}>
                  {rule.name}
                </span>
                <span className="text-xs font-mono px-2 py-0.5 bg-sand-dark border border-brown text-brown-dark">
                  {CONDITION_LABELS[rule.condition_type] || rule.condition_type}
                </span>
              </div>

              <div className="flex flex-wrap gap-3 mt-2 text-xs text-brown">
                {rule.condition_type === 'threshold' && (
                  <span>{rule.threshold_count}+ errors in {rule.threshold_window_minutes}min</span>
                )}
                {rule.condition_type === 'pattern' && (
                  <span>Pattern: <code className="font-mono text-accent-orange">{rule.pattern}</code></span>
                )}
                {rule.source_filter && (
                  <span>Source: <code className="font-mono">{rule.source_filter}</code></span>
                )}
                {rule.severity_filter && (
                  <span>Severity: <code className="font-mono">{rule.severity_filter}</code></span>
                )}
                <span>Cooldown: {rule.cooldown_minutes}min</span>
                {rule.last_triggered_at && (
                  <span>Last fired: {timeAgo(rule.last_triggered_at)}</span>
                )}
              </div>
            </div>

            <button
              onClick={() => handleDelete(rule)}
              className="text-xs text-brown hover:text-accent-red font-mono transition-colors"
              title="Delete rule"
            >
              DELETE
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function HistoryList({ history }: { history: AlertFiring[] }) {
  if (history.length === 0) {
    return (
      <div className="card p-8 text-center">
        <p className="text-brown-dark font-mono">No alerts fired yet</p>
        <p className="text-xs text-brown mt-2">
          When your alert rules trigger, they'll appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="card divide-y divide-sand-dark">
      {history.map((firing) => (
        <div key={firing.id} className="p-4 flex items-start gap-3 hover:bg-sand-dark/30 transition-colors">
          <div className="flex flex-col gap-1 shrink-0 pt-0.5">
            <Badge label={firing.event_severity || 'unknown'} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-mono font-bold text-brown-darker">{firing.rule_name}</p>
            <p className="text-sm text-brown-dark mt-0.5">{firing.event_message || 'Event details unavailable'}</p>
            <p className="text-xs text-brown mt-1">
              from <span className="font-mono text-brown-dark">{firing.event_source || 'unknown'}</span> &middot; {timeAgo(firing.fired_at)}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function CreateRuleForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [conditionType, setConditionType] = useState<'any_error' | 'threshold' | 'pattern'>('any_error');
  const [thresholdCount, setThresholdCount] = useState(5);
  const [thresholdWindow, setThresholdWindow] = useState(10);
  const [pattern, setPattern] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [cooldown, setCooldown] = useState(15);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Rule name is required');
      return;
    }

    setSubmitting(true);
    setError('');

    try {
      await api.createAlertRule({
        project_id: PROJECT_ID,
        name: name.trim(),
        condition_type: conditionType,
        threshold_count: conditionType === 'threshold' ? thresholdCount : undefined,
        threshold_window_minutes: conditionType === 'threshold' ? thresholdWindow : undefined,
        pattern: conditionType === 'pattern' ? pattern : undefined,
        source_filter: sourceFilter || undefined,
        severity_filter: severityFilter || undefined,
        cooldown_minutes: cooldown,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create rule');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card p-6 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="section-title">New Alert Rule</h2>
        <button onClick={onClose} className="text-xs text-brown hover:text-accent-orange font-mono">
          CANCEL
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Name */}
        <div>
          <label className="block text-xs font-mono text-brown-dark mb-1">Rule Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. High error rate alert"
            className="w-full bg-cream border-2 border-brown-dark px-3 py-2 text-sm font-mono text-brown-darker focus:outline-none focus:border-accent-orange"
          />
        </div>

        {/* Condition Type */}
        <div>
          <label className="block text-xs font-mono text-brown-dark mb-1">Condition</label>
          <div className="flex gap-2">
            {(['any_error', 'threshold', 'pattern'] as const).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setConditionType(type)}
                className={`px-3 py-1.5 text-xs font-mono border-2 transition-all ${
                  conditionType === type
                    ? 'border-accent-orange bg-cream text-accent-orange'
                    : 'border-brown text-brown hover:border-accent-orange'
                }`}
              >
                {CONDITION_LABELS[type]}
              </button>
            ))}
          </div>
        </div>

        {/* Threshold fields */}
        {conditionType === 'threshold' && (
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-xs font-mono text-brown-dark mb-1">Error count</label>
              <input
                type="number"
                min={1}
                value={thresholdCount}
                onChange={(e) => setThresholdCount(parseInt(e.target.value))}
                className="w-full bg-cream border-2 border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-mono text-brown-dark mb-1">Window (minutes)</label>
              <input
                type="number"
                min={1}
                value={thresholdWindow}
                onChange={(e) => setThresholdWindow(parseInt(e.target.value))}
                className="w-full bg-cream border-2 border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
              />
            </div>
          </div>
        )}

        {/* Pattern field */}
        {conditionType === 'pattern' && (
          <div>
            <label className="block text-xs font-mono text-brown-dark mb-1">Message pattern (regex or text)</label>
            <input
              type="text"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="e.g. ECONNREFUSED|timeout|OOM"
              className="w-full bg-cream border-2 border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
            />
          </div>
        )}

        {/* Filters */}
        <div className="flex gap-3">
          <div className="flex-1">
            <label className="block text-xs font-mono text-brown-dark mb-1">Source filter</label>
            <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="filter-select w-full">
              {SOURCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <label className="block text-xs font-mono text-brown-dark mb-1">Severity filter</label>
            <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="filter-select w-full">
              {SEVERITY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <label className="block text-xs font-mono text-brown-dark mb-1">Cooldown (min)</label>
            <input
              type="number"
              min={1}
              value={cooldown}
              onChange={(e) => setCooldown(parseInt(e.target.value))}
              className="w-full bg-cream border-2 border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
            />
          </div>
        </div>

        {error && <p className="text-xs text-accent-red font-mono">{error}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="btn-primary disabled:opacity-50"
        >
          {submitting ? 'Creating...' : 'Create Rule'}
        </button>
      </form>
    </div>
  );
}
