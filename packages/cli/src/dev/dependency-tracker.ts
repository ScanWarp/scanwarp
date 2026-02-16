/**
 * Dependency Tracker
 * Maps pages to their dependencies for smart re-testing
 */

import fs from 'fs';
import path from 'path';
import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
const traverseFn = (traverse as unknown as { default: typeof traverse }).default || traverse;

export interface DependencyGraph {
  /** Maps page path to its dependencies */
  pageDependencies: Map<string, Set<string>>;
  /** Maps API route path to pages that use it */
  apiConsumers: Map<string, Set<string>>;
  /** Maps module file to pages that import it */
  moduleConsumers: Map<string, Set<string>>;
}

export interface DiscoveredRoutes {
  pages: string[];
  apiRoutes: string[];
}

/**
 * Build dependency graph by analyzing imports
 */
export async function buildDependencyGraph(
  routes: DiscoveredRoutes,
  cwd: string,
  routeFileMap: Map<string, string>
): Promise<DependencyGraph> {
  const graph: DependencyGraph = {
    pageDependencies: new Map(),
    apiConsumers: new Map(),
    moduleConsumers: new Map(),
  };

  // Analyze each page for dependencies
  for (const pagePath of routes.pages) {
    const filePath = routeFileMap.get(pagePath);
    if (!filePath) continue;

    const deps = await analyzePageDependencies(filePath, cwd);
    graph.pageDependencies.set(pagePath, deps.imports);

    // Track API route consumers
    for (const apiRoute of routes.apiRoutes) {
      if (deps.fetchCalls.has(apiRoute)) {
        if (!graph.apiConsumers.has(apiRoute)) {
          graph.apiConsumers.set(apiRoute, new Set());
        }
        graph.apiConsumers.get(apiRoute)!.add(pagePath);
      }
    }

    // Track module consumers
    for (const importPath of deps.imports) {
      if (!graph.moduleConsumers.has(importPath)) {
        graph.moduleConsumers.set(importPath, new Set());
      }
      graph.moduleConsumers.get(importPath)!.add(pagePath);
    }
  }

  return graph;
}

interface PageDependencies {
  /** File paths this page imports */
  imports: Set<string>;
  /** API routes this page calls (detected from fetch/axios calls) */
  fetchCalls: Set<string>;
}

/**
 * Analyze a page file to find its dependencies
 */
async function analyzePageDependencies(
  filePath: string,
  cwd: string
): Promise<PageDependencies> {
  const deps: PageDependencies = {
    imports: new Set(),
    fetchCalls: new Set(),
  };

  try {
    const code = fs.readFileSync(filePath, 'utf-8');

    // Parse with TypeScript/JSX support
    const ast = parse(code, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
    });

    // Traverse AST to find imports and fetch calls
    traverseFn(ast, {
      ImportDeclaration(path: any) {
        const source = path.node.source.value;
        // Resolve relative imports to absolute paths
        if (source.startsWith('.')) {
          const resolvedPath = resolveImport(source, filePath, cwd);
          if (resolvedPath) {
            deps.imports.add(resolvedPath);
          }
        }
      },

      CallExpression(path: any) {
        const callee = path.node.callee;

        // Check for fetch('/api/...') or axios.get('/api/...')
        if (callee.type === 'Identifier' && callee.name === 'fetch') {
          const firstArg = path.node.arguments[0];
          if (firstArg && firstArg.type === 'StringLiteral') {
            const url = firstArg.value;
            if (url.startsWith('/api/')) {
              deps.fetchCalls.add(url);
            }
          }
        }

        // Check for axios.get/post/etc
        if (callee.type === 'MemberExpression') {
          const obj = callee.object;
          const prop = callee.property;
          if (
            obj.type === 'Identifier' &&
            obj.name === 'axios' &&
            prop.type === 'Identifier'
          ) {
            const firstArg = path.node.arguments[0];
            if (firstArg && firstArg.type === 'StringLiteral') {
              const url = firstArg.value;
              if (url.startsWith('/api/')) {
                deps.fetchCalls.add(url);
              }
            }
          }
        }
      },
    });
  } catch (error) {
    // Skip files that fail to parse
    console.error(`Failed to analyze ${filePath}:`, error instanceof Error ? error.message : error);
  }

  return deps;
}

/**
 * Resolve relative import to absolute path
 */
function resolveImport(importPath: string, fromFile: string, cwd: string): string | null {
  const dir = path.dirname(fromFile);
  const resolved = path.resolve(dir, importPath);

  // Try with common extensions
  const extensions = ['.ts', '.tsx', '.js', '.jsx', ''];
  for (const ext of extensions) {
    const withExt = resolved + ext;
    if (fs.existsSync(withExt)) {
      return path.relative(cwd, withExt);
    }
  }

  // Try index file
  const indexPath = path.join(resolved, 'index.tsx');
  if (fs.existsSync(indexPath)) {
    return path.relative(cwd, indexPath);
  }

  return null;
}

/**
 * Get all pages affected by changed files
 */
export function getAffectedPages(
  changedFiles: Set<string>,
  graph: DependencyGraph,
  routes: DiscoveredRoutes,
  routeFileMap: Map<string, string>
): string[] {
  const affected = new Set<string>();

  for (const file of changedFiles) {
    // Check if this file is a page itself
    const pagePath = routeFileMap.get(file);
    if (pagePath && routes.pages.includes(pagePath)) {
      affected.add(pagePath);
    }

    // Check if this file is an API route
    if (pagePath && routes.apiRoutes.includes(pagePath)) {
      const consumers = graph.apiConsumers.get(pagePath);
      if (consumers) {
        consumers.forEach((page) => affected.add(page));
      }
    }

    // Check if any pages import this module
    const normalizedFile = path.normalize(file);
    const consumers = graph.moduleConsumers.get(normalizedFile);
    if (consumers) {
      consumers.forEach((page) => affected.add(page));
    }
  }

  return Array.from(affected);
}

/**
 * Get dependency information for a specific page
 */
export function getPageDependencyInfo(
  pagePath: string,
  graph: DependencyGraph
): {
  dependencies: string[];
  dependents: string[];
  apiCalls: string[];
} {
  const deps = graph.pageDependencies.get(pagePath) || new Set();

  // Find pages that depend on this one (reverse lookup)
  const dependents: string[] = [];
  for (const [depPath, imports] of graph.pageDependencies) {
    const pageFile = pagePath.replace(/^\//, '');
    if (Array.from(imports).some((imp) => imp.includes(pageFile))) {
      dependents.push(depPath);
    }
  }

  // Find API calls
  const apiCalls: string[] = [];
  for (const [apiRoute, consumers] of graph.apiConsumers) {
    if (consumers.has(pagePath)) {
      apiCalls.push(apiRoute);
    }
  }

  return {
    dependencies: Array.from(deps),
    dependents,
    apiCalls,
  };
}
