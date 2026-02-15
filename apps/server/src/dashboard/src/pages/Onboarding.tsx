/**
 * Onboarding wizard for new users.
 * Three steps: Create Project → Get API Key → Install SDK
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useAuthHeaders } from '../contexts/AuthContext';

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

  async function createProject() {
    if (!projectName.trim()) return;
    setError('');
    setCreating(true);

    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ name: projectName }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || 'Failed to create project');
        return;
      }

      const data = await res.json();
      setApiKey(data.project.api_key || '');
      setProjectId(data.project.id);
      await refresh();
      setStep(1);
    } catch {
      setError('Failed to connect to server');
    } finally {
      setCreating(false);
    }
  }

  const steps = [
    { label: 'Create Project', active: step === 0 },
    { label: 'API Key', active: step === 1 },
    { label: 'Install', active: step === 2 },
  ];

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <div>
        <h1 className="pixel-heading text-brown-darker" style={{ fontSize: '1rem' }}>
          Welcome{user ? `, ${user.email.split('@')[0]}` : ''}
        </h1>
        <p className="text-brown text-sm mt-2">
          Let's get {organization?.name || 'your project'} set up with monitoring.
        </p>
      </div>

      {/* Step indicators */}
      <div className="flex gap-2">
        {steps.map((s, i) => (
          <div key={i} className="flex items-center gap-2">
            <div className={`
              w-8 h-8 flex items-center justify-center border-[2px] font-pixel text-[0.5rem]
              ${i < step ? 'bg-accent-green border-brown-dark text-cream' :
                i === step ? 'bg-accent-orange border-brown-dark text-cream' :
                'bg-sand border-brown text-brown'}
            `}>
              {i < step ? '✓' : i + 1}
            </div>
            <span className={`text-xs font-mono ${i === step ? 'text-accent-orange' : 'text-brown'}`}>
              {s.label}
            </span>
            {i < steps.length - 1 && <div className="w-8 h-[2px] bg-sand-dark" />}
          </div>
        ))}
      </div>

      {/* Step content */}
      {step === 0 && (
        <div className="card p-8 space-y-4">
          <h2 className="section-title">Create Your First Project</h2>
          <p className="text-sm text-brown">
            A project maps to one app or service you want to monitor.
          </p>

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

          {error && (
            <div className="bg-accent-red/10 border-[2px] border-accent-red text-accent-red text-xs font-mono p-3">
              {error}
            </div>
          )}

          <button onClick={createProject} disabled={creating || !projectName.trim()} className="btn-primary">
            {creating ? 'Creating...' : 'Create Project'}
          </button>
        </div>
      )}

      {step === 1 && (
        <div className="card p-8 space-y-4">
          <h2 className="section-title">Your API Key</h2>
          <p className="text-sm text-brown">
            Use this key to send events from your app to ScanWarp.
          </p>

          <div className="terminal">
            <span className="terminal-label">API Key</span>
            <code className="text-accent-glow break-all">{apiKey}</code>
          </div>

          <p className="text-xs text-brown">
            Store this somewhere safe — you can regenerate it from Settings if needed.
          </p>

          <button onClick={() => setStep(2)} className="btn-primary">
            Next: Install SDK
          </button>
        </div>
      )}

      {step === 2 && (
        <div className="card p-8 space-y-6">
          <h2 className="section-title">Install the SDK</h2>

          <div className="space-y-4">
            <p className="text-sm text-brown">Option 1: Use the CLI</p>
            <div className="terminal">
              <span className="terminal-label">Terminal</span>
              <div><span className="prompt">$</span> npx scanwarp init</div>
            </div>

            <p className="text-sm text-brown">Option 2: Add the Vercel log drain</p>
            <div className="terminal">
              <span className="terminal-label">Terminal</span>
              <div><span className="prompt">$</span> npx scanwarp connect vercel</div>
            </div>

            <p className="text-sm text-brown">Option 3: Use the OpenTelemetry SDK</p>
            <div className="terminal">
              <span className="terminal-label">Terminal</span>
              <div><span className="prompt">$</span> npm install @scanwarp/instrument</div>
            </div>

            <div className="bg-sand-dark/30 border-[2px] border-brown p-4">
              <p className="text-xs text-brown font-mono">
                Your project ID: <span className="text-accent-orange">{projectId}</span>
              </p>
              <p className="text-xs text-brown font-mono mt-1">
                Server URL: <span className="text-accent-orange">{window.location.origin}</span>
              </p>
            </div>
          </div>

          <button onClick={() => navigate('/')} className="btn-success">
            Go to Dashboard
          </button>
        </div>
      )}
    </div>
  );
}
