import chalk from 'chalk';
import inquirer from 'inquirer';
import ora from 'ora';
import { ScanWarpAPI } from '../api.js';
import { config } from '../config.js';
import { detectProject } from '../detector.js';
import { setupVercel } from '../integrations/vercel.js';
import { setupStripe } from '../integrations/stripe.js';
import { setupSupabase } from '../integrations/supabase.js';
import { setupBrowserMonitoring } from '../integrations/browser.js';
import { setupInstrumentation } from '../integrations/instrument.js';
import { setupNotifications } from '../integrations/notifications.js';

interface ConnectOptions {
  server?: string;
  integration?: string;
}

const INTEGRATIONS = [
  { name: 'Vercel (log drain)', value: 'vercel' },
  { name: 'Stripe (webhooks)', value: 'stripe' },
  { name: 'Supabase (database monitoring)', value: 'supabase' },
  { name: 'Browser SDK (frontend errors)', value: 'browser' },
  { name: 'OpenTelemetry (tracing)', value: 'otel' },
  { name: 'Notifications (Discord/Slack/Email)', value: 'notifications' },
];

export async function connectCommand(options: ConnectOptions = {}) {
  const serverUrl = options.server || config.getServerUrl() || 'http://localhost:3000';
  const api = new ScanWarpAPI(serverUrl);
  const projectId = config.getProjectId();

  // Test connection
  const spinner = ora('Connecting to ScanWarp server...').start();
  const connected = await api.testConnection();
  if (!connected) {
    spinner.fail('Could not connect to ScanWarp server');
    console.log(chalk.gray(`  Server: ${serverUrl}`));
    console.log(chalk.yellow('  Make sure the server is running, or pass --server <url>\n'));
    process.exit(1);
  }
  spinner.succeed('Connected to ScanWarp server');

  if (!projectId) {
    console.log(chalk.yellow('\nNo project configured. Run "scanwarp init" first.\n'));
    process.exit(1);
  }

  let integration = options.integration;

  if (!integration) {
    const answer = await inquirer.prompt([
      {
        type: 'list',
        name: 'integration',
        message: 'Which integration do you want to connect?',
        choices: INTEGRATIONS,
      },
    ]);
    integration = answer.integration;
  }

  console.log();

  const detected = detectProject();

  switch (integration) {
    case 'vercel':
      await setupVercel(api, detected);
      break;
    case 'stripe':
      await setupStripe(api);
      break;
    case 'supabase':
      await setupSupabase(api);
      break;
    case 'browser':
      await setupBrowserMonitoring(detected, serverUrl, projectId);
      break;
    case 'otel':
      await setupInstrumentation(detected, serverUrl, projectId);
      break;
    case 'notifications':
      await setupNotifications();
      break;
    default:
      console.log(chalk.red(`Unknown integration: ${integration}`));
      console.log(chalk.gray('Available: vercel, stripe, supabase, browser, otel, notifications'));
      process.exit(1);
  }

  console.log(chalk.green('\nDone! Check your dashboard to verify the integration.\n'));
}
