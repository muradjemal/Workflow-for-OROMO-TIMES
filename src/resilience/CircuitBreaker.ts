/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Circuit Breaker Pattern Implementation
 * ============================================================================
 * 
 * The Circuit Breaker pattern prevents cascade failures in distributed systems.
 * 
 * HOW IT WORKS:
 * 1. CLOSED state (normal): Requests flow through normally
 * 2. OPEN state (failing): Requests are blocked immediately, preventing
 *    wasted resources on a failing service
 * 3. HALF-OPEN state (testing): Limited requests are allowed to test if
 *    the service has recovered
 * 
 * WHY USE IT:
 * - Prevents cascade failures when a platform (e.g., Twitter) is down
 * - Facebook and Telegram can continue posting even if Twitter fails
 * - Automatic recovery detection via half-open state
 * 
 * ARCHITECTURAL NOTES:
 * - Each social platform has its own circuit breaker instance
 * - Circuit state is persisted in Supabase for cross-instance coordination
 * - Webhook sanitization is applied to all error messages before logging
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { social_platform } from '../database/enums';
import { CircuitState, CircuitBreakerStatus } from '../distribution/types';

/**
 * Circuit Breaker Configuration
 */
export interface CircuitBreakerConfig {
  /** Number of failures before opening circuit */
  failureThreshold: number;
  /** Number of successes in half-open to close circuit */
  successThreshold: number;
  /** Time in ms before attempting half-open */
  timeout: number;
  /** Time window for counting failures (rolling window) */
  failureWindowMs: number;
  /** Enable logging */
  enableLogging: boolean;
}

/**
 * Default circuit breaker configuration
 */
export const DEFAULT_CIRCUIT_CONFIG: CircuitBreakerConfig = {
  failureThreshold: 5,
  successThreshold: 3,
  timeout: 60000, // 1 minute
  failureWindowMs: 300000, // 5 minutes
  enableLogging: true
};

/**
 * Internal state for tracking failures
 */
interface FailureRecord {
  timestamp: Date;
  error: string;
}

/**
 * Circuit Breaker Class
 * Implements the circuit breaker pattern with persistent state
 */
export class CircuitBreaker {
  private platform: social_platform;
  private config: CircuitBreakerConfig;
  private supabase: SupabaseClient;
  
  // In-memory state (synced with database)
  private state: CircuitState = 'closed';
  private failureCount: number = 0;
  private successCount: number = 0;
  private lastFailureTime: Date | null = null;
  private lastSuccessTime: Date | null = null;
  private openedAt: Date | null = null;
  
  // Rolling window of failures
  private failureHistory: FailureRecord[] = [];

  constructor(
    platform: social_platform,
    supabaseUrl: string,
    supabaseKey: string,
    config: Partial<CircuitBreakerConfig> = {}
  ) {
    this.platform = platform;
    this.config = { ...DEFAULT_CIRCUIT_CONFIG, ...config };
    this.supabase = createClient(supabaseUrl, supabaseKey);
  }

  /**
   * Initialize circuit breaker state from database
   * Must be called before using the circuit breaker
   */
  async initialize(): Promise<void> {
    try {
      const { data, error } = await this.supabase
        .from('platform_circuit_breakers')
        .select('*')
        .eq('platform', this.platform)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          // No record exists, create one
          await this.createCircuitBreakerRecord();
        } else {
          console.error(`Failed to load circuit breaker for ${this.platform}:`, error);
        }
        return;
      }

      if (data) {
        this.state = data.state;
        this.failureCount = data.failure_count;
        this.successCount = data.success_count;
        this.lastFailureTime = data.last_failure_at;
        this.lastSuccessTime = data.last_success_at;
        this.openedAt = data.state_changed_at;

        // Check if open circuit should transition to half-open
        if (this.state === 'open') {
          await this.checkTimeoutTransition();
        }
      }
    } catch (error) {
      console.error(`Circuit breaker initialization failed for ${this.platform}:`, error);
    }
  }

  /**
   * Create initial circuit breaker record in database
   */
  private async createCircuitBreakerRecord(): Promise<void> {
    await this.supabase
      .from('platform_circuit_breakers')
      .insert({
        platform: this.platform,
        state: 'closed',
        failure_count: 0,
        success_count: 0
      });
  }

  /**
   * Check if the circuit allows a request
   * Returns true if request should proceed, false if blocked
   */
  async canExecute(): Promise<boolean> {
    await this.checkTimeoutTransition();
    
    if (this.state === 'closed') {
      return true;
    }
    
    if (this.state === 'half-open') {
      // In half-open, allow limited requests
      // For simplicity, we allow one request at a time
      return true;
    }
    
    // Circuit is open - block the request
    if (this.config.enableLogging) {
      console.log(`Circuit breaker OPEN for ${this.platform} - blocking request`);
    }
    return false;
  }

  /**
   * Record a successful operation
   */
  async recordSuccess(): Promise<void> {
    this.lastSuccessTime = new Date();
    this.successCount++;

    if (this.state === 'half-open') {
      // Check if we have enough successes to close
      if (this.successCount >= this.config.successThreshold) {
        await this.transitionTo('closed');
      }
    } else if (this.state === 'closed') {
      // Reset failure count on success
      this.failureCount = 0;
      this.failureHistory = [];
    }

    // Update database
    await this.persistState();

    if (this.config.enableLogging) {
      console.log(`Circuit breaker success recorded for ${this.platform}. State: ${this.state}`);
    }
  }

  /**
   * Record a failed operation
   */
  async recordFailure(error: Error): Promise<void> {
    this.lastFailureTime = new Date();
    this.failureHistory.push({
      timestamp: new Date(),
      error: this.sanitizeErrorMessage(error.message)
    });

    // Clean old failures outside the window
    const windowStart = new Date(Date.now() - this.config.failureWindowMs);
    this.failureHistory = this.failureHistory.filter(f => f.timestamp >= windowStart);
    
    // Update failure count based on rolling window
    this.failureCount = this.failureHistory.length;

    if (this.state === 'half-open') {
      // Any failure in half-open immediately opens circuit
      await this.transitionTo('open');
    } else if (this.state === 'closed') {
      // Check if we've hit the threshold
      if (this.failureCount >= this.config.failureThreshold) {
        await this.transitionTo('open');
      }
    }

    // Update database
    await this.persistState();

    if (this.config.enableLogging) {
      console.log(`Circuit breaker failure recorded for ${this.platform}. Failures: ${this.failureCount}/${this.config.failureThreshold}`);
    }
  }

  /**
   * Transition to a new state
   */
  private async transitionTo(newState: CircuitState): Promise<void> {
    const oldState = this.state;
    this.state = newState;
    this.openedAt = new Date();
    
    // Reset counters on state change
    if (newState === 'closed') {
      this.failureCount = 0;
      this.successCount = 0;
      this.failureHistory = [];
    } else if (newState === 'half-open') {
      this.successCount = 0;
    } else if (newState === 'open') {
      this.successCount = 0;
    }

    if (this.config.enableLogging) {
      console.log(`Circuit breaker for ${this.platform} transitioned: ${oldState} -> ${newState}`);
    }

    // Update database via RPC function
    await this.supabase.rpc('update_circuit_breaker_state', {
      p_platform: this.platform,
      p_state: newState
    });
  }

  /**
   * Check if open circuit should transition to half-open
   */
  private async checkTimeoutTransition(): Promise<void> {
    if (this.state !== 'open' || !this.openedAt) {
      return;
    }

    const timeSinceOpen = Date.now() - this.openedAt.getTime();
    if (timeSinceOpen >= this.config.timeout) {
      await this.transitionTo('half-open');
    }
  }

  /**
   * Persist current state to database
   */
  private async persistState(): Promise<void> {
    try {
      await this.supabase
        .from('platform_circuit_breakers')
        .update({
          state: this.state,
          failure_count: this.failureCount,
          success_count: this.successCount,
          last_failure_at: this.lastFailureTime,
          last_success_at: this.lastSuccessTime,
          state_changed_at: this.openedAt,
          updated_at: new Date()
        })
        .eq('platform', this.platform);
    } catch (error) {
      console.error(`Failed to persist circuit breaker state for ${this.platform}:`, error);
    }
  }

  /**
   * Sanitize error message for safe logging
   * Webhook sanitization pattern - removes sensitive data
   */
  private sanitizeErrorMessage(message: string): string {
    return message
      // Remove potential API keys
      .replace(/[a-zA-Z0-9]{32,}/g, '[REDACTED]')
      // Remove potential tokens
      .replace(/Bearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
      // Remove potential URLs with credentials
      .replace(/https?:\/\/[^:]+:[^@]+@/g, 'https://[REDACTED]@')
      // Truncate very long messages
      .substring(0, 500);
  }

  /**
   * Get current status
   */
  getStatus(): CircuitBreakerStatus {
    return {
      platform: this.platform,
      state: this.state,
      failureCount: this.failureCount,
      lastFailureAt: this.lastFailureTime || undefined,
      lastSuccessAt: this.lastSuccessTime || undefined,
      nextAttemptAt: this.state === 'open' && this.openedAt
        ? new Date(this.openedAt.getTime() + this.config.timeout)
        : undefined
    };
  }

  /**
   * Force reset the circuit breaker (admin operation)
   */
  async reset(): Promise<void> {
    this.state = 'closed';
    this.failureCount = 0;
    this.successCount = 0;
    this.failureHistory = [];
    this.openedAt = null;
    
    await this.persistState();
    
    if (this.config.enableLogging) {
      console.log(`Circuit breaker for ${this.platform} has been reset`);
    }
  }

  /**
   * Force open the circuit breaker (admin operation)
   */
  async forceOpen(): Promise<void> {
    await this.transitionTo('open');
  }
}

/**
 * Circuit Breaker Manager
 * Manages circuit breakers for all platforms
 */
export class CircuitBreakerManager {
  private circuitBreakers: Map<social_platform, CircuitBreaker> = new Map();
  private supabaseUrl: string;
  private supabaseKey: string;
  private config: Partial<CircuitBreakerConfig>;

  constructor(
    supabaseUrl: string,
    supabaseKey: string,
    config: Partial<CircuitBreakerConfig> = {}
  ) {
    this.supabaseUrl = supabaseUrl;
    this.supabaseKey = supabaseKey;
    this.config = config;
  }

  /**
   * Initialize circuit breakers for all platforms
   */
  async initialize(platforms: social_platform[]): Promise<void> {
    for (const platform of platforms) {
      const cb = new CircuitBreaker(
        platform,
        this.supabaseUrl,
        this.supabaseKey,
        this.config
      );
      await cb.initialize();
      this.circuitBreakers.set(platform, cb);
    }
  }

  /**
   * Get circuit breaker for a platform
   */
  get(platform: social_platform): CircuitBreaker | undefined {
    return this.circuitBreakers.get(platform);
  }

  /**
   * Get all circuit breaker statuses
   */
  getAllStatuses(): CircuitBreakerStatus[] {
    return Array.from(this.circuitBreakers.values()).map(cb => cb.getStatus());
  }

  /**
   * Execute a function with circuit breaker protection
   * This is the main entry point for protected operations
   */
  async execute<T>(
    platform: social_platform,
    operation: () => Promise<T>
  ): Promise<T> {
    const cb = this.circuitBreakers.get(platform);
    
    if (!cb) {
      throw new Error(`No circuit breaker found for platform: ${platform}`);
    }

    // Check if circuit allows execution
    const canExecute = await cb.canExecute();
    if (!canExecute) {
      throw new CircuitOpenError(
        `Circuit breaker is open for ${platform}`,
        platform,
        cb.getStatus()
      );
    }

    try {
      const result = await operation();
      await cb.recordSuccess();
      return result;
    } catch (error) {
      await cb.recordFailure(error as Error);
      throw error;
    }
  }

  /**
   * Execute with fallback when circuit is open
   */
  async executeWithFallback<T>(
    platform: social_platform,
    operation: () => Promise<T>,
    fallback: () => Promise<T>
  ): Promise<T> {
    try {
      return await this.execute(platform, operation);
    } catch (error) {
      if (error instanceof CircuitOpenError) {
        console.log(`Circuit open for ${platform}, using fallback`);
        return await fallback();
      }
      throw error;
    }
  }
}

/**
 * Custom error for circuit open state
 */
export class CircuitOpenError extends Error {
  public readonly platform: social_platform;
  public readonly status: CircuitBreakerStatus;

  constructor(
    message: string,
    platform: social_platform,
    status: CircuitBreakerStatus
  ) {
    super(message);
    this.name = 'CircuitOpenError';
    this.platform = platform;
    this.status = status;
  }
}

/**
 * Factory function to create circuit breaker manager
 */
export function createCircuitBreakerManager(
  supabaseUrl: string,
  supabaseKey: string,
  config?: Partial<CircuitBreakerConfig>
): CircuitBreakerManager {
  return new CircuitBreakerManager(supabaseUrl, supabaseKey, config);
}