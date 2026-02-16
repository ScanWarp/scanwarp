# Vibe Coder Enhancement Features - Implementation Status

## ✅ Completed

### 1. AI-Powered Page Diagnoser (`packages/cli/src/dev/page-diagnoser.ts`)
**Status:** Core module complete, ready for integration

**Features:**
- Uses Anthropic Claude API to diagnose failed page checks
- Analyzes HTML content, HTTP status, issues detected
- Considers recent git changes for context
- Returns structured diagnosis with:
  - Likely cause (one sentence)
  - Specific fix suggestion
  - Affected files
  - Confidence level (high/medium/low)
  - Auto-fix availability detection

**Usage:**
```typescript
const diagnosis = await diagnosePageIssue(pageResult, {
  cwd: process.cwd(),
  recentChanges: await getRecentGitChanges(process.cwd(), 30),
  consoleErrors: store.browserErrors.map(e => e.message),
});
```

**Requires:** `ANTHROPIC_API_KEY` environment variable

### 2. Dependency Tracker (`packages/cli/src/dev/dependency-tracker.ts`)
**Status:** Core module complete, ready for integration

**Features:**
- AST parsing with @babel/parser and @babel/traverse
- Builds dependency graph mapping:
  - Pages → imported modules
  - Pages → API routes they call (via fetch/axios)
  - API routes → pages that consume them
- Smart affected page detection: given changed files, returns only impacted pages
- Dependency info lookup for any page

**Functions:**
- `buildDependencyGraph()` - Build graph from routes
- `getAffectedPages()` - Get pages affected by file changes
- `getPageDependencyInfo()` - Get deps for specific page

### 3. Enhanced Page Checker Types
**Status:** Complete

**Additions:**
- `PageDiagnosis` interface
- `DependencyGraph` interface
- `PageCheckResult.htmlContent` - Stores HTML for failed checks
- `PageCheckResult.diagnosis` - Optional AI diagnosis

### 4. Memory Store Extensions
**Status:** Complete

**Added fields:**
- `dependencyGraph: DependencyGraph | null`
- `cwd: string`

## 🚧 Next Steps to Complete

### 5. Integrate Diagnoser into Dev Command ⏳
**File:** `packages/cli/src/commands/dev.ts`

**What to add:**
1. After page health checks, diagnose failed pages:
   ```typescript
   for (const result of pageHealthResults) {
     if (result.status !== 'ok') {
       const diagnosis = await diagnosePageIssue(result, {
         cwd,
         recentChanges: await getRecentGitChanges(cwd, 30),
         consoleErrors: store.browserErrors.map(e => e.message),
       });
       result.diagnosis = diagnosis;
     }
   }
   ```

2. Display diagnosis in terminal:
   ```typescript
   if (result.diagnosis) {
     console.log(chalk.yellow(`\n🤖 AI Diagnosis:`));
     console.log(chalk.white(`   ${result.diagnosis.likelyCause}`));
     console.log(chalk.cyan(`   Fix: ${result.diagnosis.suggestedFix}`));
     if (result.diagnosis.affectedFiles.length > 0) {
       console.log(chalk.gray(`   Files: ${result.diagnosis.affectedFiles.join(', ')}`));
     }
   }
   ```

### 6. Integrate Dependency-Aware Testing ⏳
**File:** `packages/cli/src/commands/dev.ts`

**What to add:**
1. Build dependency graph after route discovery:
   ```typescript
   console.log(chalk.gray('Building dependency graph...'));
   store.dependencyGraph = await buildDependencyGraph(routes, cwd, routeFileMap);
   ```

2. Update file watcher to use smart re-testing:
   ```typescript
   // In file watcher debounce handler:
   const affectedRoutes = store.dependencyGraph
     ? getAffectedPages(changedFiles, store.dependencyGraph, routes, routeFileMap)
     : resolveAffectedRoutes(changedFiles, routes, routeFileMap);

   console.log(chalk.bold.cyan(`\n  Impact: ${affectedRoutes.length} page(s) affected\n`));
   ```

### 7. Add MCP Tools for Claude Code ⏳
**File:** `packages/cli/src/dev/mcp-dev.ts`

**Tools to add:**
1. `check_page_health(path?: string)` - Check specific page or all
2. `get_broken_pages()` - List all pages with issues
3. `diagnose_page_issue(path: string)` - Run AI diagnosis
4. `get_page_dependencies(path: string)` - Show dependency info
5. `test_affected_pages(files: string[])` - Test pages affected by file changes

**Implementation template:**
```typescript
{
  name: 'diagnose_page_issue',
  description: 'Run AI diagnosis on a failed page to get suggested fixes',
  inputSchema: {
    type: 'object' as const,
    properties: {
      path: {
        type: 'string',
        description: 'Page path to diagnose (e.g., "/checkout")',
      },
    },
    required: ['path'],
  },
}

// Handler:
case 'diagnose_page_issue': {
  const { path } = args as { path: string };
  const data = await fetchDevApi(port, `/api/diagnose-page?path=${encodeURIComponent(path)}`);
  return formatDiagnosis(data);
}
```

### 8. Add API Endpoints to Dev Server ⏳
**File:** `packages/cli/src/commands/dev.ts` (startLocalServer function)

**Endpoints to add:**
```typescript
// GET /api/page-health/:path
if (req.method === 'GET' && req.url?.startsWith('/api/page-health/')) {
  const path = decodeURIComponent(req.url.substring('/api/page-health/'.length));
  const result = store.pageHealth.find(r => r.url.endsWith(path));
  res.writeHead(200);
  res.end(JSON.stringify({ result }));
  return;
}

// GET /api/broken-pages
if (req.method === 'GET' && req.url === '/api/broken-pages') {
  const broken = store.pageHealth.filter(r => r.status !== 'ok');
  res.writeHead(200);
  res.end(JSON.stringify({ pages: broken }));
  return;
}

// POST /api/diagnose-page
if (req.method === 'POST' && req.url === '/api/diagnose-page') {
  const { path } = JSON.parse(body);
  const result = store.pageHealth.find(r => r.url.endsWith(path));
  if (!result || result.status === 'ok') {
    res.writeHead(200);
    res.end(JSON.stringify({ diagnosis: null }));
    return;
  }

  const diagnosis = await diagnosePageIssue(result, {
    cwd: store.cwd,
    recentChanges: await getRecentGitChanges(store.cwd, 30),
    consoleErrors: store.browserErrors.map(e => e.message),
  });

  res.writeHead(200);
  res.end(JSON.stringify({ diagnosis }));
  return;
}

// GET /api/page-dependencies/:path
if (req.method === 'GET' && req.url?.startsWith('/api/page-dependencies/')) {
  const path = decodeURIComponent(req.url.substring('/api/page-dependencies/'.length));
  const info = store.dependencyGraph
    ? getPageDependencyInfo(path, store.dependencyGraph)
    : null;
  res.writeHead(200);
  res.end(JSON.stringify({ info }));
  return;
}
```

## 🎯 Testing Checklist

- [ ] Set `ANTHROPIC_API_KEY` environment variable
- [ ] Run `scanwarp dev` in a Next.js project
- [ ] Break a page intentionally (remove import)
- [ ] Verify AI diagnosis appears in terminal
- [ ] Configure MCP in Claude Code
- [ ] Test Claude can call `get_dev_status`
- [ ] Test Claude can call `get_broken_pages`
- [ ] Test Claude can call `diagnose_page_issue`
- [ ] Change a file and verify only affected pages are re-tested
- [ ] Test `get_page_dependencies` shows correct info

## 📊 Expected User Experience

**Before:**
```
❌ /checkout  500  245ms  ERROR
```

**After (with all features):**
```
❌ /checkout  500  245ms  ERROR

🤖 AI Diagnosis:
   Likely cause: CheckoutForm component import is missing
   Affected files: checkout/page.tsx

   Suggested fix:
   Add to checkout/page.tsx line 3:
   import { CheckoutForm } from '@/components/checkout'

   Confidence: high

Impact: This change affects /cart (also uses CheckoutForm)
```

**Claude Code Integration:**
```
User: "did I break anything?"

Claude: *calls get_broken_pages()*
Claude: *calls diagnose_page_issue("/checkout")*

Claude: "Yes, the checkout page is broken. The CheckoutForm import
        is missing. I can fix this - shall I add the import?"
```

## 📁 Files Created

1. `packages/cli/src/dev/page-diagnoser.ts` ✅
2. `packages/cli/src/dev/dependency-tracker.ts` ✅
3. `packages/cli/src/dev/page-checker.ts` (updated with new types) ✅
4. `packages/cli/src/commands/dev.ts` (partial updates) ⏳

## 🔑 Dependencies Added

- `@anthropic-ai/sdk` ✅
- `@babel/parser` ✅
- `@babel/traverse` ✅
- `@babel/types` ✅
- `@types/babel__traverse` (dev) ✅
