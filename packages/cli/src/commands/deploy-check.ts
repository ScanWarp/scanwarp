import chalk from 'chalk';
import ora from 'ora';
import { ScanWarpAPI } from '../api.js';
import { config } from '../config.js';

interface DeployCheckOptions {
  server?: string;
  url?: string;
  wait?: number;
  strict?: boolean;
}

export async function deployCheckCommand(options: DeployCheckOptions = {}) {
  const serverUrl = options.server || config.getServerUrl() || 'http://localhost:3000';
  const api = new ScanWarpAPI(serverUrl);
  const projectId = config.getProjectId();
  const waitSeconds = options.wait || 30;
  const strict = options.strict || false;

  console.log(chalk.bold.cyan('\n🚀 ScanWarp Deploy Check\n'));

  // Step 1: Check server connectivity
  const connSpinner = ora('Connecting to ScanWarp...').start();
  const connected = await api.testConnection();
  if (!connected) {
    connSpinner.fail('Cannot reach ScanWarp server');
    console.log(chalk.gray(`  Server: ${serverUrl}\n`));
    process.exit(strict ? 1 : 0);
  }
  connSpinner.succeed('ScanWarp server reachable');

  // Step 2: Check monitors
  const monSpinner = ora('Checking health monitors...').start();
  try {
    const { data: monitorsRes } = await api.client.get('/monitors');
    const monitors = monitorsRes.monitors || [];
    const downMonitors = monitors.filter((m: { status: string }) => m.status === 'down');

    if (downMonitors.length > 0) {
      monSpinner.fail(`${downMonitors.length} monitor(s) are DOWN`);
      for (const m of downMonitors) {
        console.log(chalk.red(`  ✗ ${m.url}`));
      }
      if (strict) {
        console.log(chalk.red('\nDeploy check failed (strict mode). Fix issues before deploying.\n'));
        process.exit(1);
      }
    } else if (monitors.length === 0) {
      monSpinner.warn('No monitors configured');
    } else {
      monSpinner.succeed(`${monitors.length} monitor(s) all UP`);
    }
  } catch {
    monSpinner.warn('Could not fetch monitors');
  }

  // Step 3: Check open incidents
  const incSpinner = ora('Checking open incidents...').start();
  try {
    const params: Record<string, string> = { status: 'open' };
    if (projectId) params.project_id = projectId;

    const { data: incRes } = await api.client.get('/incidents', { params });
    const incidents = incRes.incidents || [];
    const criticals = incidents.filter((i: { severity: string }) => i.severity === 'critical');

    if (criticals.length > 0) {
      incSpinner.fail(`${criticals.length} CRITICAL incident(s) open`);
      for (const inc of criticals.slice(0, 3)) {
        const preview = inc.diagnosis_text?.substring(0, 60) || 'No diagnosis';
        console.log(chalk.red(`  🚨 ${preview}`));
      }
      if (strict) {
        console.log(chalk.red('\nDeploy check failed. Resolve critical incidents before deploying.\n'));
        process.exit(1);
      }
    } else if (incidents.length > 0) {
      incSpinner.warn(`${incidents.length} open incident(s) (none critical)`);
    } else {
      incSpinner.succeed('No open incidents');
    }
  } catch {
    incSpinner.warn('Could not fetch incidents');
  }

  // Step 4: Check recent error rate
  const errSpinner = ora('Checking recent error rate...').start();
  try {
    const params: Record<string, string> = { type: 'error', limit: '100' };
    if (projectId) params.project_id = projectId;

    const { data: eventsRes } = await api.client.get('/events', { params });
    const events = eventsRes.events || [];

    // Count errors in the last 15 minutes
    const fifteenMinAgo = Date.now() - 15 * 60 * 1000;
    const recentErrors = events.filter(
      (e: { created_at: string }) => new Date(e.created_at).getTime() > fifteenMinAgo
    );

    if (recentErrors.length > 10) {
      errSpinner.fail(`${recentErrors.length} errors in the last 15 minutes`);
      if (strict) {
        console.log(chalk.red('\nHigh error rate detected. Consider investigating before deploying.\n'));
        process.exit(1);
      }
    } else if (recentErrors.length > 0) {
      errSpinner.warn(`${recentErrors.length} error(s) in the last 15 minutes`);
    } else {
      errSpinner.succeed('No recent errors');
    }
  } catch {
    errSpinner.warn('Could not fetch error data');
  }

  // Step 5: Optional URL check
  if (options.url) {
    const urlSpinner = ora(`Checking ${options.url}...`).start();
    try {
      const response = await fetch(options.url, { signal: AbortSignal.timeout(10000) });
      if (response.ok) {
        urlSpinner.succeed(`${options.url} → ${response.status} OK`);
      } else {
        urlSpinner.fail(`${options.url} → ${response.status} ${response.statusText}`);
        if (strict) process.exit(1);
      }
    } catch (err) {
      urlSpinner.fail(`${options.url} → ${err instanceof Error ? err.message : 'unreachable'}`);
      if (strict) process.exit(1);
    }
  }

  // Step 6: Wait and re-check (post-deploy verification)
  if (waitSeconds > 0 && options.url) {
    console.log(chalk.gray(`\nWaiting ${waitSeconds}s for deploy to settle...`));
    await new Promise(resolve => setTimeout(resolve, waitSeconds * 1000));

    const recheck = ora('Re-checking after deploy...').start();
    try {
      const response = await fetch(options.url, { signal: AbortSignal.timeout(10000) });
      if (response.ok) {
        recheck.succeed(`Post-deploy check: ${options.url} → ${response.status} OK`);
      } else {
        recheck.fail(`Post-deploy check failed: ${response.status}`);
        if (strict) process.exit(1);
      }
    } catch (err) {
      recheck.fail(`Post-deploy check failed: ${err instanceof Error ? err.message : 'unreachable'}`);
      if (strict) process.exit(1);
    }
  }

  // Final summary
  console.log(chalk.bold.green('\n✓ Deploy check complete\n'));
  console.log(chalk.gray(`  Dashboard: ${serverUrl}`));
  console.log(chalk.gray(`  Run "scanwarp status" for detailed monitoring info\n`));
}
