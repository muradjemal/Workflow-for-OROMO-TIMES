/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Structured Logger
 * ============================================================================
 * 
 * A structured logging system for the publishing pipeline that:
 * 1. Logs to both console and Supabase for persistence
 * 2. Sanitizes sensitive data before logging
 * 3. Provides structured context for debugging
 * 4. Supports log levels and filtering
 * 
 * ARCHITECTURAL NOTES:
 * - All logs are structured JSON for easy parsing and querying
 * - Sensitive data (API keys, tokens) is automatically redacted
 * - Logs are correlated by request/article ID for tracing
 * - Failed logs are stored locally as fallback
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { social_platform } from '../database/enums';

/**
 * Log levels matching standard logging conventions
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'critical';

/**
 * Log context structure
 */
export interface LogContext {
  /** Component or module name */
  component: string;
  /** Operation being performed */
  operation: string;
  /** Related article ID if applicable */
  articleId?: string;
  /** Related platform if applicable */
  platform?: social_platform;
  /** Request correlation ID */
  requestId?: string;
  /** Additional metadata */
  metadata?: Record<string, any>;
}

/**
 * Structured log entry
 */
export interface LogEntry {
  id: string;
  timestamp: Date;
  level: LogLevel;
  message: string;
  context: LogContext;
  error?: {
    name: string;
    message: string;
    stack?: string;
    code?: string;
  };
  /** Duration in milliseconds if timing an operation */
  durationMs?: number;
}

/**
 * Logger configuration
 */
export interface LoggerConfig {
  /** Minimum log level to output */
  minLevel: LogLevel;
  /** Whether to log to console */
  consoleOutput: boolean;
  /** Whether to persist logs to database */
  persistToDb: boolean;
  /** Whether to include stack traces in errors */
  includeStackTrace: boolean;
  /** Custom redaction patterns */
  redactionPatterns: RegExp[];
}

/**
 * Default logger configuration
 */
const DEFAULT_LOGGER_CONFIG: LoggerConfig = {
  minLevel: 'info',
  consoleOutput: true,
  persistToDb: true,
  includeStackTrace: true,
  redactionPatterns: [
    // API keys
    /api[_-]?key['":\s]*['"]?([a-zA-Z0-9]{20,})['"]?/gi,
    // Bearer tokens
    /bearer\s+([a-zA-Z0-9._-]+)/gi,
    // Passwords
    /password['":\s]*['"]?([^'"}\s]+)['"]?/gi,
    // Connection strings with credentials
    /:\/\/([^:]+):([^@]+)@/g,
    // AWS keys
    /AKIA[0-9A-Z]{16}/g,
    // Private keys
    /-----BEGIN\s+PRIVATE\s+KEY-----[\s\S]*?-----END\s+PRIVATE\s+KEY-----/g
  ]
};

/**
 * Level priority for filtering
 */
const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  critical: 4
};

/**
 * Structured Logger Class
 */
export class StructuredLogger {
  private config: LoggerConfig;
  private supabase: SupabaseClient | null = null;
  private fallbackLogs: LogEntry[] = [];
  private contextStack: LogContext[] = [];

  constructor(
    supabaseUrl?: string,
    supabaseKey?: string,
    config: Partial<LoggerConfig> = {}
  ) {
    this.config = { ...DEFAULT_LOGGER_CONFIG, ...config };
    
    if (supabaseUrl && supabaseKey && this.config.persistToDb) {
      this.supabase = createClient(supabaseUrl, supabaseKey);
    }
  }

  /**
   * Push context onto stack for nested operations
   */
  pushContext(context: Partial<LogContext>): void {
    const currentContext = this.contextStack[this.contextStack.length - 1] || {
      component: 'unknown',
      operation: 'unknown'
    };
    this.contextStack.push({
      ...currentContext,
      ...context
    } as LogContext);
  }

  /**
   * Pop context from stack
   */
  popContext(): LogContext | undefined {
    return this.contextStack.pop();
  }

  /**
   * Get current context
   */
  private getCurrentContext(): LogContext {
    return this.contextStack[this.contextStack.length - 1] || {
      component: 'unknown',
      operation: 'unknown'
    };
  }

  /**
   * Generate unique log ID
   */
  private generateId(): string {
    return `log_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Redact sensitive information from string
   */
  private redact(text: string): string {
    let redacted = text;
    for (const pattern of this.config.redactionPatterns) {
      redacted = redacted.replace(pattern, '[REDACTED]');
    }
    return redacted;
  }

  /**
   * Redact sensitive information from object
   */
  private redactObject(obj: any): any {
    if (typeof obj === 'string') {
      return this.redact(obj);
    }
    if (typeof obj !== 'object' || obj === null) {
      return obj;
    }
    if (Array.isArray(obj)) {
      return obj.map(item => this.redactObject(item));
    }
    const redacted: any = {};
    for (const [key, value] of Object.entries(obj)) {
      // Check if key name suggests sensitive data
      const lowerKey = key.toLowerCase();
      if (
        lowerKey.includes('password') ||
        lowerKey.includes('secret') ||
        lowerKey.includes('token') ||
        lowerKey.includes('key') ||
        lowerKey.includes('credential')
      ) {
        redacted[key] = '[REDACTED]';
      } else {
        redacted[key] = this.redactObject(value);
      }
    }
    return redacted;
  }

  /**
   * Check if log level should be output
   */
  private shouldLog(level: LogLevel): boolean {
    return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[this.config.minLevel];
  }

  /**
   * Format log for console output
   */
  private formatConsoleOutput(entry: LogEntry): string {
    const timestamp = entry.timestamp.toISOString();
    const level = entry.level.toUpperCase().padEnd(8);
    const { component, operation, articleId, platform } = entry.context;
    
    let prefix = `[${timestamp}] ${level} [${component}:${operation}]`;
    if (articleId) prefix += ` [article:${articleId}]`;
    if (platform) prefix += ` [${platform}]`;
    
    let message = `${prefix} ${entry.message}`;
    
    if (entry.context.metadata && Object.keys(entry.context.metadata).length > 0) {
      message += `\n  Metadata: ${JSON.stringify(entry.context.metadata, null, 2)}`;
    }
    
    if (entry.error) {
      message += `\n  Error: ${entry.error.name}: ${entry.error.message}`;
      if (entry.error.code) {
        message += ` (code: ${entry.error.code})`;
      }
      if (this.config.includeStackTrace && entry.error.stack) {
        message += `\n  Stack: ${entry.error.stack}`;
      }
    }
    
    if (entry.durationMs !== undefined) {
      message += `\n  Duration: ${entry.durationMs}ms`;
    }
    
    return message;
  }

  /**
   * Core logging method
   */
  async log(
    level: LogLevel,
    message: string,
    context?: Partial<LogContext>,
    error?: Error,
    durationMs?: number
  ): Promise<void> {
    if (!this.shouldLog(level)) {
      return;
    }

    // Merge with current context
    const fullContext: LogContext = {
      ...this.getCurrentContext(),
      ...context
    };

    // Create log entry
    const entry: LogEntry = {
      id: this.generateId(),
      timestamp: new Date(),
      level,
      message: this.redact(message),
      context: {
        ...fullContext,
        metadata: fullContext.metadata ? this.redactObject(fullContext.metadata) : undefined
      },
      durationMs
    };

    // Add error information
    if (error) {
      entry.error = {
        name: error.name,
        message: this.redact(error.message),
        stack: this.config.includeStackTrace ? error.stack : undefined,
        code: (error as any).code
      };
    }

    // Console output
    if (this.config.consoleOutput) {
      const output = this.formatConsoleOutput(entry);
      switch (level) {
        case 'debug':
          console.debug(output);
          break;
        case 'info':
          console.info(output);
          break;
        case 'warn':
          console.warn(output);
          break;
        case 'error':
        case 'critical':
          console.error(output);
          break;
      }
    }

    // Database persistence
    if (this.config.persistToDb && this.supabase) {
      try {
        await this.supabase.from('system_logs').insert({
          id: entry.id,
          timestamp: entry.timestamp,
          level: entry.level,
          message: entry.message,
          context: entry.context,
          error: entry.error,
          duration_ms: entry.durationMs
        });
      } catch (dbError) {
        // Fallback to local storage if DB fails
        this.fallbackLogs.push(entry);
        console.warn('Failed to persist log to database, stored locally:', dbError);
      }
    }
  }

  /**
   * Convenience methods for each log level
   */
  async debug(message: string, context?: Partial<LogContext>): Promise<void> {
    return this.log('debug', message, context);
  }

  async info(message: string, context?: Partial<LogContext>, metadata?: Record<string, any>): Promise<void> {
    return this.log('info', message, { ...context, metadata });
  }

  async warn(message: string, context?: Partial<LogContext>, metadata?: Record<string, any>): Promise<void> {
    return this.log('warn', message, { ...context, metadata });
  }

  async error(message: string, error: Error, context?: Partial<LogContext>): Promise<void> {
    return this.log('error', message, context, error);
  }

  async critical(message: string, error: Error, context?: Partial<LogContext>): Promise<void> {
    return this.log('critical', message, context, error);
  }

  /**
   * Time an operation
   */
  async time<T>(
    operation: string,
    fn: () => Promise<T>,
    context?: Partial<LogContext>
  ): Promise<T> {
    const startTime = Date.now();
    try {
      const result = await fn();
      const duration = Date.now() - startTime;
      await this.log('info', `Operation completed: ${operation}`, context, undefined, duration);
      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      await this.log('error', `Operation failed: ${operation}`, context, error as Error, duration);
      throw error;
    }
  }

  /**
   * Log distribution result
   */
  async logDistributionResult(
    articleId: string,
    platform: social_platform,
    success: boolean,
    postId?: string,
    error?: Error
  ): Promise<void> {
    const level = success ? 'info' : 'error';
    const message = success
      ? `Successfully distributed to ${platform}`
      : `Failed to distribute to ${platform}`;
    
    await this.log(level, message, {
      component: 'DistributionService',
      operation: 'distribute',
      articleId,
      platform,
      metadata: { postId }
    }, error);
  }

  /**
   * Log translation result
   */
  async logTranslationResult(
    articleId: string,
    sourceLang: string,
    targetLang: string,
    success: boolean,
    confidence?: string,
    error?: Error
  ): Promise<void> {
    const level = success ? 'info' : 'error';
    const message = success
      ? `Translation completed: ${sourceLang} → ${targetLang}`
      : `Translation failed: ${sourceLang} → ${targetLang}`;
    
    await this.log(level, message, {
      component: 'TranslationService',
      operation: 'translate',
      articleId,
      metadata: { sourceLang, targetLang, confidence }
    }, error);
  }

  /**
   * Flush fallback logs to database
   */
  async flushFallbackLogs(): Promise<void> {
    if (this.fallbackLogs.length === 0 || !this.supabase) {
      return;
    }

    const logsToFlush = [...this.fallbackLogs];
    this.fallbackLogs = [];

    try {
      await this.supabase.from('system_logs').insert(
        logsToFlush.map(entry => ({
          id: entry.id,
          timestamp: entry.timestamp,
          level: entry.level,
          message: entry.message,
          context: entry.context,
          error: entry.error,
          duration_ms: entry.durationMs
        }))
      );
      console.info(`Flushed ${logsToFlush.length} fallback logs to database`);
    } catch (error) {
      // Put logs back if flush fails
      this.fallbackLogs = [...logsToFlush, ...this.fallbackLogs];
      console.error('Failed to flush fallback logs:', error);
    }
  }

  /**
   * Get fallback log count
   */
  getFallbackLogCount(): number {
    return this.fallbackLogs.length;
  }
}

// Singleton instance
let loggerInstance: StructuredLogger | null = null;

/**
 * Initialize the global logger
 */
export function initializeLogger(
  supabaseUrl?: string,
  supabaseKey?: string,
  config?: Partial<LoggerConfig>
): StructuredLogger {
  loggerInstance = new StructuredLogger(supabaseUrl, supabaseKey, config);
  return loggerInstance;
}

/**
 * Get the global logger instance
 */
export function getLogger(): StructuredLogger {
  if (!loggerInstance) {
    console.warn('Logger not initialized, creating with defaults');
    loggerInstance = new StructuredLogger(undefined, undefined, { persistToDb: false });
  }
  return loggerInstance;
}

export default StructuredLogger;