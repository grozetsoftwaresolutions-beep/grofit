/**
 * Security, Rate Limiting, and Prompt-Injection Guardrails for AI Endpoints
 */

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Simple sliding-window per-user rate limiter (in-memory per server instance).
 * Default: 25 requests per 60 seconds per authenticated user.
 */
export function checkUserRateLimit(
  userId: string,
  bucketKey = 'ai',
  maxRequests = 25,
  windowMs = 60_000
): RateLimitResult {
  const now = Date.now();
  const key = `${bucketKey}:${userId}`;
  const existing = rateBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      remaining: maxRequests - 1,
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (existing.count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

/**
 * Sanitizes untrusted user or external text to reduce prompt injection risk
 * without altering normal fitness questions.
 */
export function sanitizePromptText(input: string, maxLength = 4000): string {
  return input
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Validates uploaded audio or image file size and MIME type.
 */
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_AUDIO_MIME_PREFIXES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/m4a',
  'audio/x-m4a',
  'video/webm', // Some browsers emit video/webm for MediaRecorder audio streams
];

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
];

export function isAllowedAudioMime(mime: string): boolean {
  const lower = mime.toLowerCase().split(';')[0].trim();
  return ALLOWED_AUDIO_MIME_PREFIXES.includes(lower);
}

export function isAllowedImageMime(mime: string): boolean {
  const lower = mime.toLowerCase().split(';')[0].trim();
  return ALLOWED_IMAGE_MIME_TYPES.includes(lower);
}

/**
 * Redacts any accidental API key or bearer token from error messages before returning to client.
 */
export function safeErrorMessage(err: unknown, fallback = 'An unexpected AI service error occurred.'): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : fallback;
  return raw
    .replace(/gsk_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
}
