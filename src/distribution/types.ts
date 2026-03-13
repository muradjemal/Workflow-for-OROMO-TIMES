/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Distribution Types
 * ============================================================================
 * 
 * Architectural Notes:
 * 1. Platform-specific interfaces ensure type safety for different social APIs
 * 2. SocialPayload union type allows polymorphic handling while maintaining
 *    platform-specific constraints
 * 3. Result types support partial success scenarios (critical for circuit breaker)
 */

import { social_platform, distribution_status } from '../database/enums';

/**
 * Platform-specific payload definitions
 * Each platform has different content requirements and limitations
 */

export interface TwitterPayload {
  platform: 'twitter';
  text: string;
  /** Twitter has 280 character limit for text */
  characterLimit: 280;
  /** Media attachments (up to 4 images or 1 video) */
  media?: Array<{
    type: 'image' | 'video';
    url: string;
    altText?: string;
  }>;
  /** Quote tweet reference */
  quoteTweetId?: string;
  /** Reply to tweet */
  replyToId?: string;
}

export interface FacebookPayload {
  platform: 'facebook';
  /** Facebook supports long-form content */
  message: string;
  /** Link attachment */
  link?: string;
  /** Media attachments */
  media?: Array<{
    type: 'image' | 'video';
    url: string;
    caption?: string;
  }>;
  /** Target page/group ID (default to main page) */
  targetId?: string;
  /** Scheduled publish time */
  scheduledPublishTime?: Date;
  /** Facebook-specific formatting */
  formatting: {
    /** Use link preview cards */
    attachLink: boolean;
    /** Include hashtags */
    hashtags: string[];
  };
}

export interface TelegramPayload {
  platform: 'telegram';
  /** Telegram supports Markdown and HTML formatting */
  text: string;
  /** Parse mode for message formatting */
  parseMode: 'Markdown' | 'MarkdownV2' | 'HTML';
  /** Disable link previews */
  disableWebPagePreview?: boolean;
  /** Media attachment */
  media?: {
    type: 'photo' | 'video' | 'document';
    media: string;
    caption?: string;
  };
  /** Inline keyboard buttons */
  inlineKeyboard?: Array<Array<{
    text: string;
    url?: string;
    callbackData?: string;
  }>>;
  /** Channel or chat ID */
  chatId: string;
  /** Message thread ID for topics */
  messageThreadId?: number;
}

export interface InstagramPayload {
  platform: 'instagram';
  /** Caption (2200 character limit) */
  caption: string;
  /** Media is required for Instagram posts */
  media: {
    type: 'image' | 'video' | 'carousel';
    items: Array<{
      url: string;
      isVideo?: boolean;
    }>;
  };
  /** Location tag */
  locationId?: string;
  /** Tagged users */
    userId: string;
    x: number;
    y: number;
  }[];
  /** Scheduled publish time */
  scheduledPublishTime?: Date;
}

export interface TikTokPayload {
  platform: 'tiktok';
  /** Caption (300 character limit for TikTok) */
  caption: string;
  /** Video is required */
  video: {
    url: string;
    title?: string;
  };
  /** Privacy settings */
  privacy: {
    commentDisabled: boolean;
    duetDisabled: boolean;
    stitchDisabled: boolean;
  };
  /** Scheduled publish time */
  scheduledPublishTime?: Date;
}

/**
 * Union type for all platform payloads
 * Use discriminated union pattern for type-safe handling
 */
export type SocialPayload = 
  | TwitterPayload 
  | FacebookPayload 
  | TelegramPayload 
  | InstagramPayload 
  | TikTokPayload;

/**
 * Platform-specific configuration
 */
export interface PlatformConfig {
  name: string;
  displayName: string;
  enabled: boolean;
  maxRetries: number;
  timeoutMs: number;
  rateLimits: {
    requestsPerWindow: number;
    windowMs: number;
  };
}

/**
 * Result of a distribution attempt
 */
export interface DistributionResult {
  platform: social_platform;
  status: distribution_status;
  /** Platform-specific post ID if successful */
  postId?: string;
  /** URL to the published post */
  postUrl?: string;
  /** Content actually published (may be truncated) */
  publishedContent: string;
  /** Error details if failed */
  error?: {
    code: string;
    message: string;
    retryable: boolean;
    retryAfterMs?: number;
  };
  /** Timing metrics */
  timing: {
    startedAt: Date;
    completedAt: Date;
    durationMs: number;
  };
}

/**
 * Aggregate result for multi-platform distribution
 */
export interface DistributionReport {
  articleId: string;
  results: DistributionResult[];
  summary: {
    total: number;
    successful: number;
    failed: number;
    skipped: number;
  };
  /** Timestamps */
  startedAt: Date;
  completedAt: Date;
  totalDurationMs: number;
}

/**
 * Circuit breaker states
 */
export type CircuitState = 'closed' | 'open' | 'half-open';

/**
 * Circuit breaker status for a platform
 */
export interface CircuitBreakerStatus {
  platform: social_platform;
  state: CircuitState;
  failureCount: number;
  lastFailureAt?: Date;
  lastSuccessAt?: Date;
  /** When the circuit will transition from open to half-open */
  nextAttemptAt?: Date;
}

/**
 * Exponential backoff configuration
 */
export interface BackoffConfig {
  initialDelayMs: number;
  maxDelayMs: number;
  multiplier: number;
  jitter: boolean;
  maxRetries: number;
}

/**
 * Default backoff configuration
 */
export const DEFAULT_BACKOFF_CONFIG: BackoffConfig = {
  initialDelayMs: 1000,
  maxDelayMs: 60000,
  multiplier: 2,
  jitter: true,
  maxRetries: 3
};

/**
 * Platform-specific content formatting rules
 */
export interface ContentFormatting {
  /** Maximum text length */
  maxLength: number;
  /** Supported formatting options */
  supportsMarkdown: boolean;
  supportsHTML: boolean;
  /** Link handling */
  linkBehavior: 'preview' | 'inline' | 'none';
  /** Media requirements */
  requiresMedia: boolean;
  /** Hashtag support */
  hashtagLimit: number;
}

/**
 * Platform content formatting configurations
 */
export const PLATFORM_FORMATTING: Record<social_platform, ContentFormatting> = {
  twitter: {
    maxLength: 280,
    supportsMarkdown: false,
    supportsHTML: false,
    linkBehavior: 'inline',
    requiresMedia: false,
    hashtagLimit: 3
  },
  facebook: {
    maxLength: 63206,
    supportsMarkdown: false,
    supportsHTML: false,
    linkBehavior: 'preview',
    requiresMedia: false,
    hashtagLimit: 10
  },
  telegram: {
    maxLength: 4096,
    supportsMarkdown: true,
    supportsHTML: true,
    linkBehavior: 'preview',
    requiresMedia: false,
    hashtagLimit: 10
  },
  instagram: {
    maxLength: 2200,
    supportsMarkdown: false,
    supportsHTML: false,
    linkBehavior: 'none',
    requiresMedia: true,
    hashtagLimit: 30
  },
  tiktok: {
    maxLength: 300,
    supportsMarkdown: false,
    supportsHTML: false,
    linkBehavior: 'none',
    requiresMedia: true,
    hashtagLimit: 5
  }
};