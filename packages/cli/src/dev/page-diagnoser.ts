/**
 * AI-Powered Page Diagnoser
 * Analyzes failed page health checks and suggests fixes
 */

import Anthropic from '@anthropic-ai/sdk';
import type { PageCheckResult, PageDiagnosis } from './page-checker.js';
import fs from 'fs';
import path from 'path';

export interface DiagnosisContext {
  /** Project root directory */
  cwd: string;
  /** Recently changed files from git */
  recentChanges?: string[];
  /** Browser console errors if available */
  consoleErrors?: string[];
  /** List of working pages for comparison */
  workingPages?: string[];
}

/**
 * Diagnose a failed page check using AI
 */
export async function diagnosePageIssue(
  result: PageCheckResult,
  context: DiagnosisContext
): Promise<PageDiagnosis | null> {
  // Skip diagnosis for successful checks
  if (result.status === 'ok') {
    return null;
  }

  // Check for ANTHROPIC_API_KEY
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return {
      likelyCause: 'Unable to diagnose - ANTHROPIC_API_KEY not set',
      suggestedFix: 'Set ANTHROPIC_API_KEY environment variable to enable AI diagnosis',
      affectedFiles: [],
      confidence: 'low',
      autoFixAvailable: false,
    };
  }

  try {
    const anthropic = new Anthropic({ apiKey });

    // Build diagnosis prompt
    const prompt = buildDiagnosisPrompt(result, context);

    // Call Claude API
    const response = await anthropic.messages.create({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 1024,
      messages: [
        {
          role: 'user',
          content: prompt,
        },
      ],
    });

    const content = response.content[0];
    if (content.type !== 'text') {
      throw new Error('Unexpected response type from Claude');
    }

    // Parse AI response
    return parseAIDiagnosis(content.text);
  } catch (error) {
    console.error('Error diagnosing page issue:', error);
    return {
      likelyCause: 'Diagnosis failed',
      suggestedFix: error instanceof Error ? error.message : 'Unknown error',
      affectedFiles: [],
      confidence: 'low',
      autoFixAvailable: false,
    };
  }
}

/**
 * Build prompt for Claude
 */
function buildDiagnosisPrompt(result: PageCheckResult, context: DiagnosisContext): string {
  const parts: string[] = [];

  parts.push('You are a debugging assistant for web developers. A page health check has failed.');
  parts.push('\n## Page Information');
  parts.push(`URL: ${result.url}`);
  parts.push(`Status: ${result.status}`);
  if (result.statusCode) parts.push(`HTTP Status Code: ${result.statusCode}`);
  parts.push(`Response Time: ${result.responseTime}ms`);
  parts.push(`Has Content: ${result.hasContent}`);
  parts.push(`Content Length: ${result.contentLength} bytes`);

  if (result.issues.length > 0) {
    parts.push('\n## Issues Detected');
    result.issues.forEach((issue) => parts.push(`- ${issue}`));
  }

  if (result.htmlContent) {
    parts.push('\n## HTML Response');
    parts.push('```html');
    parts.push(result.htmlContent.substring(0, 2000)); // Limit HTML to 2000 chars
    parts.push('```');
  }

  if (context.recentChanges && context.recentChanges.length > 0) {
    parts.push('\n## Recently Changed Files');
    context.recentChanges.forEach((file) => parts.push(`- ${file}`));
  }

  if (context.consoleErrors && context.consoleErrors.length > 0) {
    parts.push('\n## Browser Console Errors');
    context.consoleErrors.forEach((err) => parts.push(`- ${err}`));
  }

  parts.push('\n## Task');
  parts.push('Analyze this failure and provide:');
  parts.push('1. The likely root cause (one sentence)');
  parts.push('2. A specific fix suggestion with code if possible');
  parts.push('3. Which file(s) need to be modified');
  parts.push('4. Your confidence level (high/medium/low)');
  parts.push('\nRespond in this exact format:');
  parts.push('CAUSE: <one sentence>');
  parts.push('FIX: <specific fix with code>');
  parts.push('FILES: <comma-separated list>');
  parts.push('CONFIDENCE: <high/medium/low>');

  return parts.join('\n');
}

/**
 * Parse Claude's response into structured diagnosis
 */
function parseAIDiagnosis(text: string): PageDiagnosis {
  const lines = text.split('\n');

  let likelyCause = 'Unknown cause';
  let suggestedFix = 'No specific fix available';
  let affectedFiles: string[] = [];
  let confidence: 'high' | 'medium' | 'low' = 'low';

  for (const line of lines) {
    if (line.startsWith('CAUSE:')) {
      likelyCause = line.substring(6).trim();
    } else if (line.startsWith('FIX:')) {
      suggestedFix = line.substring(4).trim();
    } else if (line.startsWith('FILES:')) {
      const fileStr = line.substring(6).trim();
      affectedFiles = fileStr
        .split(',')
        .map((f) => f.trim())
        .filter((f) => f.length > 0);
    } else if (line.startsWith('CONFIDENCE:')) {
      const confStr = line.substring(11).trim().toLowerCase();
      if (confStr === 'high' || confStr === 'medium' || confStr === 'low') {
        confidence = confStr;
      }
    }
  }

  // Check if we can auto-fix (simple cases)
  const autoFixAvailable = canAutoFix(likelyCause, suggestedFix);

  return {
    likelyCause,
    suggestedFix,
    affectedFiles,
    confidence,
    autoFixAvailable,
  };
}

/**
 * Determine if the fix can be applied automatically
 */
function canAutoFix(cause: string, fix: string): boolean {
  // For now, we'll say auto-fix is available if the fix mentions specific imports or simple changes
  const autoFixPatterns = [
    /add.*import/i,
    /missing.*import/i,
    /import.*from/i,
  ];

  return autoFixPatterns.some((pattern) => pattern.test(cause) || pattern.test(fix));
}

/**
 * Get recently changed files from git
 */
export async function getRecentGitChanges(cwd: string, minutes: number = 30): Promise<string[]> {
  try {
    const { execSync } = await import('child_process');
    const since = `${minutes} minutes ago`;
    const output = execSync(`git diff --name-only HEAD@{"${since}"}`, {
      cwd,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });

    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    // Git not available or no changes
    return [];
  }
}

/**
 * Guess which file corresponds to a page route
 */
export function guessPageFile(pagePath: string, cwd: string): string | null {
  // Try common Next.js patterns
  const patterns = [
    path.join(cwd, 'app', pagePath, 'page.tsx'),
    path.join(cwd, 'app', pagePath, 'page.ts'),
    path.join(cwd, 'app', pagePath, 'page.jsx'),
    path.join(cwd, 'app', pagePath, 'page.js'),
    path.join(cwd, 'src/app', pagePath, 'page.tsx'),
    path.join(cwd, 'src/app', pagePath, 'page.ts'),
    path.join(cwd, 'pages', `${pagePath}.tsx`),
    path.join(cwd, 'pages', `${pagePath}.ts`),
    path.join(cwd, 'src/pages', `${pagePath}.tsx`),
    path.join(cwd, 'src/pages', `${pagePath}.ts`),
  ];

  for (const pattern of patterns) {
    if (fs.existsSync(pattern)) {
      return pattern;
    }
  }

  return null;
}
