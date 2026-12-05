import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { env } from './env.js';
import { createRateLimitStore, logOnce } from './redis.js';

const WINDOW_MS = 15 * 60 * 1000;

// Failure policy when the shared Redis store is unreachable at runtime:
//   general API  -> fail OPEN  (request served, error logged, limit not enforced meanwhile)
//   authentication, uploads, Admin OTP -> fail CLOSED: the request is refused with 503 (never silently unlimited)
// A missing REDIS_URL with RATE_LIMIT_REQUIRE_REDIS=true is a start-up error (see config/redis.js).
const UNAVAILABLE = { success: false, message: 'Service temporarily unavailable. Please try again shortly.' };

/** Wraps a limiter built with passOnStoreError:false so that a store error answers 503 instead of reaching the generic error handler (500). */
export function failClosed(middleware, name) {
  return (req, res, next) => middleware(req, res, (err) => {
    if (!err) return next();
    logOnce(`${name} limiter store unavailable: request refused with 503 (fail closed).`);
    res.set('Retry-After', '30');
    return res.status(503).json(UNAVAILABLE);
  });
}

function limiter(name, limit, message, { closed = false } = {}) {
  const middleware = rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { success: false, message },
    store: createRateLimitStore(name),
    passOnStoreError: !closed,
  });
  return closed ? failClosed(middleware, name) : middleware;
}

export const apiLimiter = limiter('api', 600, 'Too many requests. Please wait a few minutes and try again.');

export const uploadLimiter = limiter('upload', 40, 'Too many uploads. Please wait a few minutes and try again.', { closed: true });
export const authLimiter = limiter('auth', 10, 'Too many requests. Please wait a few minutes and try again.', { closed: true });

export function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'", env.supabaseUrl],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: env.isProduction ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
  });
}
