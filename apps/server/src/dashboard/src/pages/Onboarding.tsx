/**
 * Onboarding Setup Wizard.
 *
 * Walks through connecting integrations step-by-step:
 * 1. Create Project (or pick existing)
 * 2. Connect Vercel log drain
 * 3. Connect Stripe webhooks
 * 4. Add browser monitoring
 * 5. Set up notification channels
 * 6. Verify & go live
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useAuthHeaders } from '../contexts/AuthContext';

const STEPS = [
  { label: 'Project', icon: '1' },
  { label: 'Vercel', icon: '2' },
  { label: 'Stripe', icon: '3' },
  { label: 'Browser', icon: '4' },
  { label: 'Alerts', icon: '5' },
  { label: 'Go Live', icon: '6' },
];

export function Onboarding() {
  const { user, organization, refresh } = useAuth();
  const headers = useAuthHeaders();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [projectName, setProjectName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [projectId, setProjectId] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set());

  const markComplete = (s: number) => {
    setCompletedSteps((prev) => new Set([...prev, s]));
  };

  async function createProject() {
    if (!projectName.trim()) return;
    setError('');
    setCreating(true);

    try {
      const res = await fetch('/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ name: projectName }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || data.message || 'Failed to create project');
        return;
      }

      const data = await res.json();
      setApiKey(data.api_key || data.id || '');
      setProjectId(data.id);
      if (refresh) await refresh();
      markComplete(0);
      setStep(1);
    } catch {
      setError('Failed to connect to server');
    } finally {
      setCreating(false);
    }
  }

  const serverUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  return (
    <div className="max-w-3xl mx-auto space-y-8">
      {/* Header */}
      <div>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '1rem' }}>
          Setup Wizard
        </h1>
        <p className="text-brown text-sm mt-2">
          {user ? `Welcome, ${user.email.split('@')[0]}! ` : ''}
          Connect your stack to ScanWarp in 5 minutes. Skip any step you don't need.
        </p>
      </div>

      {/* Step indicators */}
      <div className="flex gap-1 flex-wrap">
        {STEPS.map((s, i) => (
          <button
            key={i}
            onClick={() => i <= Math.max(step, ...completedSteps, 0) && setStep(i)}
            className="flex items-center gap-1.5"
          >
            <div className={`
              w-7 h-7 flex items-center justify-center border-[2px] font-pixel text-[0.45rem]
              ${completedSteps.has(i) ? 'bg-accent-green border-brown-dark text-cream' :
                i === step ? 'bg-accent-orange border-brown-dark text-cream' :
                'bg-sand border-brown text-brown'}
            `}>
              {completedSteps.has(i) ? '\u2713' : s.icon}
            </div>
            <span className={`text-[0.65rem] font-mono ${i === step ? 'text-accent-orange' : 'text-brown'}`}>
              {s.label}
            </span>
            {i < STEPS.length - 1 && <div className="w-4 h-[2px] bg-sand-dark" />}
          </button>
        ))}
      </div>

      {/* Step 0: Create Project */}
      {step === 0 && (
        <StepCard title="Create Your Project" subtitle="A project maps to one app or service you want to monitor.">
          <div>
            <label className="block text-xs text-brown font-mono mb-1">Project Name</label>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="my-saas-app"
              className="w-full bg-cream border-[2px] border-brown-dark px-3 py-2 text-sm font-mono focus:outline-none focus:border-accent-orange"
              onKeyDown={(e) => e.key === 'Enter' && createProject()}
            />
          </div>
          {error && <ErrorBox message={error} />}
          <button onClick={createProject} disabled={creating || !projectName.trim()} className="btn-primary">
            {creating ? 'Creating...' : 'Create Project'}
          </button>
        </StepCard>
      )}

      {/* Step 1: Connect Vercel */}
      {step === 1 && (
        <StepCard
          title="Connect Vercel"
          subtitle="Send your Vercel production logs and errors to ScanWarp via a Log Drain."
        >
          <div className="space-y-4">
            <p className="text-xs text-brown font-mono">1. Go to your Vercel project settings &rarr; Log Drains</p>
            <p className="text-xs text-brown font-mono">2. Add a new JSON Log Drain with this URL:</p>
            <CopyBlock value={`${serverUrl}/ingest/vercel`} />

            <p className="text-xs text-brown font-mono">3. Select "Errors" and "Warnings" as the log sources</p>

            <div className="bg-sand-dark/30 border-2 border-brown p-3 text-xs text-brown">
              <strong className="text-brown-dark">Or use the CLI:</strong>
              <div className="terminal mt-2">
                <div><span className="prompt">$</span> npx scanwarp connect vercel</div>
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            <button onClick={() => { markComplete(1); setStep(2); }} className="btn-primary">
              Done &mdash; Next
            </button>
            <button onClick={() => setStep(2)} className="text-xs text-brown font-mono hover:text-accent-orange">
              Skip
            </button>
          </div>
        </StepCard>
      )}

      {/* Step 2: Connect Stripe */}
      {step === 2 && (
        <StepCard
          title="Connect Stripe"
          subtitle="Get alerted when payments fail, subscriptions churn, or billing issues arise."
        >
          <div className="space-y-4">
            <p className="text-xs text-brown font-mono">1. Go to Stripe Dashboard &rarr; Developers &rarr; Webhooks</p>
            <p className="text-xs text-brown font-mono">2. Add endpoint with this URL:</p>
            <CopyBlock value={`${serverUrl}/webhook/stripe`} />

            <p className="text-xs text-brown font-mono">3. Select these events:</p>
            <div className="grid grid-cols-2 gap-1 text-xs font-mono text-brown-dark">
              <span>payment_intent.payment_failed</span>
              <span>customer.subscription.deleted</span>
              <span>invoice.payment_failed</span>
              <span>charge.failed</span>
            </div>

            <p className="text-xs text-brown font-mono">4. Copy the webhook signing secret and set it as:</p>
            <CopyBlock value="STRIPE_WEBHOOK_SECRET=whsec_..." />
          </div>

          <div className="flex gap-3">
            <button onClick={() => { markComplete(2); setStep(3); }} className="btn-primary">
              Done &mdash; Next
            </button>
            <button onClick={() => setStep(3)} className="text-xs text-brown font-mono hover:text-accent-orange">
              Skip
            </button>
          </div>
        </StepCard>
      )}

      {/* Step 3: Browser Monitoring */}
      {step === 3 && (
        <StepCard
          title="Add Browser Monitoring"
          subtitle="Catch frontend errors, blank screens, and unhandled exceptions in your users' browsers."
        >
          <div className="space-y-4">
            <p className="text-xs text-brown font-mono">Add this script tag to your HTML &lt;head&gt;:</p>
            <div className="terminal">
              <span className="terminal-label">HTML</span>
              <pre className="text-sm">{`<script
  src="${serverUrl}/browser.js"
  data-project-id="${projectId || 'YOUR_PROJECT_ID'}"
  data-endpoint="${serverUrl}/api/browser-errors"
></script>`}</pre>
            </div>

            <p className="text-xs text-brown font-mono">Or install the npm package:</p>
            <div className="terminal">
              <span className="terminal-label">Terminal</span>
              <div><span className="prompt">$</span> npm install @scanwarp/browser</div>
            </div>

            <div className="terminal">
              <span className="terminal-label">Code</span>
              <pre className="text-sm">{`import { init } from '@scanwarp/browser';

init({
  projectId: '${projectId || 'YOUR_PROJECT_ID'}',
  endpoint: '${serverUrl}/api/browser-errors',
});`}</pre>
            </div>
          </div>

          <div className="flex gap-3">
            <button onClick={() => { markComplete(3); setStep(4); }} className="btn-primary">
              Done &mdash; Next
            </button>
            <button onClick={() => setStep(4)} className="text-xs text-brown font-mono hover:text-accent-orange">
              Skip
            </button>
          </div>
        </StepCard>
      )}

      {/* Step 4: Set up Alerts */}
      {step === 4 && (
        <StepCard
          title="Set Up Alerts"
          subtitle="Get notified on Discord or Slack when something breaks."
        >
          <div className="space-y-4">
            <div>
              <p className="text-xs text-brown-dark font-mono font-bold mb-2">Discord</p>
              <p className="text-xs text-brown font-mono">1. Right-click your Discord channel &rarr; Edit Channel &rarr; Integrations &rarr; Webhooks</p>
              <p className="text-xs text-brown font-mono">2. Create a webhook and copy the URL</p>
              <p className="text-xs text-brown font-mono">3. Go to Settings and paste it as a Discord notification channel</p>
            </div>

            <div className="h-px bg-sand-dark" />

            <div>
              <p className="text-xs text-brown-dark font-mono font-bold mb-2">Slack</p>
              <p className="text-xs text-brown font-mono">1. Go to your Slack workspace &rarr; Settings &rarr; Manage Apps &rarr; Incoming Webhooks</p>
              <p className="text-xs text-brown font-mono">2. Add a new webhook and select a channel</p>
              <p className="text-xs text-brown font-mono">3. Go to Settings and paste the webhook URL</p>
            </div>

            <div className="h-px bg-sand-dark" />

            <div>
              <p className="text-xs text-brown-dark font-mono font-bold mb-2">Alert Rules</p>
              <p className="text-xs text-brown font-mono">
                After adding a notification channel, go to the Alerts page to create
                rules — like "notify me when 5+ errors happen in 10 minutes".
              </p>
            </div>
          </div>

          <div className="flex gap-3">
            <button onClick={() => { markComplete(4); setStep(5); }} className="btn-primary">
              Done &mdash; Next
            </button>
            <button onClick={() => setStep(5)} className="text-xs text-brown font-mono hover:text-accent-orange">
              Skip
            </button>
          </div>
        </StepCard>
      )}

      {/* Step 5: Go Live */}
      {step === 5 && (
        <StepCard
          title="You're All Set"
          subtitle="ScanWarp is now watching your stack. Here's a summary of what's connected."
        >
          <div className="space-y-3">
            {STEPS.slice(0, -1).map((s, i) => (
              <div key={i} className="flex items-center gap-3">
                <div className={`w-5 h-5 flex items-center justify-center border-2 font-pixel text-[0.4rem] ${
                  completedSteps.has(i) ? 'bg-accent-green border-brown-dark text-cream' : 'bg-sand-dark border-brown text-brown'
                }`}>
                  {completedSteps.has(i) ? '\u2713' : '\u2013'}
                </div>
                <span className={`text-xs font-mono ${completedSteps.has(i) ? 'text-brown-darker' : 'text-brown'}`}>
                  {s.label}
                  {completedSteps.has(i) ? ' \u2014 Connected' : ' \u2014 Skipped'}
                </span>
              </div>
            ))}
          </div>

          {projectId && (
            <div className="bg-sand-dark/30 border-2 border-brown p-3 text-xs font-mono text-brown">
              <div>Project ID: <span className="text-accent-orange">{projectId}</span></div>
              <div>Server URL: <span className="text-accent-orange">{serverUrl}</span></div>
            </div>
          )}

          <div className="flex gap-3">
            <button onClick={() => navigate('/')} className="btn-success">
              Open Dashboard
            </button>
            <button onClick={() => navigate('/stack')} className="btn-primary">
              View Stack Status
            </button>
          </div>
        </StepCard>
      )}
    </div>
  );
}

function StepCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="card p-8 space-y-5">
      <div>
        <h2 className="section-title">{title}</h2>
        <p className="text-sm text-brown mt-2">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

function CopyBlock({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="terminal relative group">
      <code className="text-accent-glow break-all text-sm">{value}</code>
      <button
        onClick={copy}
        className="absolute top-2 right-2 text-[0.5rem] font-pixel px-2 py-1 bg-charcoal border border-brown text-brown hover:text-accent-orange opacity-0 group-hover:opacity-100 transition-opacity"
      >
        {copied ? 'COPIED' : 'COPY'}
      </button>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="bg-accent-red/10 border-[2px] border-accent-red text-accent-red text-xs font-mono p-3">
      {message}
    </div>
  );
}
