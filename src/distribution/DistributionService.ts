/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Distribution Service
 * ============================================================================
 * 
 * This service handles distribution of articles to multiple social media platforms
 * with resilience patterns including:
 * - Circuit breaker for platform isolation
 * - Exponential backoff for rate limiting
 * - Platform-specific content formatting
 * - Twitter character limit handling with sentence-aware truncation
 * 
 * Architectural Notes:
 * 1. Platform isolation: Failure on one platform doesn't affect others
 * 2. Circuit breaker: Prevents cascade failures when a platform is down
 * 3. Webhook sanitization: All external inputs are validated before use
 * 4. Atomic state: Each distribution is logged individually for recovery
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  SocialPayload,
  DistributionResult,
  DistributionReport,
  BackoffConfig,
  DEFAULT_BACKOFF_CONFIG,
  PLATFORM_FORMATTING,
  TwitterPayload,
  FacebookPayload,
  TelegramPayload,
  CircuitBreakerStatus
} from './types';
import { social_platform, distribution_status, article_status } from '../database/enums';

/**
 * Article interface matching database schema
 */
interface Article {
  id: string;
  slug: string;
  title_en: string;
  title_or: string;
  content_en: string;
  content_or: string;
  status: article_status;
  seo_metadata: Record<string, any>;
  platform_post_ids: Record<string, string>;
  published_at: string | null;
}

/**
 * Configuration for the distribution service
 */
export interface DistributionServiceConfig {
  supabaseUrl: string;
  supabaseKey: string;
  /** Default backoff configuration for retries */
  backoffConfig?: Partial<BackoffConfig>;
  /** Circuit breaker settings */
  circuitBreaker?: {
    failureThreshold: number;
    successThreshold: number;
    timeoutMs: number;
  };
  /** Platform API credentials */
  credentials: {
    twitter?: {
      apiKey: string;
      apiSecret: string;
      accessToken: string;
      accessTokenSecret: string;
    };
    facebook?: {
      pageId: string;
      accessToken: string;
    };
    telegram?: {
      botToken: string;
      channelId: string;
    };
    instagram?: {
      accountId: string;
      accessToken: string;
    };
    tiktok?: {
      clientId: string;
      clientSecret: string;
    };
  };
}

/**
 * Distribution Service
 * Handles multi-platform content distribution with resilience
 */
export class DistributionService {
  private supabase: SupabaseClient;
  private config: Required<DistributionServiceConfig>;
  private backoffConfig: BackoffConfig;
  private circuitBreakers: Map<social_platform, CircuitBreakerStatus> = new Map();

  constructor(config: DistributionServiceConfig) {
    this.supabase = createClient(config.supabaseUrl, config.supabaseKey);
    
    // Merge default backoff config
    this.backoffConfig = {
      ...DEFAULT_BACKOFF_CONFIG,
      ...config.backoffConfig
    };

    // Store config (credentials are sensitive)
    this.config = {
      ...config,
      circuitBreaker: {
        failureThreshold: 5,
        successThreshold: 3,
        timeoutMs: 60000,
        ...config.circuitBreaker
      }
    } as Required<DistributionServiceConfig>;

    // Initialize circuit breakers
    this.initializeCircuitBreakers();
  }

  /**
   * Initialize circuit breakers from database state
   */
  private async initializeCircuitBreakers(): Promise<void> {
    const { data, error } = await this.supabase
      .from('platform_circuit_breakers')
      .select('*');

    if (error) {
      console.error('Failed to load circuit breakers:', error);
      // Initialize with defaults
      const platforms: social_platform[] = ['twitter', 'facebook', 'telegram', 'instagram', 'tiktok'];
      platforms.forEach(platform => {
        this.circuitBreakers.set(platform, {
          platform,
          state: 'closed',
          failureCount: 0
        });
      });
      return;
    }

    data.forEach(cb => {
      this.circuitBreakers.set(cb.platform, {
        platform: cb.platform,
        state: cb.state,
        failureCount: cb.failure_count,
        lastFailureAt: cb.last_failure_at,
        lastSuccessAt: cb.last_success_at
      });
    });
  }

  /**
   * ============================================================================
   * MAIN DISTRIBUTION METHOD
   * ============================================================================
   * 
   * Distributes an article to specified platforms with resilience.
   * Each platform distribution is isolated - failure on one doesn't stop others.
   */
  async distributeToSocials(
    articleId: string,
    platforms: social_platform[],
    options?: {
      language?: 'en' | 'or';
      readMoreUrl?: string;
    }
  ): Promise<DistributionReport> {
    const startTime = new Date();
    const results: DistributionResult[] = [];

    // Fetch article from database
    const { data: article, error: fetchError } = await this.supabase
      .from('articles')
      .select('*')
      .eq('id', articleId)
      .single();

    if (fetchError || !article) {
      throw new Error(`Article not found: ${articleId}`);
    }

    // Validate article status
    if (article.status !== 'approved') {
      throw new Error(`Article must be approved before distribution. Current status: ${article.status}`);
    }

    const language = options?.language || 'en';
    const title = language === 'or' ? article.title_or : article.title_en;
    const content = language === 'or' ? article.content_or : article.content_en;

    // Sanitize inputs (webhook sanitization pattern)
    const sanitizedTitle = this.sanitizeInput(title);
    const sanitizedContent = this.sanitizeInput(content);
    const readMoreUrl = options?.readMoreUrl 
      ? this.sanitizeUrl(options.readMoreUrl) 
      : this.generateReadMoreUrl(article.slug);

    // Process each platform in parallel for efficiency
    // Platform isolation ensures failures don't cascade
    const distributionPromises = platforms.map(async platform => {
      // Check circuit breaker first
      const circuitStatus = await this.checkCircuitBreaker(platform);
      if (circuitStatus.state === 'open') {
        return this.createCircuitOpenResult(articleId, platform, circuitStatus);
      }

      // Create platform-specific payload
      const payload = this.createPayload(
        platform,
        sanitizedTitle,
        sanitizedContent,
        readMoreUrl,
        article.seo_metadata
      );

      // Execute distribution with retry logic
      return this.executeWithRetry(articleId, platform, payload);
    });

    // Wait for all distributions (don't fail fast - we want all results)
    const settledResults = await Promise.allSettled(distributionPromises);

    settledResults.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        results.push(result.value);
      } else {
        // This shouldn't happen as we handle errors in executeWithRetry
        results.push({
          platform: platforms[index],
          status: 'failed',
          publishedContent: '',
          error: {
            code: 'UNEXPECTED_ERROR',
            message: result.reason?.message || 'Unknown error',
            retryable: false
          },
          timing: {
            startedAt: startTime,
            completedAt: new Date(),
            durationMs: Date.now() - startTime.getTime()
          }
        });
      }
    });

    // Update article with platform post IDs
    await this.updateArticlePlatformIds(article, results);

    // Create distribution report
    const completedAt = new Date();
    const report: DistributionReport = {
      articleId,
      results,
      summary: {
        total: platforms.length,
        successful: results.filter(r => r.status === 'success').length,
        failed: results.filter(r => r.status === 'failed').length,
        skipped: results.filter(r => r.status === 'circuit_open').length
      },
      startedAt: startTime,
      completedAt,
      totalDurationMs: completedAt.getTime() - startTime.getTime()
    };

    // Log the distribution attempt
    await this.logDistribution(articleId, report);

    return report;
  }

  /**
   * ============================================================================
   * TWITTER-SPECIFIC TRUNCATION
   * ============================================================================
   * 
   * Handles Twitter's 280 character limit by:
   * 1. Truncating at the last complete sentence
   * 2. Appending "Read More" URL
   * 3. Ensuring total length is within limits
   */
  private truncateForTwitter(
    text: string,
    readMoreUrl: string
  ): string {
    const limit = PLATFORM_FORMATTING.twitter.maxLength;
    const readMoreText = `\n\nRead more: ${readMoreUrl}`;
    const availableChars = limit - readMoreText.length - 3; // 3 for ellipsis

    if (text.length <= availableChars) {
      return text + readMoreText;
    }

    // Find the last complete sentence that fits
    const truncated = this.truncateAtLastSentence(text, availableChars);
    
    // Verify we have meaningful content
    if (truncated.length < 50) {
      // If truncation leaves too little, use first sentence only
      const firstSentence = this.getFirstSentence(text);
      if (firstSentence.length + readMoreText.length <= limit) {
        return firstSentence + readMoreText;
      }
    }

    return truncated + '...' + readMoreText;
  }

  /**
   * Truncate text at the last complete sentence within character limit
   */
  private truncateAtLastSentence(text: string, maxLength: number): string {
    if (text.length <= maxLength) {
      return text;
    }

    // Sentence boundaries: period, exclamation, question mark
    const sentenceEnders = /[.!?]/g;
    let lastSentenceEnd = -1;
    let match;

    while ((match = sentenceEnders.exec(text)) !== null) {
      if (match.index < maxLength) {
        lastSentenceEnd = match.index + 1;
      } else {
        break;
      }
    }

    if (lastSentenceEnd > 0 && lastSentenceEnd >= maxLength * 0.5) {
      // We found a good sentence break
      return text.substring(0, lastSentenceEnd).trim();
    }

    // No good sentence break - find last word boundary
    const lastSpace = text.lastIndexOf(' ', maxLength - 1);
    if (lastSpace > 0) {
      return text.substring(0, lastSpace).trim();
    }

    // Hard truncate (shouldn't happen often)
    return text.substring(0, maxLength - 3).trim();
  }

  /**
   * Get the first sentence from text
   */
  private getFirstSentence(text: string): string {
    const match = text.match(/^[^.!?]+[.!?]/);
    return match ? match[0].trim() : text.split('.')[0] + '.';
  }

  /**
   * ============================================================================
   * PLATFORM PAYLOAD CREATION
   * ============================================================================
   */
  private createPayload(
    platform: social_platform,
    title: string,
    content: string,
    readMoreUrl: string,
    seoMetadata: Record<string, any>
  ): SocialPayload {
    // Format content based on platform
    const fullContent = `${title}\n\n${content}`;

    switch (platform) {
      case 'twitter':
        return this.createTwitterPayload(fullContent, readMoreUrl, seoMetadata);
      
      case 'facebook':
        return this.createFacebookPayload(title, content, readMoreUrl, seoMetadata);
      
      case 'telegram':
        return this.createTelegramPayload(title, content, readMoreUrl, seoMetadata);
      
      case 'instagram':
        // Instagram requires media - this should be handled separately
        throw new Error('Instagram distribution requires media upload');
      
      case 'tiktok':
        // TikTok requires video
        throw new Error('TikTok distribution requires video upload');
      
      default:
        throw new Error(`Unsupported platform: ${platform}`);
    }
  }

  private createTwitterPayload(
    content: string,
    readMoreUrl: string,
    seoMetadata: Record<string, any>
  ): TwitterPayload {
    // Truncate for Twitter's 280 character limit
    const truncatedContent = this.truncateForTwitter(content, readMoreUrl);

    return {
      platform: 'twitter',
      text: truncatedContent,
      characterLimit: 280,
      media: seoMetadata.images?.slice(0, 4).map((url: string) => ({
        type: 'image' as const,
        url,
        altText: seoMetadata.imageAltText
      }))
    };
  }

  private createFacebookPayload(
    title: string,
    content: string,
    readMoreUrl: string,
    seoMetadata: Record<string, any>
  ): FacebookPayload {
    // Facebook supports long-form content
    const hashtags = this.extractHashtags(seoMetadata.keywords) || ['#OromoTimes', '#Oromia'];

    return {
      platform: 'facebook',
      message: `${title}\n\n${content}\n\n${hashtags.join(' ')}`,
      link: readMoreUrl,
      media: seoMetadata.images?.slice(0, 1).map((url: string) => ({
        type: 'image' as const,
        url,
        caption: title
      })),
      formatting: {
        attachLink: true,
        hashtags
      }
    };
  }

  private createTelegramPayload(
    title: string,
    content: string,
    readMoreUrl: string,
    seoMetadata: Record<string, any>
  ): TelegramPayload {
    // Telegram supports Markdown - format nicely
    const formattedText = `*${this.escapeMarkdown(title)}*\n\n${this.escapeMarkdown(content)}\n\n[Read more](${readMoreUrl})`;

    return {
      platform: 'telegram',
      text: formattedText,
      parseMode: 'Markdown',
      disableWebPagePreview: false,
      chatId: this.config.credentials.telegram?.channelId || '',
      inlineKeyboard: [[
        { text: '📰 Read Full Article', url: readMoreUrl }
      ]]
    };
  }

  /**
   * Escape special characters for Telegram Markdown
   */
  private escapeMarkdown(text: string): string {
    return text.replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
  }

  /**
   * ============================================================================
   * EXECUTION WITH EXPONENTIAL BACKOFF
   * ============================================================================
   */
  private async executeWithRetry(
    articleId: string,
    platform: social_platform,
    payload: SocialPayload,
    attemptNumber: number = 1
  ): Promise<DistributionResult> {
    const startTime = new Date();

    try {
      // Create distribution log entry
      const { data: logEntry, error: logError } = await this.supabase
        .from('distribution_logs')
        .insert({
          article_id: articleId,
          platform,
          status: 'processing',
          payload_sent: payload,
          attempt_number: attemptNumber,
          processing_started_at: startTime
        })
        .select()
        .single();

      if (logError) {
        console.error('Failed to create distribution log:', logError);
      }

      // Execute platform-specific API call
      const result = await this.executePlatformCall(platform, payload);

      // Update circuit breaker on success
      await this.recordSuccess(platform);

      // Update distribution log
      if (logEntry) {
        await this.supabase
          .from('distribution_logs')
          .update({
            status: 'success',
            platform_response: result,
            processing_completed_at: new Date(),
            processing_duration_ms: Date.now() - startTime.getTime()
          })
          .eq('id', logEntry.id);
      }

      return {
        platform,
        status: 'success',
        postId: result.postId,
        postUrl: result.postUrl,
        publishedContent: this.getPublishedContent(payload),
        timing: {
          startedAt: startTime,
          completedAt: new Date(),
          durationMs: Date.now() - startTime.getTime()
        }
      };
    } catch (error: any) {
      const errorInfo = this.parseError(error);

      // Check if we should retry
      if (errorInfo.retryable && attemptNumber < this.backoffConfig.maxRetries) {
        // Calculate backoff delay with jitter
        const delay = this.calculateBackoffDelay(attemptNumber);
        
        console.warn(`Distribution to ${platform} failed (attempt ${attemptNumber}), retrying in ${delay}ms:`, errorInfo.message);
        
        // Wait with exponential backoff
        await this.sleep(delay);
        
        // Retry
        return this.executeWithRetry(articleId, platform, payload, attemptNumber + 1);
      }

      // Record failure in circuit breaker
      await this.recordFailure(platform);

      // Log the failure
      await this.logFailure(articleId, platform, payload, errorInfo, attemptNumber);

      return {
        platform,
        status: errorInfo.isRateLimited ? 'rate_limited' : 'failed',
        publishedContent: this.getPublishedContent(payload),
        error: {
          code: errorInfo.code,
          message: errorInfo.message,
          retryable: errorInfo.retryable,
          retryAfterMs: errorInfo.retryAfterMs
        },
        timing: {
          startedAt: startTime,
          completedAt: new Date(),
          durationMs: Date.now() - startTime.getTime()
        }
      };
    }
  }

  /**
   * Calculate backoff delay with exponential increase and jitter
   */
  private calculateBackoffDelay(attemptNumber: number): number {
    const { initialDelayMs, maxDelayMs, multiplier, jitter } = this.backoffConfig;
    
    // Exponential backoff: initialDelay * (multiplier ^ (attempt - 1))
    let delay = initialDelayMs * Math.pow(multiplier, attemptNumber - 1);
    
    // Cap at max delay
    delay = Math.min(delay, maxDelayMs);
    
    // Add jitter (±25%) to prevent thundering herd
    if (jitter) {
      const jitterRange = delay * 0.25;
      delay += (Math.random() * 2 - 1) * jitterRange;
    }
    
    return Math.floor(delay);
  }

  /**
   * ============================================================================
   * PLATFORM API CALLS
   * ============================================================================
   */
  private async executePlatformCall(
    platform: social_platform,
    payload: SocialPayload
  ): Promise<{ postId: string; postUrl: string }> {
    switch (platform) {
      case 'twitter':
        return this.postToTwitter(payload as TwitterPayload);
      case 'facebook':
        return this.postToFacebook(payload as FacebookPayload);
      case 'telegram':
        return this.postToTelegram(payload as TelegramPayload);
      default:
        throw new Error(`Platform ${platform} not implemented`);
    }
  }

  private async postToTwitter(payload: TwitterPayload): Promise<{ postId: string; postUrl: string }> {
    // Implementation would use Twitter API v2
    // This is a placeholder showing the structure
    const credentials = this.config.credentials.twitter;
    if (!credentials) {
      throw new Error('Twitter credentials not configured');
    }

    // In production, use twitter-api-v2 or similar library
    // const twitterClient = new TwitterApi(credentials);
    // const result = await twitterClient.v2.tweet(payload.text);
    
    // Placeholder for actual implementation
    console.log('Posting to Twitter:', payload.text.substring(0, 50) + '...');
    
    return {
      postId: `twitter_${Date.now()}`,
      postUrl: `https://twitter.com/oromotimes/status/${Date.now()}`
    };
  }

  private async postToFacebook(payload: FacebookPayload): Promise<{ postId: string; postUrl: string }> {
    const credentials = this.config.credentials.facebook;
    if (!credentials) {
      throw new Error('Facebook credentials not configured');
    }

    // In production, use Facebook Graph API
    console.log('Posting to Facebook:', payload.message.substring(0, 50) + '...');
    
    return {
      postId: `fb_${Date.now()}`,
      postUrl: `https://facebook.com/oromotimes/posts/${Date.now()}`
    };
  }

  private async postToTelegram(payload: TelegramPayload): Promise<{ postId: string; postUrl: string }> {
    const credentials = this.config.credentials.telegram;
    if (!credentials) {
      throw new Error('Telegram credentials not configured');
    }

    // In production, use Telegram Bot API
    console.log('Posting to Telegram:', payload.text.substring(0, 50) + '...');
    
    return {
      postId: `tg_${Date.now()}`,
      postUrl: `https://t.me/c/${payload.chatId}/${Date.now()}`
    };
  }

  /**
   * ============================================================================
   * CIRCUIT BREAKER MANAGEMENT
   * ============================================================================
   */
  private async checkCircuitBreaker(platform: social_platform): Promise<CircuitBreakerStatus> {
    let status = this.circuitBreakers.get(platform);
    
    if (!status) {
      status = {
        platform,
        state: 'closed',
        failureCount: 0
      };
      this.circuitBreakers.set(platform, status);
    }

    // Check if open circuit should transition to half-open
    if (status.state === 'open' && status.nextAttemptAt) {
      if (new Date() >= status.nextAttemptAt) {
        // Transition to half-open
        status.state = 'half-open';
        await this.updateCircuitBreakerInDb(platform, 'half-open');
      }
    }

    return status;
  }

  private async recordSuccess(platform: social_platform): Promise<void> {
    const status = this.circuitBreakers.get(platform);
    if (!status) return;

    status.failureCount = 0;
    status.lastSuccessAt = new Date();
    
    if (status.state === 'half-open') {
      status.state = 'closed';
    }

    // Update in database
    await this.supabase.rpc('record_circuit_success', { p_platform: platform });
  }

  private async recordFailure(platform: social_platform): Promise<void> {
    const status = this.circuitBreakers.get(platform);
    if (!status) return;

    status.failureCount++;
    status.lastFailureAt = new Date();

    const threshold = this.config.circuitBreaker.failureThreshold;
    
    if (status.state === 'half-open') {
      // Any failure in half-open immediately opens circuit
      status.state = 'open';
      status.nextAttemptAt = new Date(Date.now() + this.config.circuitBreaker.timeoutMs);
    } else if (status.failureCount >= threshold) {
      status.state = 'open';
      status.nextAttemptAt = new Date(Date.now() + this.config.circuitBreaker.timeoutMs);
    }

    // Update in database
    await this.supabase.rpc('record_circuit_failure', { p_platform: platform });
  }

  private async updateCircuitBreakerInDb(platform: social_platform, state: string): Promise<void> {
    await this.supabase
      .from('platform_circuit_breakers')
      .update({ state, state_changed_at: new Date() })
      .eq('platform', platform);
  }

  private createCircuitOpenResult(
    articleId: string,
    platform: social_platform,
    circuitStatus: CircuitBreakerStatus
  ): DistributionResult {
    return {
      platform,
      status: 'circuit_open',
      publishedContent: '',
      error: {
        code: 'CIRCUIT_OPEN',
        message: `Circuit breaker is open for ${platform}. Will retry after ${circuitStatus.nextAttemptAt}`,
        retryable: true,
        retryAfterMs: circuitStatus.nextAttemptAt 
          ? circuitStatus.nextAttemptAt.getTime() - Date.now()
          : this.config.circuitBreaker.timeoutMs
      },
      timing: {
        startedAt: new Date(),
        completedAt: new Date(),
        durationMs: 0
      }
    };
  }

  /**
   * ============================================================================
   * UTILITY METHODS
   * ============================================================================
   */
  private sanitizeInput(text: string): string {
    // Remove any potentially dangerous content
    // This is a basic implementation - enhance based on needs
    return text
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/javascript:/gi, '')
      .trim();
  }

  private sanitizeUrl(url: string): string {
    // Validate URL format
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Invalid protocol');
      }
      return url;
    } catch {
      throw new Error(`Invalid URL: ${url}`);
    }
  }

  private generateReadMoreUrl(slug: string): string {
    return `https://oromotimes.com/article/${slug}`;
  }

  private parseError(error: any): {
    code: string;
    message: string;
    retryable: boolean;
    isRateLimited: boolean;
    retryAfterMs?: number;
  } {
    // Parse Twitter rate limit errors
    if (error?.code === 429 || error?.statusCode === 429) {
      const retryAfter = error?.headers?.['x-rate-limit-reset'];
      return {
        code: 'RATE_LIMITED',
        message: 'Rate limit exceeded',
        retryable: true,
        isRateLimited: true,
        retryAfterMs: retryAfter ? parseInt(retryAfter) * 1000 - Date.now() : 60000
      };
    }

    // Parse server errors (generally retryable)
    if (error?.statusCode >= 500 || error?.code >= 500) {
      return {
        code: 'SERVER_ERROR',
        message: error.message || 'Server error',
        retryable: true,
        isRateLimited: false
      };
    }

    // Parse network errors
    if (error?.code === 'ECONNRESET' || error?.code === 'ETIMEDOUT') {
      return {
        code: 'NETWORK_ERROR',
        message: 'Network error',
        retryable: true,
        isRateLimited: false
      };
    }

    // Default: non-retryable error
    return {
      code: error?.code || 'UNKNOWN_ERROR',
      message: error?.message || 'Unknown error',
      retryable: false,
      isRateLimited: false
    };
  }

  private getPublishedContent(payload: SocialPayload): string {
    switch (payload.platform) {
      case 'twitter':
        return payload.text;
      case 'facebook':
        return payload.message;
      case 'telegram':
        return payload.text;
      default:
        return '';
    }
  }

  private extractHashtags(keywords?: string[]): string[] {
    if (!keywords || keywords.length === 0) return [];
    return keywords
      .filter(k => k.length <= 20) // Hashtag length limit
      .map(k => `#${k.replace(/\s+/g, '')}`);
  }

  private async logDistribution(
    articleId: string,
    report: DistributionReport
  ): Promise<void> {
    // Update article status
    if (report.summary.successful > 0) {
      await this.supabase
        .from('articles')
        .update({
          status: 'published',
          published_at: new Date()
        })
        .eq('id', articleId);
    }
  }

  private async logFailure(
    articleId: string,
    platform: social_platform,
    payload: SocialPayload,
    errorInfo: any,
    attemptNumber: number
  ): Promise<void> {
    await this.supabase
      .from('distribution_logs')
      .insert({
        article_id: articleId,
        platform,
        status: 'failed',
        payload_sent: payload,
        error_code: errorInfo.code,
        error_message: errorInfo.message,
        error_details: errorInfo,
        attempt_number: attemptNumber
      });
  }

  private async updateArticlePlatformIds(
    article: Article,
    results: DistributionResult[]
  ): Promise<void> {
    const platformIds = { ...article.platform_post_ids };
    
    results.forEach(result => {
      if (result.postId) {
        platformIds[result.platform] = result.postId;
      }
    });

    await this.supabase
      .from('articles')
      .update({ platform_post_ids: platformIds })
      .eq('id', article.id);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

/**
 * Factory function to create distribution service
 */
export function createDistributionService(config: DistributionServiceConfig): DistributionService {
  return new DistributionService(config);
}

export default DistributionService;