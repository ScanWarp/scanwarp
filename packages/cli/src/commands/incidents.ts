import chalk from 'chalk';
import ora from 'ora';
import { ScanWarpAPI } from '../api.js';
import { config } from '../config.js';

interface Incident {
  id: string;
  severity: string;
  status: string;
  diagnosis_text?: string;
  diagnosis_fix?: string;
  fix_prompt?: string;
  events?: string[];
  created_at: string;
  resolved_at?: string;
}

interface IncidentsOptions {
  server?: string;
  status?: string;
  severity?: string;
  limit?: number;
  json?: boolean;
}

export async function incidentsCommand(options: IncidentsOptions = {}) {
  const serverUrl = options.server || config.getServerUrl() || 'http://localhost:3000';
  const api = new ScanWarpAPI(serverUrl);

  const spinner = ora('Fetching incidents...').start();

  try {
    const params: Record<string, string> = {};
    if (options.status) params.status = options.status;
    if (options.severity) params.severity = options.severity;
    if (options.limit) params.limit = String(options.limit);

    const projectId = config.getProjectId();
    if (projectId) params.project_id = projectId;

    const { data } = await api.client.get('/incidents', { params });
    spinner.stop();

    const incidents = (data.incidents || []) as Incident[];

    if (options.json) {
      console.log(JSON.stringify(incidents, null, 2));
      return;
    }

    if (incidents.length === 0) {
      console.log(chalk.green('\n✓ No incidents found\n'));
      return;
    }

    console.log(chalk.bold.cyan(`\n📋 ${incidents.length} Incident${incidents.length !== 1 ? 's' : ''}\n`));

    for (const inc of incidents) {
      const sevIcon = getSeverityIcon(inc.severity);
      const sevColor = getSeverityColor(inc.severity);
      const statusBadge = inc.status === 'resolved'
        ? chalk.green('RESOLVED')
        : chalk.red(inc.status.toUpperCase());

      console.log(`${sevIcon} ${chalk[sevColor].bold(inc.severity.toUpperCase())} ${statusBadge} ${chalk.gray(`#${inc.id.slice(0, 8)}`)}`);

      if (inc.diagnosis_text) {
        const lines = inc.diagnosis_text.split('\n');
        const preview = lines[0].substring(0, 100);
        console.log(chalk.white(`  ${preview}${lines[0].length > 100 ? '...' : ''}`));
      }

      if (inc.diagnosis_fix) {
        console.log(chalk.yellow(`  Fix: ${inc.diagnosis_fix.substring(0, 100)}${inc.diagnosis_fix.length > 100 ? '...' : ''}`));
      }

      const eventCount = inc.events?.length || 0;
      const timeAgo = formatRelativeTime(new Date(inc.created_at));
      console.log(chalk.gray(`  ${eventCount} event${eventCount !== 1 ? 's' : ''} · ${timeAgo}`));

      if (inc.fix_prompt) {
        console.log(chalk.cyan(`  💡 Has fix prompt — run with --json to extract`));
      }

      console.log();
    }

    // Summary
    const open = incidents.filter(i => i.status !== 'resolved').length;
    const resolved = incidents.filter(i => i.status === 'resolved').length;
    const critical = incidents.filter(i => i.severity === 'critical' && i.status !== 'resolved').length;

    console.log(chalk.bold('Summary:'));
    if (critical > 0) console.log(chalk.red(`  🚨 ${critical} critical`));
    if (open > 0) console.log(chalk.yellow(`  ⚠  ${open} open`));
    if (resolved > 0) console.log(chalk.green(`  ✓  ${resolved} resolved`));
    console.log(chalk.gray(`\n  Server: ${serverUrl}\n`));
  } catch (error) {
    spinner.fail('Failed to fetch incidents');

    if (error instanceof Error && 'code' in error && error.code === 'ECONNREFUSED') {
      console.log(chalk.red('\n✗ Could not connect to ScanWarp server'));
      console.log(chalk.gray(`  Server: ${serverUrl}\n`));
    } else {
      console.log(chalk.red(`\nError: ${error instanceof Error ? error.message : 'Unknown error'}\n`));
    }

    process.exit(1);
  }
}

function getSeverityIcon(severity: string): string {
  switch (severity.toLowerCase()) {
    case 'critical': return '🚨';
    case 'warning': return '⚠️';
    case 'info': return 'ℹ️';
    default: return '●';
  }
}

function getSeverityColor(severity: string): 'red' | 'yellow' | 'blue' | 'gray' {
  switch (severity.toLowerCase()) {
    case 'critical': return 'red';
    case 'warning': return 'yellow';
    case 'info': return 'blue';
    default: return 'gray';
  }
}

function formatRelativeTime(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 60) return `${diffSecs}s ago`;
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
}
