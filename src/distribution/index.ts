/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Distribution Module
 * ============================================================================
 * 
 * Handles multi-platform social media distribution with resilience patterns.
 * 
 * Usage:
 * ```typescript
 * import { createDistributionService } from './distribution';
 * 
 * const service = createDistributionService({
 *   supabaseUrl: process.env.SUPABASE_URL!,
 *   supabaseKey: process.env.SUPABASE_KEY!,
 *   credentials: {
 *     twitter: { ... },
 *     facebook: { ... },
 *     telegram: { ... }
 *   }
 * });
 * 
 * const report = await service.distributeToSocials(
 *   'article-id',
 *   ['twitter', 'facebook', 'telegram'],
 *   { language: 'or' }
 * );
 * ```
 */

// Types
export type {
  TwitterPayload,
  FacebookPayload,
  TelegramPayload,
  InstagramPayload,
  TikTokPayload,
  SocialPayload,
  PlatformConfig,
  DistributionResult,
  DistributionReport,
  CircuitBreakerStatus,
  CircuitState,
  BackoffConfig,
  ContentFormatting
} from './types';

export {
  PLATFORM_FORMATTING,
  DEFAULT_BACKOFF_CONFIG
} from './types';

// Service
export {
  DistributionService,
  DistributionServiceConfig,
  createDistributionService
} from './DistributionService';

// Default export
export { createDistributionService as default } from './DistributionService';