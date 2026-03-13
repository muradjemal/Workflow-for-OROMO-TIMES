/**
 * ============================================================================
 * OROMO TIMES AI Pipeline
 * ============================================================================
 * 
 * A high-fidelity, bilingual (Afaan Oromoo & English) automated publishing system.
 * 
 * Features:
 * - Bidirectional translation with cultural nuance preservation
 * - Mammaaksa (Oromo proverbs) integration for culturally resonant translations
 * - Multi-platform distribution (Twitter, Facebook, Telegram)
 * - Circuit breaker pattern for platform isolation
 * - Exponential backoff for rate limit handling
 * - Structured logging with sensitive data redaction
 * 
 * Quick Start:
 * ```typescript
 * import { createPipeline } from '@oromotimes/pipeline';
 * 
 * const pipeline = createPipeline({
 *   supabase: { url: '...', key: '...' },
 *   translation: { provider: 'anthropic', model: 'claude-3.5-sonnet' },
 *   distribution: {
 *     platforms: ['twitter', 'facebook', 'telegram'],
 *     credentials: { twitter: { ... }, facebook: { ... }, telegram: { ... } }
 *   }
 * });
 * 
 * await pipeline.initialize();
 * const result = await pipeline.processArticle('article-uuid');
 * ```
 */

// Database Enums
export {
  article_status,
  social_platform,
  distribution_status,
  circuit_state,
  ARTICLE_STATUS,
  SOCIAL_PLATFORM,
  DISTRIBUTION_STATUS,
  CIRCUIT_STATE,
  isValidArticleStatus,
  isValidSocialPlatform,
  isValidDistributionStatus
} from './database/enums';

// Translation Module
export {
  // Types
  Language,
  LanguagePair,
  MammaaksaReference,
  TranslationMetadata,
  TranslationRequest,
  TranslationResponse,
  // Constants
  JOURNALISTIC_TONES,
  MAMMAAKSA_DATABASE,
  // Prompts
  EN_TO_OR_SYSTEM_PROMPT,
  OR_TO_EN_SYSTEM_PROMPT,
  TRANSLATION_EXAMPLES,
  // Service
  TranslationService,
  TranslationServiceConfig,
  createTranslationService
} from './translation';

// Distribution Module
export {
  // Types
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
  ContentFormatting,
  // Constants
  PLATFORM_FORMATTING,
  DEFAULT_BACKOFF_CONFIG,
  // Service
  DistributionService,
  DistributionServiceConfig,
  createDistributionService
} from './distribution';

// Resilience Module
export {
  // Circuit Breaker
  CircuitBreaker,
  CircuitBreakerConfig,
  CircuitBreakerManager,
  CircuitOpenError,
  DEFAULT_CIRCUIT_CONFIG,
  createCircuitBreakerManager,
  // Logger
  StructuredLogger,
  LoggerConfig,
  LogLevel,
  LogContext,
  LogEntry,
  initializeLogger,
  getLogger
} from './resilience';

// Pipeline Module
export {
  ArticlePipeline,
  PipelineConfig,
  PipelineOptions,
  PipelineResult,
  Article,
  createPipeline
} from './pipeline';

// Version
export const VERSION = '1.0.0';