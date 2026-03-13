/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Resilience Module
 * ============================================================================
 * 
 * Provides error handling, circuit breaker pattern, and structured logging
 * for the publishing pipeline.
 * 
 * Usage:
 * ```typescript
 * import { 
 *   CircuitBreakerManager, 
 *   CircuitOpenError,
 *   getLogger,
 *   initializeLogger 
 * } from './resilience';
 * 
 * // Initialize logger
 * const logger = initializeLogger(supabaseUrl, supabaseKey);
 * 
 * // Initialize circuit breakers
 * const cbManager = createCircuitBreakerManager(supabaseUrl, supabaseKey);
 * await cbManager.initialize(['twitter', 'facebook', 'telegram']);
 * 
 * // Execute with circuit breaker protection
 * try {
 *   const result = await cbManager.execute('twitter', async () => {
 *     return await postToTwitter(payload);
 *   });
 * } catch (error) {
 *   if (error instanceof CircuitOpenError) {
 *     logger.warn('Circuit is open, skipping...', { platform: 'twitter' });
 *   }
 * }
 * ```
 */

// Circuit Breaker
export {
  CircuitBreaker,
  CircuitBreakerConfig,
  CircuitBreakerManager,
  CircuitOpenError,
  DEFAULT_CIRCUIT_CONFIG,
  createCircuitBreakerManager
} from './CircuitBreaker';

// Structured Logger
export {
  StructuredLogger,
  LoggerConfig,
  LogLevel,
  LogContext,
  LogEntry,
  initializeLogger,
  getLogger
} from './StructuredLogger';

// Default export
export { createCircuitBreakerManager as default } from './CircuitBreaker';