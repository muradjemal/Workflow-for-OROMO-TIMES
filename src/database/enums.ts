/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Database Enums (TypeScript)
 * ============================================================================
 * 
 * These enums mirror the PostgreSQL enums defined in the database schema.
 * They provide type safety in TypeScript that matches the database constraints.
 */

/**
 * Article status enum
 * Mirrors the PostgreSQL article_status enum
 */
export type article_status = 
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'published'
  | 'failed';

export const ARTICLE_STATUS: Record<string, article_status> = {
  DRAFT: 'draft',
  PENDING_REVIEW: 'pending_review',
  APPROVED: 'approved',
  PUBLISHED: 'published',
  FAILED: 'failed'
};

/**
 * Social platform enum
 * Mirrors the PostgreSQL social_platform enum
 */
export type social_platform = 
  | 'twitter'
  | 'facebook'
  | 'telegram'
  | 'instagram'
  | 'tiktok';

export const SOCIAL_PLATFORM: Record<string, social_platform> = {
  TWITTER: 'twitter',
  FACEBOOK: 'facebook',
  TELEGRAM: 'telegram',
  INSTAGRAM: 'instagram',
  TIKTOK: 'tiktok'
};

/**
 * Distribution status enum
 * Mirrors the PostgreSQL distribution_status enum
 */
export type distribution_status = 
  | 'pending'
  | 'processing'
  | 'success'
  | 'failed'
  | 'rate_limited'
  | 'circuit_open';

export const DISTRIBUTION_STATUS: Record<string, distribution_status> = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  SUCCESS: 'success',
  FAILED: 'failed',
  RATE_LIMITED: 'rate_limited',
  CIRCUIT_OPEN: 'circuit_open'
};

/**
 * Circuit breaker state enum
 */
export type circuit_state = 'closed' | 'open' | 'half-open';

export const CIRCUIT_STATE: Record<string, circuit_state> = {
  CLOSED: 'closed',
  OPEN: 'open',
  HALF_OPEN: 'half-open'
};

/**
 * Helper function to validate article status
 */
export function isValidArticleStatus(status: string): status is article_status {
  return Object.values(ARTICLE_STATUS).includes(status as article_status);
}

/**
 * Helper function to validate social platform
 */
export function isValidSocialPlatform(platform: string): platform is social_platform {
  return Object.values(SOCIAL_PLATFORM).includes(platform as social_platform);
}

/**
 * Helper function to validate distribution status
 */
export function isValidDistributionStatus(status: string): status is distribution_status {
  return Object.values(DISTRIBUTION_STATUS).includes(status as distribution_status);
}