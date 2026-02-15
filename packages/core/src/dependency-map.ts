/**
 * Service dependency graph for the vibe coder stack.
 * Used by the causal chain correlation strategy to infer
 * which service failures might be caused by upstream issues.
 *
 * Direction: upstream → downstream
 * If Supabase has errors, Vercel/app may timeout (Supabase is upstream of Vercel)
 */

export type ServiceName = 'supabase' | 'stripe' | 'vercel' | 'github' | 'app' | 'browser' | 'otel' | 'monitor';

/** Services that depend on the key service */
const DOWNSTREAM_MAP: Record<string, ServiceName[]> = {
  supabase: ['vercel', 'app', 'otel'],    // If Supabase is slow, app/Vercel may timeout
  stripe: ['vercel', 'app'],               // If Stripe is slow, checkout flows fail
  vercel: ['browser'],                     // If Vercel errors, browser gets 500s
  github: [],                              // GitHub issues are usually isolated
};

/** Services that the key service depends on */
const UPSTREAM_MAP: Record<string, ServiceName[]> = {
  browser: ['vercel'],
  vercel: ['supabase', 'stripe'],
  app: ['supabase', 'stripe'],
  otel: ['supabase'],
};

/**
 * Get services that may be affected when the given source has issues.
 */
export function getDownstreamServices(source: string): ServiceName[] {
  return DOWNSTREAM_MAP[source] || [];
}

/**
 * Get services that the given source depends on (potential root causes).
 */
export function getUpstreamServices(source: string): ServiceName[] {
  return UPSTREAM_MAP[source] || [];
}

/**
 * Check if sourceA being down could cause issues in sourceB.
 */
export function couldCause(upstreamSource: string, downstreamSource: string): boolean {
  const downstream = getDownstreamServices(upstreamSource);
  return downstream.includes(downstreamSource as ServiceName);
}
