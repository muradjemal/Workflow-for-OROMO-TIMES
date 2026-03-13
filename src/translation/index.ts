/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Translation Module
 * ============================================================================
 * 
 * This module provides bidirectional translation between English and Afaan Oromoo
 * with cultural nuance preservation and mammaaksa (proverb) integration.
 * 
 * Usage:
 * ```typescript
 * import { createTranslationService, TranslationRequest } from './translation';
 * 
 * const service = createTranslationService({ provider: 'anthropic' });
 * 
 * const request: TranslationRequest = {
 *   articleId: 'abc-123',
 *   title: 'Ethiopia Announces New Reforms',
 *   content: 'The government unveiled...',
 *   languages: { source: 'en', target: 'or' }
 * };
 * 
 * const result = await service.translate(request);
 * ```
 */

// Types
export type {
  Language,
  LanguagePair,
  MammaaksaReference,
  TranslationMetadata,
  TranslationRequest,
  TranslationResponse,
} from './types';

export {
  JOURNALISTIC_TONES,
  MAMMAAKSA_DATABASE,
} from './types';

// Prompts
export {
  EN_TO_OR_SYSTEM_PROMPT,
  OR_TO_EN_SYSTEM_PROMPT,
  TRANSLATION_EXAMPLES,
  generateTranslationPrompt,
  generateUserPrompt,
} from './prompts';

// Service
export {
  TranslationService,
  TranslationServiceConfig,
  createTranslationService,
} from './TranslationService';

// Default export
export { createTranslationService as default } from './TranslationService';