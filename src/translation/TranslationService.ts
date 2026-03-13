/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Translation Service
 * ============================================================================
 * 
 * This service handles bidirectional translation between English and Afaan Oromoo
 * using LLM orchestration via LangChain/Vercel AI SDK.
 * 
 * Architectural Notes:
 * 1. Uses the Strategy pattern to support multiple LLM providers
 * 2. Implements retry logic with exponential backoff for API resilience
 * 3. Caches translations to avoid redundant API calls
 * 4. Supports streaming for long-form content
 */

import { ChatAnthropic } from '@langchain/anthropic';
import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage, SystemMessage, AIMessage } from '@langchain/core/messages';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { JsonOutputParser } from '@langchain/core/output_parsers';
import { RunnableSequence } from '@langchain/core/runnables';
import {
  TranslationRequest,
  TranslationResponse,
  TranslationMetadata,
  LanguagePair
} from './types';
import { generateTranslationPrompt, generateUserPrompt } from './prompts';

/**
 * Configuration for the translation service
 */
export interface TranslationServiceConfig {
  /** Primary LLM provider */
  provider: 'anthropic' | 'openai';
  /** Model to use */
  model: 'claude-3.5-sonnet' | 'gpt-4o' | 'gpt-4-turbo';
  /** Temperature for translation (lower = more consistent) */
  temperature?: number;
  /** Maximum tokens for response */
  maxTokens?: number;
  /** Enable caching of translations */
  enableCache?: boolean;
  /** Retry configuration */
  retryConfig?: {
    maxRetries: number;
    initialDelayMs: number;
    maxDelayMs: number;
    backoffMultiplier: number;
  };
}

/**
 * Default configuration values
 */
const DEFAULT_CONFIG: Required<Omit<TranslationServiceConfig, 'provider' | 'model'>> = {
  temperature: 0.3, // Lower temperature for consistent translation quality
  maxTokens: 4096,
  enableCache: true,
  retryConfig: {
    maxRetries: 3,
    initialDelayMs: 1000,
    maxDelayMs: 30000,
    backoffMultiplier: 2
  }
};

/**
 * Cache entry for translations
 */
interface CacheEntry {
  response: TranslationResponse;
  timestamp: Date;
  hash: string;
}

/**
 * Translation Service Class
 * Implements the Strategy pattern for LLM provider flexibility
 */
export class TranslationService {
  private config: Required<TranslationServiceConfig>;
  private llm: ChatAnthropic | ChatOpenAI;
  private cache: Map<string, CacheEntry> = new Map();
  private jsonParser: JsonOutputParser<TranslationResponse>;

  constructor(config: TranslationServiceConfig) {
    // Merge with defaults
    this.config = {
      ...DEFAULT_CONFIG,
      ...config
    } as Required<TranslationServiceConfig>;

    // Initialize the appropriate LLM
    this.llm = this.initializeLLM();
    
    // Initialize JSON parser
    this.jsonParser = new JsonOutputParser<TranslationResponse>();
  }

  /**
   * Initialize the LLM based on provider configuration
   */
  private initializeLLM(): ChatAnthropic | ChatOpenAI {
    if (this.config.provider === 'anthropic') {
      return new ChatAnthropic({
        modelName: 'claude-3-5-sonnet-20241022',
        temperature: this.config.temperature,
        maxTokens: this.config.maxTokens,
        anthropicApiKey: process.env.ANTHROPIC_API_KEY
      });
    } else {
      return new ChatOpenAI({
        modelName: this.config.model === 'gpt-4o' ? 'gpt-4o' : 'gpt-4-turbo-preview',
        temperature: this.config.temperature,
        maxTokens: this.config.maxTokens,
        openAIApiKey: process.env.OPENAI_API_KEY
      });
    }
  }

  /**
   * Generate a cache key for the request
   */
  private generateCacheKey(request: TranslationRequest): string {
    const content = `${request.articleId}:${request.languages.source}:${request.languages.target}:${request.title}:${request.content}`;
    // Simple hash function for cache key
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return hash.toString(16);
  }

  /**
   * Check cache for existing translation
   */
  private checkCache(key: string): TranslationResponse | null {
    if (!this.config.enableCache) return null;

    const entry = this.cache.get(key);
    if (!entry) return null;

    // Cache entries expire after 24 hours
    const maxAge = 24 * 60 * 60 * 1000; // 24 hours in ms
    if (Date.now() - entry.timestamp.getTime() > maxAge) {
      this.cache.delete(key);
      return null;
    }

    return entry.response;
  }

  /**
   * Store translation in cache
   */
  private setCache(key: string, response: TranslationResponse): void {
    if (!this.config.enableCache) return;

    this.cache.set(key, {
      response,
      timestamp: new Date(),
      hash: key
    });
  }

  /**
   * Execute with retry logic and exponential backoff
   */
  private async executeWithRetry<T>(
    operation: () => Promise<T>,
    operationName: string
  ): Promise<T> {
    const { maxRetries, initialDelayMs, maxDelayMs, backoffMultiplier } = this.config.retryConfig;
    
    let lastError: Error | null = null;
    let delay = initialDelayMs;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error as Error;
        
        // Check if error is retryable
        if (!this.isRetryableError(error)) {
          throw error;
        }

        console.warn(`${operationName} failed (attempt ${attempt}/${maxRetries}):`, error);
        
        if (attempt < maxRetries) {
          // Wait with exponential backoff
          await this.sleep(delay);
          delay = Math.min(delay * backoffMultiplier, maxDelayMs);
        }
      }
    }

    throw lastError || new Error(`${operationName} failed after ${maxRetries} retries`);
  }

  /**
   * Check if an error is retryable
   */
  private isRetryableError(error: any): boolean {
    // Rate limit errors
    if (error?.status === 429) return true;
    
    // Server errors
    if (error?.status >= 500 && error?.status < 600) return true;
    
    // Network errors
    if (error?.code === 'ECONNRESET' || error?.code === 'ETIMEDOUT') return true;
    
    // Provider-specific rate limit indicators
    if (error?.message?.includes('rate limit') || error?.message?.includes('quota')) {
      return true;
    }

    return false;
  }

  /**
   * Sleep utility
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Parse LLM response into structured TranslationResponse
   */
  private parseResponse(rawResponse: string, request: TranslationRequest): TranslationResponse {
    try {
      // Extract JSON from markdown code block if present
      let jsonStr = rawResponse;
      const jsonMatch = rawResponse.match(/```json\s*([\s\S]*?)```/);
      if (jsonMatch) {
        jsonStr = jsonMatch[1];
      }

      const parsed = JSON.parse(jsonStr);

      // Validate required fields
      if (!parsed.title || !parsed.content) {
        throw new Error('Missing required fields: title or content');
      }

      // Build metadata
      const metadata: TranslationMetadata = {
        version: request.previousTranslation ? 2 : 1,
        translatedAt: new Date(),
        model: this.config.model,
        qualityScore: parsed.metadata?.qualityScore,
        mammaaksaUsed: parsed.metadata?.mammaaksaUsed || [],
        culturalAdaptations: parsed.metadata?.culturalAdaptations || [],
        specializedTerms: parsed.metadata?.specializedTerms || []
      };

      return {
        title: parsed.title,
        content: parsed.content,
        metadata,
        alternatives: parsed.alternatives,
        confidence: parsed.confidence || 'medium',
        reviewRequired: parsed.reviewRequired
      };
    } catch (error) {
      console.error('Failed to parse translation response:', error);
      
      // Fallback: Return raw response as content
      return {
        title: request.title, // Keep original title as fallback
        content: rawResponse,
        metadata: {
          version: 1,
          translatedAt: new Date(),
          model: this.config.model,
          mammaaksaUsed: [],
          culturalAdaptations: [],
          specializedTerms: []
        },
        confidence: 'low',
        reviewRequired: [{
          segment: 'Full response',
          reason: 'Failed to parse structured response from LLM'
        }]
      };
    }
  }

  /**
   * Main translation method
   */
  async translate(request: TranslationRequest): Promise<TranslationResponse> {
    // Check cache first
    const cacheKey = this.generateCacheKey(request);
    const cached = this.checkCache(cacheKey);
    if (cached) {
      console.log(`Translation cache hit for article ${request.articleId}`);
      return cached;
    }

    // Generate prompts
    const systemPrompt = generateTranslationPrompt(request);
    const userPrompt = generateUserPrompt(request);

    // Execute translation with retry
    const rawResponse = await this.executeWithRetry(
      async () => {
        const messages = [
          new SystemMessage(systemPrompt),
          new HumanMessage(userPrompt)
        ];

        const response = await this.llm.invoke(messages);
        return response.content.toString();
      },
      'Translation'
    );

    // Parse response
    const translation = this.parseResponse(rawResponse, request);

    // Cache the result
    this.setCache(cacheKey, translation);

    return translation;
  }

  /**
   * Batch translation for multiple articles
   */
  async translateBatch(requests: TranslationRequest[]): Promise<TranslationResponse[]> {
    // Process in parallel with concurrency limit
    const concurrencyLimit = 5;
    const results: TranslationResponse[] = [];

    for (let i = 0; i < requests.length; i += concurrencyLimit) {
      const batch = requests.slice(i, i + concurrencyLimit);
      const batchResults = await Promise.all(
        batch.map(request => this.translate(request))
      );
      results.push(...batchResults);
    }

    return results;
  }

  /**
   * Validate translation quality
   * Returns a score (0-1) and flags for issues
   */
  async validateTranslation(
    original: { title: string; content: string },
    translated: { title: string; content: string },
    languages: LanguagePair
  ): Promise<{
    score: number;
    issues: string[];
    suggestions: string[];
  }> {
    const validationPrompt = `You are a translation quality validator. Compare the following original and translated texts.

Original (${languages.source}):
Title: ${original.title}
Content: ${original.content.substring(0, 500)}...

Translated (${languages.target}):
Title: ${translated.title}
Content: ${translated.content.substring(0, 500)}...

Evaluate the translation quality on these criteria:
1. Accuracy: Does the translation preserve the original meaning?
2. Fluency: Does the translation read naturally in the target language?
3. Completeness: Are all key points from the original present?
4. Tone consistency: Does the translation match the original's tone?

Respond in JSON format:
{
  "score": 0.0-1.0,
  "issues": ["List any issues found"],
  "suggestions": ["List improvement suggestions"]
}`;

    const response = await this.llm.invoke([
      new SystemMessage(validationPrompt)
    ]);

    try {
      const jsonMatch = response.content.toString().match(/```json\s*([\s\S]*?)```/);
      const jsonStr = jsonMatch ? jsonMatch[1] : response.content.toString();
      return JSON.parse(jsonStr);
    } catch {
      return {
        score: 0.5,
        issues: ['Unable to parse validation response'],
        suggestions: ['Manual review recommended']
      };
    }
  }

  /**
   * Clear translation cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): { size: number; keys: string[] } {
    return {
      size: this.cache.size,
      keys: Array.from(this.cache.keys())
    };
  }
}

/**
 * Factory function to create a translation service
 */
export function createTranslationService(
  config?: Partial<TranslationServiceConfig>
): TranslationService {
  const defaultConfig: TranslationServiceConfig = {
    provider: 'anthropic',
    model: 'claude-3.5-sonnet',
    temperature: 0.3,
    maxTokens: 4096,
    enableCache: true
  };

  return new TranslationService({ ...defaultConfig, ...config });
}

// Default export for convenience
export default TranslationService;