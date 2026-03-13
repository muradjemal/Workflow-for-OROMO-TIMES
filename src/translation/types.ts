/**
 * ============================================================================
 * OROMO TIMES AI Pipeline - Translation Types
 * ============================================================================
 * 
 * Architectural Notes:
 * 1. Separate source/target language types ensure compile-time safety for
 *    bidirectional translation operations.
 * 2. TranslationMetadata tracks quality metrics and cultural adaptations.
 * 3. MammaaksaReference allows tracking of proverbs used in translations.
 */

export type Language = 'en' | 'or';

export interface LanguagePair {
  source: Language;
  target: Language;
}

export interface MammaaksaReference {
  /** The original Oromo proverb */
  original: string;
  /** Literal translation for context */
  literalTranslation: string;
  /** Cultural context/explanation */
  culturalContext: string;
  /** Usage context in the article */
  usageContext: string;
}

export interface TranslationMetadata {
  /** Version number for tracking revisions */
  version: number;
  /** Timestamp of translation */
  translatedAt: Date;
  /** Model used for translation */
  model: 'claude-3.5-sonnet' | 'gpt-4o' | 'gpt-4-turbo';
  /** Quality score from self-evaluation (0-1) */
  qualityScore?: number;
  /** Proverbs referenced in this translation */
  mammaaksaUsed: MammaaksaReference[];
  /** Notes on cultural adaptations made */
  culturalAdaptations: string[];
  /** Terms that required special handling */
  specializedTerms: Array<{
    term: string;
    handling: string;
    rationale: string;
  }>;
}

export interface TranslationRequest {
  /** Article unique identifier */
  articleId: string;
  /** Content to translate */
  content: string;
  /** Title to translate */
  title: string;
  /** Language pair for translation */
  languages: LanguagePair;
  /** Context for the translation (helps with disambiguation) */
  context?: {
    category?: 'politics' | 'culture' | 'sports' | 'business' | 'health' | 'general';
    targetAudience?: 'general' | 'youth' | 'elders' | 'diaspora';
    tone?: 'formal' | 'semi-formal' | 'conversational';
  };
  /** Previous translation for revision (if any) */
  previousTranslation?: {
    content: string;
    title: string;
    feedback?: string;
  };
}

export interface TranslationResponse {
  /** Translated title */
  title: string;
  /** Translated content */
  content: string;
  /** Metadata about the translation */
  metadata: TranslationMetadata;
  /** Alternative translations for key phrases */
  alternatives?: Array<{
    original: string;
    translation: string;
    context: string;
  }>;
  /** Confidence level for the translation */
  confidence: 'high' | 'medium' | 'low';
  /** Segments requiring human review */
  reviewRequired?: Array<{
    segment: string;
    reason: string;
    suggestion?: string;
  }>;
}

/**
 * Supported journalistic tones in Afaan Oromoo
 */
export const JOURNALISTIC_TONES = {
  FORMAL: 'dhiyaata',        // Official news, government announcements
  SEMI_FORMAL: 'giddu galee', // Feature stories, interviews
  CONVERSATIONAL: 'walitti dhufee' // Opinion pieces, blogs
} as const;

/**
 * Common Oromo Mammaaksa (Proverbs) Reference Database
 * Used to guide AI in culturally appropriate translation
 */
export const MAMMAAKSA_DATABASE: MammaaksaReference[] = [
  {
    original: "Hiriya badde, bultii dha.",
    literalTranslation: "A lost friend is a morning [loss].",
    culturalContext: "Emphasizes the value of friendship and the regret of losing a friend. Used in contexts about relationships and social bonds.",
    usageContext: "social commentary, relationship advice"
  },
  {
    original: "Nama yaadachuu dhibee, bishaan finca'a.",
    literalTranslation: "A person who worries about illness urinates water.",
    culturalContext: "Advises against excessive worry about things that haven't happened. Similar to 'don't borrow trouble.'",
    usageContext: "health, mental wellness, advice"
  },
  {
    original: "Walgahii fi afaan lolaa hin beekanu.",
    literalTranslation: "Meeting and war tongue do not know each other.",
    culturalContext: "Diplomatic language differs from confrontational language. Used in political contexts.",
    usageContext: "politics, diplomacy, conflict resolution"
  },
  {
    original: "Kophaa dubbisuun, wallaalummaa agarsiisa.",
    literalTranslation: "Reading alone shows foolishness.",
    culturalContext: "Learning should be shared and discussed. Emphasizes communal knowledge.",
    usageContext: "education, knowledge sharing"
  },
  {
    original: "Gariin tokko, tokko garii.",
    literalTranslation: "One for another, another for one.",
    culturalContext: "Interdependence and mutual support. Core Oromo value of 'nyaataa' (mutual help).",
    usageContext: "community, cooperation, social values"
  }
];