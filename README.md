# OROMO TIMES AI Pipeline

A high-fidelity, bilingual (Afaan Oromoo & English) automated publishing system designed for the OROMO TIMES news organization. This system maintains cultural nuance during translation and ensures atomic state management between Supabase and multiple social media APIs.

## Features

### 🌐 Bidirectional Translation
- **English ↔ Afaan Oromoo** translation powered by Claude 3.5 Sonnet or GPT-4o
- **Mammaaksa Integration**: Automatically incorporates Oromo proverbs for culturally resonant translations
- **Journalistic Tone Enforcement**: Maintains formal news writing standards in both languages
- **Cultural Context Preservation**: Adapts idioms and metaphors rather than literal translation

### 📱 Multi-Platform Distribution
- **Twitter (X)**: Automatic truncation to 280 characters at sentence boundaries
- **Facebook**: Long-form content with link previews
- **Telegram**: Markdown formatting with inline keyboards
- **Platform Isolation**: Failures on one platform don't affect others

### 🛡️ Resilience Patterns
- **Circuit Breaker**: Prevents cascade failures when platforms are down
- **Exponential Backoff**: Handles rate limits gracefully
- **Automatic Retry**: Configurable retry logic with jitter
- **Structured Logging**: All operations logged with sensitive data redaction

### 🗄️ State Management
- **PostgreSQL Enums**: Type-safe article status management
- **JSONB Metadata**: Flexible SEO and platform-specific data storage
- **Distribution Logs**: Complete audit trail of all distribution attempts
- **Row Level Security**: Multi-tenant safety with proper access controls

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                    Article Processing Pipeline                   │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────┐    ┌──────────────┐    ┌──────────────────────┐  │
│  │ Article  │───▶│ Translation  │───▶│   Distribution       │  │
│  │ Creation │    │   Service    │    │     Service          │  │
│  └──────────┘    └──────────────┘    └──────────────────────┘  │
│       │                 │                      │                │
│       ▼                 ▼                      ▼                │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │                    Supabase (PostgreSQL)                 │   │
│  │  ┌─────────┐  ┌────────────────┐  ┌─────────────────┐   │   │
│  │  │ articles│  │ distribution_  │  │ circuit_        │   │   │
│  │  │         │  │ logs           │  │ breakers        │   │   │
│  │  └─────────┘  └────────────────┘  └─────────────────┘   │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │              Circuit Breaker Manager                     │   │
│  │  ┌───────┐  ┌───────┐  ┌─────────┐  ┌─────────┐        │   │
│  │  │Twitter│  │Facebook│ │Telegram │  │Instagram│        │   │
│  │  │  CB   │  │  CB   │  │   CB    │  │   CB    │        │   │
│  │  └───────┘  └───────┘  └─────────┘  └─────────┘        │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

## Installation

```bash
npm install @oromotimes/pipeline
```

## Quick Start

```typescript
import { createPipeline } from '@oromotimes/pipeline';

// Initialize the pipeline
const pipeline = createPipeline({
  supabase: {
    url: process.env.SUPABASE_URL!,
    key: process.env.SUPABASE_KEY!
  },
  translation: {
    provider: 'anthropic',
    model: 'claude-3.5-sonnet'
  },
  distribution: {
    platforms: ['twitter', 'facebook', 'telegram'],
    credentials: {
      twitter: {
        apiKey: process.env.TWITTER_API_KEY!,
        apiSecret: process.env.TWITTER_API_SECRET!,
        accessToken: process.env.TWITTER_ACCESS_TOKEN!,
        accessTokenSecret: process.env.TWITTER_ACCESS_TOKEN_SECRET!
      },
      facebook: {
        pageId: process.env.FACEBOOK_PAGE_ID!,
        accessToken: process.env.FACEBOOK_ACCESS_TOKEN!
      },
      telegram: {
        botToken: process.env.TELEGRAM_BOT_TOKEN!,
        channelId: process.env.TELEGRAM_CHANNEL_ID!
      }
    }
  }
});

// Initialize (required before processing)
await pipeline.initialize();

// Process an article through the full pipeline
const result = await pipeline.processArticle('article-uuid', {
  targetLanguage: 'or',  // Translate to Afaan Oromoo
  autoApprove: true,     // Skip manual approval
  platforms: ['twitter', 'facebook', 'telegram']
});

console.log('Processing result:', result.status);
console.log('Successful distributions:', result.distribution?.summary.successful);
```

## Database Schema

### Articles Table

```sql
CREATE TABLE articles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug VARCHAR(255) UNIQUE NOT NULL,
    title_en TEXT NOT NULL,
    title_or TEXT,
    content_en TEXT NOT NULL,
    content_or TEXT,
    status article_status NOT NULL DEFAULT 'draft',
    seo_metadata JSONB DEFAULT '{}'::jsonb,
    platform_post_ids JSONB DEFAULT '{}'::jsonb,
    translation_version INTEGER DEFAULT 1,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### Article Status Enum

```sql
CREATE TYPE article_status AS ENUM (
    'draft',
    'pending_review',
    'approved',
    'published',
    'failed'
);
```

### Distribution Logs Table

```sql
CREATE TABLE distribution_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID NOT NULL REFERENCES articles(id),
    platform social_platform NOT NULL,
    status distribution_status NOT NULL DEFAULT 'pending',
    payload_sent JSONB NOT NULL,
    platform_response JSONB,
    error_code VARCHAR(100),
    error_message TEXT,
    attempt_number INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## Translation System

### System Prompt Features

The translation system uses carefully engineered prompts that:

1. **Preserve Cultural Context**: Adapts idioms and proverbs rather than translating literally
2. **Handle Mammaaksa**: Integrates Oromo proverbs with explanations where appropriate
3. **Maintain Journalistic Standards**: Ensures news writing conventions in both languages
4. **Domain-Specific Vocabulary**: Uses established terminology for politics, culture, geography

### Example: Mammaaksa Integration

```typescript
// The system automatically handles proverbs like:
// English: "Actions speak louder than words"
// Afaan Oromoo: "Dubbiin qofa nama naggeessitee beekama, hojiin ammoo agarsiisa"

// Or uses a traditional Oromo proverb:
// "Afaan namaa fagoodha, hojiin ammoo dhiyaata"
// (Words are far, but deeds are near)
```

### Translation with Cultural Adaptation

```typescript
import { createTranslationService, TranslationRequest } from '@oromotimes/pipeline';

const translationService = createTranslationService({
  provider: 'anthropic',
  model: 'claude-3.5-sonnet'
});

const request: TranslationRequest = {
  articleId: 'article-123',
  title: 'Ethiopia Announces New Economic Reform Package',
  content: 'The government unveiled comprehensive reforms aimed at boosting investment...',
  languages: { source: 'en', target: 'or' },
  context: {
    category: 'business',
    tone: 'formal'
  }
};

const result = await translationService.translate(request);
console.log('Translated title:', result.title);
// Output: "Itoophiyaan Goolii Herrega Haaraa Mul'atte"
```

## Distribution System

### Platform-Specific Formatting

```typescript
// Twitter: 280 character limit with sentence-aware truncation
// "The government announced new reforms today. The package includes tax incentives... 
//  Read more: https://oromotimes.com/article/reforms"

// Facebook: Long-form with link preview
// Full article content with hashtags: #OromoTimes #Oromia #Ethiopia

// Telegram: Markdown with inline keyboard
// *Title* \n\n Content... \n\n [Read more](url)
// [+ Button: 📰 Read Full Article]
```

### Circuit Breaker Pattern

The system uses circuit breakers to prevent cascade failures:

```typescript
// When Twitter fails 5 times:
// - Circuit opens for Twitter
// - Facebook and Telegram continue posting
// - After 60 seconds, circuit transitions to half-open
// - One test request is allowed
// - If successful, circuit closes; if failed, opens again

// Check circuit breaker status
const statuses = pipeline.getCircuitBreakerStatuses();
// [
//   { platform: 'twitter', state: 'open', failureCount: 5 },
//   { platform: 'facebook', state: 'closed', failureCount: 0 },
//   { platform: 'telegram', state: 'closed', failureCount: 0 }
// ]

// Reset a circuit breaker (admin operation)
await pipeline.resetCircuitBreaker('twitter');
```

### Exponential Backoff

```typescript
// Retry delays with jitter to prevent thundering herd:
// Attempt 1: ~1 second
// Attempt 2: ~2 seconds  
// Attempt 3: ~4 seconds
// Maximum: 60 seconds
```

## Error Handling

### Platform Isolation

```typescript
// Example: Twitter API is down
// 1. Circuit breaker opens for Twitter
// 2. Facebook distribution proceeds normally
// 3. Telegram distribution proceeds normally
// 4. Error is logged for Twitter with retry information
// 5. Article is marked as "published" (partial success)

const result = await pipeline.processArticle('article-uuid');

if (result.status === 'partial') {
  console.log('Some platforms failed:', result.errors);
  // [ { stage: 'distribution', message: 'Circuit breaker open for twitter', ... } ]
}
```

### Structured Logging

```typescript
import { getLogger } from '@oromotimes/pipeline';

const logger = getLogger();

// All logs are structured JSON with sensitive data redacted
await logger.info('Article processed', {
  component: 'ArticlePipeline',
  operation: 'process',
  articleId: 'uuid',
  metadata: { platforms: ['twitter', 'facebook'] }
});

// Errors include stack traces and context
await logger.error('Distribution failed', error, {
  component: 'DistributionService',
  operation: 'distributeToSocials',
  articleId: 'uuid',
  platform: 'twitter'
});
```

## API Reference

### ArticlePipeline

| Method | Description |
|--------|-------------|
| `initialize()` | Initialize the pipeline (required before use) |
| `processArticle(id, options)` | Process an article through the full pipeline |
| `retryDistribution(id, platform)` | Retry a failed distribution |
| `getCircuitBreakerStatuses()` | Get all circuit breaker statuses |
| `resetCircuitBreaker(platform)` | Reset a circuit breaker |

### PipelineOptions

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `skipTranslation` | boolean | false | Skip translation step |
| `forceRetranslation` | boolean | false | Force re-translation |
| `targetLanguage` | 'en' \| 'or' | 'or' | Target language for translation |
| `platforms` | social_platform[] | config | Platforms to distribute to |
| `autoApprove` | boolean | false | Skip manual approval |
| `readMoreUrl` | string | auto-generated | URL for "Read More" links |

## Environment Variables

```bash
# Supabase
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_KEY=your-service-role-key

# LLM Provider
ANTHROPIC_API_KEY=your-anthropic-key
# or
OPENAI_API_KEY=your-openai-key

# Social Platforms
TWITTER_API_KEY=...
TWITTER_API_SECRET=...
TWITTER_ACCESS_TOKEN=...
TWITTER_ACCESS_TOKEN_SECRET=...

FACEBOOK_PAGE_ID=...
FACEBOOK_ACCESS_TOKEN=...

TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHANNEL_ID=...
```

## Database Migrations

Run migrations in order:

```bash
# Using Supabase CLI
supabase db push

# Or manually execute SQL files
psql -f supabase/migrations/001_articles_schema.sql
psql -f supabase/migrations/002_system_logs.sql
```

## Development

```bash
# Install dependencies
npm install

# Run in development mode
npm run dev

# Build for production
npm run build

# Run tests
npm test

# Type checking
npm run typecheck

# Linting
npm run lint
```

## License

MIT License - see [LICENSE](LICENSE) for details.

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run tests and linting
5. Submit a pull request

## Support

For questions or issues, please open an issue on GitHub or contact the OROMO TIMES development team.