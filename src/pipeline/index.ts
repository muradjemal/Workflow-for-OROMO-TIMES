/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Pipeline Module
 * ============================================================================
 * 
 * Main orchestration module for the article publishing workflow.
 * 
 * Usage:
 * ```typescript
 * import { createPipeline } from './pipeline';
 * 
 * const pipeline = createPipeline({
 *   supabase: { url: process.env.SUPABASE_URL!, key: process.env.SUPABASE_KEY! },
 *   translation: { provider: 'anthropic', model: 'claude-3.5-sonnet' },
 *   distribution: {
 *     platforms: ['twitter', 'facebook', 'telegram'],
 *     credentials: { ... }
 *   }
 * });
 * 
 * await pipeline.initialize();
 * 
 * const result = await pipeline.processArticle('article-id', {
 *   targetLanguage: 'or',
 *   autoApprove: true
 * });
 * ```
 */

export {
  ArticlePipeline,
  PipelineConfig,
  PipelineOptions,
  PipelineResult,
  Article,
  createPipeline
} from './ArticlePipeline';

export { createPipeline as default } from './ArticlePipeline';