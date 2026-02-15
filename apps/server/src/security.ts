/**
 * Security middleware: headers + rate limiting.
 *
 * - Security headers (X-Frame-Options, CSP, HSTS, etc.)
 * - Per-IP rate limiting for public endpoints
 * - Request size validation
 */

import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

// ── Security Headers ──

export function registerSecurityHeaders(fastify: FastifyInstance): void {
  fastify.addHook('onSend', async (_request: FastifyRequest, reply: FastifyReply) => {
    // Prevent clickjacking
    reply.header('X-Frame-Options', 'SAMEORIGIN');

    // Prevent MIME sniffing
    reply.header('X-Content-Type-Options', 'nosniff');

    // XSS protection (legacy browsers)
    reply.header('X-XSS-Protection', '1; mode=block');

    // Referrer policy
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');

    // Permissions policy — disable unnecessary browser features
    reply.header(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(self)',
    );

    // Content-Security-Policy
    reply.header(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        // Allow inline styles/scripts for the React SPA + retro CSS
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data:",
        "connect-src 'self'",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    );

    // HSTS — only in production
    if (process.env.NODE_ENV === 'production') {
      reply.header(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
  });
}

// ── Rate Limiter ──

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private store = new Map<string, RateLimitEntry>();
  private cleanupInterval: ReturnType<typeof setInterval>;

  constructor(
    private windowMs: number = 60_000,  // 1 minute
    private maxRequests: number = 100,   // 100 req/min per IP
  ) {
    // Cleanup expired entries every 5 minutes
    this.cleanupInterval = setInterval(() => this.cleanup(), 5 * 60_000);
  }

  /**
   * Check if a request should be allowed.
   * Returns { allowed, remaining, resetAt }.
   */
  check(key: string): { allowed: boolean; remaining: number; resetAt: number } {
    const now = Date.now();
    let entry = this.store.get(key);

    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.store.set(key, entry);
    }

    entry.count++;

    return {
      allowed: entry.count <= this.maxRequests,
      remaining: Math.max(0, this.maxRequests - entry.count),
      resetAt: entry.resetAt,
    };
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.store) {
      if (now > entry.resetAt) {
        this.store.delete(key);
      }
    }
  }

  stop(): void {
    clearInterval(this.cleanupInterval);
  }
}

/**
 * Register rate limiting on public endpoints.
 * API/ingest endpoints are protected separately by plan-based limits.
 */
export function registerRateLimiting(fastify: FastifyInstance): RateLimiter {
  const limiter = new RateLimiter(60_000, 120); // 120 req/min per IP

  // Rate-limit all routes
  fastify.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    // Skip rate limiting for health checks
    if (request.url === '/health') return;

    const ip = request.ip || request.headers['x-forwarded-for']?.toString() || 'unknown';
    const { allowed, remaining, resetAt } = limiter.check(ip);

    reply.header('X-RateLimit-Limit', '120');
    reply.header('X-RateLimit-Remaining', String(remaining));
    reply.header('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));

    if (!allowed) {
      reply.code(429);
      reply.send({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded. Try again later.',
        retryAfter: Math.ceil((resetAt - Date.now()) / 1000),
      });
    }
  });

  return limiter;
}
