/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Main Article Processing Pipeline
 * ============================================================================
 * 
 * Orchestrates the entire article publishing workflow:
 * 1. Article creation and storage
 * 2. Translation (EN ↔ OR) with cultural nuance
 * 3. Content moderation and approval
 * 4. Multi-platform distribution with resilience
 * 
 * ARCHITECTURAL NOTES:
 * - Uses the Command pattern for undoable operations
 * - Implements saga pattern for distributed transactions
 * - Each step is idempotent for safe retries
 * - Webhook sanitization applied at all external touchpoints
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { 
  TranslationService, 
  createTranslationService,
  TranslationRequest,
  TranslationResponse
} from '../translation';
import {
  DistributionService,
  createDistributionService,
  DistributionReport
} from '../distribution';
import {
  CircuitBreakerManager,
  createCircuitBreakerManager,
  getLogger,
  initializeLogger
} from '../resilience';
import { 
  article_status, 
  social_platform,
  ARTICLE_STATUS 
} from '../database/enums';

/**
 * Article data structure
 */
export interface Article {
  id: string;
  slug: string;
  title_en: string;
  title_or: string | null;
  content_en: string;
  content_or: string | null;
  status: article_status;
  seo_metadata: Record<string, any>;
  platform_post_ids: Record<string, string>;
  translation_version: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Pipeline configuration
 */
export interface PipelineConfig {
  supabase: {
    url: string;
    key: string;
  };
  translation: {
    provider: 'anthropic' | 'openai';
    model: 'claude-3.5-sonnet' | 'gpt-4o' | 'gpt-4-turbo';
  };
  distribution: {
    platforms: social_platform[];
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
    };
  };
  circuitBreaker?: {
    failureThreshold: number;
    successThreshold: number;
    timeoutMs: number;
  };
}

/**
 * Pipeline execution options
 */
export interface PipelineOptions {
  /** Skip translation if already translated */
  skipTranslation?: boolean;
  /** Force re-translation */
  forceRetranslation?: boolean;
  /** Target language for translation */
  targetLanguage?: 'en' | 'or';
  /** Platforms to distribute to (defaults to config) */
  platforms?: social_platform[];
  /** Skip approval step */
  autoApprove?: boolean;
  /** Read more URL override */
  readMoreUrl?: string;
}

/**
 * Pipeline execution result
 */
export interface PipelineResult {
  articleId: string;
  status: 'success' | 'partial' | 'failed';
  translation?: {
    success: boolean;
    confidence?: string;
    reviewRequired: boolean;
  };
  distribution?: DistributionReport;
  errors: Array<{
    stage: string;
    message: string;
    retryable: boolean;
  }>;
  timing: {
    startedAt: Date;
    completedAt: Date;
    totalDurationMs: number;
    stageTimings: Record<string, number>;
  };
}

/**
 * Article Processing Pipeline
 * Main orchestrator for the publishing workflow
 */
export class ArticlePipeline {
  private supabase: SupabaseClient;
  private translationService: TranslationService;
  private distributionService: DistributionService;
  private circuitBreakerManager: CircuitBreakerManager;
  private config: PipelineConfig;
  private logger = getLogger();

  constructor(config: PipelineConfig) {
    this.config = config;
    
    // Initialize Supabase client
    this.supabase = createClient(config.supabase.url, config.supabase.key);
    
    // Initialize translation service
    this.translationService = createTranslationService({
      provider: config.translation.provider,
      model: config.translation.model,
      temperature: 0.3,
      enableCache: true
    });
    
    // Initialize distribution service
    this.distributionService = createDistributionService({
      supabaseUrl: config.supabase.url,
      supabaseKey: config.supabase.key,
      credentials: config.distribution.credentials,
      circuitBreaker: config.circuitBreaker
    });
    
    // Initialize circuit breaker manager
    this.circuitBreakerManager = createCircuitBreakerManager(
      config.supabase.url,
      config.supabase.key,
      config.circuitBreaker
    );
  }

  /**
   * Initialize the pipeline (must be called before use)
   */
  async initialize(): Promise<void> {
    // Initialize logger
    initializeLogger(
      this.config.supabase.url,
      this.config.supabase.key,
      { minLevel: 'info' }
    );
    
    // Initialize circuit breakers
    await this.circuitBreakerManager.initialize(this.config.distribution.platforms);
    
    this.logger.info('Article pipeline initialized', {
      component: 'ArticlePipeline',
      operation: 'initialize'
    });
  }

  /**
   * Process an article through the full pipeline
   */
  async processArticle(
    articleId: string,
    options: PipelineOptions = {}
  ): Promise<PipelineResult> {
    const startTime = new Date();
    const stageTimings: Record<string, number> = {};
    const errors: PipelineResult['errors'] = [];

    this.logger.info('Starting article processing', {
      component: 'ArticlePipeline',
      operation: 'processArticle',
      articleId,
      metadata: { options }
    });

    // 1. Fetch and validate article
    const fetchStart = Date.now();
    const article = await this.fetchArticle(articleId);
    stageTimings['fetch'] = Date.now() - fetchStart;

    if (!article) {
      return this.createFailedResult(
        articleId,
        startTime,
        errors,
        stageTimings,
        'Article not found'
      );
    }

    // 2. Translation stage
    let translationResult: TranslationResponse | null = null;
    if (!options.skipTranslation || options.forceRetranslation) {
      const translateStart = Date.now();
      try {
        translationResult = await this.translateArticle(article, options);
        stageTimings['translation'] = Date.now() - translateStart;
        
        // Update article with translation
        await this.updateArticleTranslation(articleId, translationResult);
      } catch (error: any) {
        stageTimings['translation'] = Date.now() - translateStart;
        errors.push({
          stage: 'translation',
          message: error.message,
          retryable: true
        });
        
        this.logger.error('Translation failed', error, {
          component: 'ArticlePipeline',
          operation: 'translate',
          articleId
        });
      }
    }

    // 3. Approval stage (if not auto-approved)
    if (!options.autoApprove && article.status === ARTICLE_STATUS.DRAFT) {
      this.logger.info('Article requires approval', {
        component: 'ArticlePipeline',
        operation: 'approval',
        articleId
      });
      
      return {
        articleId,
        status: 'partial',
        translation: translationResult ? {
          success: true,
          confidence: translationResult.confidence,
          reviewRequired: (translationResult.reviewRequired?.length || 0) > 0
        } : undefined,
        errors: [{
          stage: 'approval',
          message: 'Article requires manual approval before distribution',
          retryable: false
        }],
        timing: {
          startedAt: startTime,
          completedAt: new Date(),
          totalDurationMs: Date.now() - startTime.getTime(),
          stageTimings
        }
      };
    }

    // 4. Set status to approved if auto-approved
    if (options.autoApprove && article.status === ARTICLE_STATUS.DRAFT) {
      await this.updateArticleStatus(articleId, ARTICLE_STATUS.APPROVED);
    }

    // 5. Distribution stage
    let distributionReport: DistributionReport | undefined;
    if (article.status === ARTICLE_STATUS.APPROVED || options.autoApprove) {
      const distributeStart = Date.now();
      try {
        const platforms = options.platforms || this.config.distribution.platforms;
        
        // Get translated content for distribution
        const updatedArticle = await this.fetchArticle(articleId);
        const language = options.targetLanguage || 'or';
        
        distributionReport = await this.distributionService.distributeToSocials(
          articleId,
          platforms,
          {
            language,
            readMoreUrl: options.readMoreUrl
          }
        );
        
        stageTimings['distribution'] = Date.now() - distributeStart;
        
        this.logger.info('Distribution completed', {
          component: 'ArticlePipeline',
          operation: 'distribute',
          articleId,
          metadata: {
            successful: distributionReport.summary.successful,
            failed: distributionReport.summary.failed
          }
        });
        
      } catch (error: any) {
        stageTimings['distribution'] = Date.now() - distributeStart;
        errors.push({
          stage: 'distribution',
          message: error.message,
          retryable: true
        });
        
        this.logger.error('Distribution failed', error, {
          component: 'ArticlePipeline',
          operation: 'distribute',
          articleId
        });
      }
    }

    // Determine final status
    const status = this.determineStatus(errors, distributionReport);

    return {
      articleId,
      status,
      translation: translationResult ? {
        success: true,
        confidence: translationResult.confidence,
        reviewRequired: (translationResult.reviewRequired?.length || 0) > 0
      } : undefined,
      distribution: distributionReport,
      errors,
      timing: {
        startedAt: startTime,
        completedAt: new Date(),
        totalDurationMs: Date.now() - startTime.getTime(),
        stageTimings
      }
    };
  }

  /**
   * Translate article content
   */
  private async translateArticle(
    article: Article,
    options: PipelineOptions
  ): Promise<TranslationResponse> {
    // Determine source and target languages
    const targetLanguage = options.targetLanguage || 'or';
    const sourceLanguage = targetLanguage === 'or' ? 'en' : 'en';
    
    // Check if already translated
    if (!options.forceRetranslation) {
      const existingTranslation = targetLanguage === 'or' 
        ? article.content_or 
        : article.title_en;
        
      if (existingTranslation) {
        this.logger.info('Using existing translation', {
          component: 'ArticlePipeline',
          operation: 'translate',
          articleId: article.id
        });
        
        return {
          title: targetLanguage === 'or' ? article.title_or! : article.title_en,
          content: targetLanguage === 'or' ? article.content_or! : article.content_en,
          metadata: {
            version: article.translation_version,
            translatedAt: new Date(article.updated_at),
            model: 'cached',
            mammaaksaUsed: [],
            culturalAdaptations: [],
            specializedTerms: []
          },
          confidence: 'high'
        };
      }
    }

    // Create translation request
    const request: TranslationRequest = {
      articleId: article.id,
      title: article.title_en,
      content: article.content_en,
      languages: {
        source: sourceLanguage,
        target: targetLanguage
      },
      context: {
        category: article.seo_metadata?.category || 'general',
        tone: 'formal'
      }
    };

    // Execute translation
    const result = await this.translationService.translate(request);
    
    await this.logger.logTranslationResult(
      article.id,
      sourceLanguage,
      targetLanguage,
      true,
      result.confidence
    );

    return result;
  }

  /**
   * Update article with translation
   */
  private async updateArticleTranslation(
    articleId: string,
    translation: TranslationResponse
  ): Promise<void> {
    const { error } = await this.supabase
      .from('articles')
      .update({
        title_or: translation.title,
        content_or: translation.content,
        translation_version: translation.metadata.version,
        translation_notes: JSON.stringify({
          mammaaksaUsed: translation.metadata.mammaaksaUsed,
          culturalAdaptations: translation.metadata.culturalAdaptations
        }),
        updated_at: new Date()
      })
      .eq('id', articleId);

    if (error) {
      throw new Error(`Failed to update translation: ${error.message}`);
    }
  }

  /**
   * Update article status
   */
  private async updateArticleStatus(
    articleId: string,
    status: article_status
  ): Promise<void> {
    const { error } = await this.supabase
      .from('articles')
      .update({ status, updated_at: new Date() })
      .eq('id', articleId);

    if (error) {
      throw new Error(`Failed to update status: ${error.message}`);
    }
  }

  /**
   * Fetch article from database
   */
  private async fetchArticle(articleId: string): Promise<Article | null> {
    const { data, error } = await this.supabase
      .from('articles')
      .select('*')
      .eq('id', articleId)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      throw new Error(`Failed to fetch article: ${error.message}`);
    }

    return data;
  }

  /**
   * Determine final pipeline status
   */
  private determineStatus(
    errors: PipelineResult['errors'],
    distribution?: DistributionReport
  ): 'success' | 'partial' | 'failed' {
    // No errors = success
    if (errors.length === 0 && distribution?.summary.successful > 0) {
      return 'success';
    }

    // Some successes but some errors = partial
    if (distribution && distribution.summary.successful > 0) {
      return 'partial';
    }

    // All failed
    return 'failed';
  }

  /**
   * Create a failed result
   */
  private createFailedResult(
    articleId: string,
    startTime: Date,
    errors: PipelineResult['errors'],
    stageTimings: Record<string, number>,
    message: string
  ): PipelineResult {
    errors.push({
      stage: 'fetch',
      message,
      retryable: false
    });

    return {
      articleId,
      status: 'failed',
      errors,
      timing: {
        startedAt: startTime,
        completedAt: new Date(),
        totalDurationMs: Date.now() - startTime.getTime(),
        stageTimings
      }
    };
  }

  /**
   * Retry a failed distribution
   */
  async retryDistribution(
    articleId: string,
    platform: social_platform
  ): Promise<DistributionReport> {
    return this.distributionService.distributeToSocials(
      articleId,
      [platform]
    );
  }

  /**
   * Get circuit breaker status for all platforms
   */
  getCircuitBreakerStatuses() {
    return this.circuitBreakerManager.getAllStatuses();
  }

  /**
   * Reset circuit breaker for a platform (admin operation)
   */
  async resetCircuitBreaker(platform: social_platform): Promise<void> {
    const cb = this.circuitBreakerManager.get(platform);
    if (cb) {
      await cb.reset();
      this.logger.info('Circuit breaker reset', {
        component: 'ArticlePipeline',
        operation: 'resetCircuitBreaker',
        platform
      });
    }
  }
}

/**
 * Factory function to create the pipeline
 */
export function createPipeline(config: PipelineConfig): ArticlePipeline {
  return new ArticlePipeline(config);
}

export default ArticlePipeline;