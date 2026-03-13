-- ============================================================================
-- OROMO TIMES AI Pipeline - Database Schema
-- Version: 1.0.0
-- 
-- Architectural Notes:
-- 1. JSONB is used for SEO metadata and platform-specific IDs because these
--    fields have flexible schemas that may evolve without requiring migrations.
-- 2. UUID primary keys ensure global uniqueness for distributed systems.
-- 3. Row Level Security (RLS) policies are included for multi-tenant safety.
-- ============================================================================

-- Create custom enum for article status
-- This ensures type safety at the database level and prevents invalid states
CREATE TYPE article_status AS ENUM (
    'draft',
    'pending_review',
    'approved',
    'published',
    'failed'
);

-- Create enum for supported social platforms
CREATE TYPE social_platform AS ENUM (
    'twitter',
    'facebook',
    'telegram',
    'instagram',
    'tiktok'
);

-- Create enum for distribution status
CREATE TYPE distribution_status AS ENUM (
    'pending',
    'processing',
    'success',
    'failed',
    'rate_limited',
    'circuit_open'
);

-- ============================================================================
-- ARTICLES TABLE
-- Stores bilingual content with translation metadata
-- ============================================================================
CREATE TABLE articles (
    -- Primary key using UUID for distributed system compatibility
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Content identification
    slug VARCHAR(255) UNIQUE NOT NULL,
    
    -- Bilingual title storage
    title_en TEXT NOT NULL,
    title_or TEXT,  -- Afaan Oromoo title (nullable until translated)
    
    -- Bilingual content storage
    content_en TEXT NOT NULL,
    content_or TEXT,  -- Afaan Oromoo content (nullable until translated)
    
    -- Status management with enum for type safety
    status article_status NOT NULL DEFAULT 'draft',
    
    -- SEO Metadata stored as JSONB for flexibility
    -- Example: {"keywords": ["oromo", "culture"], "meta_description": "...", "og_image": "..."}
    seo_metadata JSONB DEFAULT '{}'::jsonb,
    
    -- Platform-specific post IDs stored as JSONB
    -- Example: {"twitter": "1234567890", "facebook": "fb_post_123", "telegram": "msg_id"}
    platform_post_ids JSONB DEFAULT '{}'::jsonb,
    
    -- Translation metadata
    translation_version INTEGER DEFAULT 1,
    translation_notes TEXT,
    mammaaksa_used JSONB DEFAULT '[]'::jsonb,  -- Track proverbs used in translation
    
    -- Publishing timestamps
    published_at TIMESTAMPTZ,
    scheduled_for TIMESTAMPTZ,
    
    -- Audit fields
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES auth.users(id),
    updated_by UUID REFERENCES auth.users(id),
    
    -- Full-text search support for both languages
    search_vector_en TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(title_en, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(content_en, '')), 'B')
    ) STORED,
    
    search_vector_or TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce(title_or, '')), 'A') ||
        setweight(to_tsvector('simple', coalesce(content_or, '')), 'B')
    ) STORED
);

-- Indexes for common query patterns
CREATE INDEX idx_articles_status ON articles(status);
CREATE INDEX idx_articles_slug ON articles(slug);
CREATE INDEX idx_articles_published_at ON articles(published_at DESC);
CREATE INDEX idx_articles_search_en ON articles USING GIN(search_vector_en);
CREATE INDEX idx_articles_search_or ON articles USING GIN(search_vector_or);
CREATE INDEX idx_articles_platform_ids ON articles USING GIN(platform_post_ids);

-- Trigger for automatic updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_articles_updated_at
    BEFORE UPDATE ON articles
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- ============================================================================
-- DISTRIBUTION LOGS TABLE
-- Tracks each distribution attempt with detailed error information
-- ============================================================================
CREATE TABLE distribution_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Reference to the article being distributed
    article_id UUID NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    
    -- Platform and status
    platform social_platform NOT NULL,
    status distribution_status NOT NULL DEFAULT 'pending',
    
    -- Content actually sent to the platform (may be truncated/modified)
    payload_sent JSONB NOT NULL,
    
    -- Platform response stored for debugging and ID extraction
    platform_response JSONB,
    
    -- Error tracking with structured data
    error_code VARCHAR(100),
    error_message TEXT,
    error_details JSONB,
    
    -- Retry tracking
    attempt_number INTEGER DEFAULT 1,
    max_retries INTEGER DEFAULT 3,
    next_retry_at TIMESTAMPTZ,
    
    -- Rate limiting tracking
    rate_limit_remaining INTEGER,
    rate_limit_reset_at TIMESTAMPTZ,
    
    -- Circuit breaker state tracking
    circuit_state VARCHAR(20) DEFAULT 'closed',  -- closed, open, half-open
    circuit_opened_at TIMESTAMPTZ,
    
    -- Timing metrics
    processing_started_at TIMESTAMPTZ,
    processing_completed_at TIMESTAMPTZ,
    processing_duration_ms INTEGER,
    
    -- Audit
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for distribution logs
CREATE INDEX idx_distribution_logs_article_id ON distribution_logs(article_id);
CREATE INDEX idx_distribution_logs_platform ON distribution_logs(platform);
CREATE INDEX idx_distribution_logs_status ON distribution_logs(status);
CREATE INDEX idx_distribution_logs_next_retry ON distribution_logs(next_retry_at) 
    WHERE status = 'rate_limited' OR status = 'failed';
CREATE INDEX idx_distribution_logs_circuit ON distribution_logs(platform, circuit_state);

-- ============================================================================
-- PLATFORM CIRCUIT BREAKERS TABLE
-- Tracks circuit breaker state per platform (singleton per platform)
-- ============================================================================
CREATE TABLE platform_circuit_breakers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform social_platform UNIQUE NOT NULL,
    
    -- Circuit breaker state
    state VARCHAR(20) NOT NULL DEFAULT 'closed',  -- closed, open, half-open
    failure_count INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    
    -- Configuration
    failure_threshold INTEGER DEFAULT 5,
    success_threshold INTEGER DEFAULT 3,  -- For half-open to closed
    timeout_seconds INTEGER DEFAULT 60,   -- Time before trying half-open
    
    -- Timestamps
    last_failure_at TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    state_changed_at TIMESTAMPTZ DEFAULT NOW(),
    
    -- Audit
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Initialize circuit breakers for all platforms
INSERT INTO platform_circuit_breakers (platform) VALUES
    ('twitter'),
    ('facebook'),
    ('telegram'),
    ('instagram'),
    ('tiktok');

-- ============================================================================
-- ROW LEVEL SECURITY POLICIES
-- Webhook sanitization: RLS ensures that service role can bypass,
-- but authenticated users can only access appropriate content
-- ============================================================================
ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE distribution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_circuit_breakers ENABLE ROW LEVEL SECURITY;

-- Service role bypasses RLS (for backend operations)
CREATE POLICY "Service role bypasses RLS on articles"
    ON articles FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Service role bypasses RLS on distribution_logs"
    ON distribution_logs FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

CREATE POLICY "Service role bypasses RLS on circuit_breakers"
    ON platform_circuit_breakers FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- Authenticated users can read published articles
CREATE POLICY "Published articles are readable by authenticated users"
    ON articles FOR SELECT
    TO authenticated
    USING (status = 'published');

-- Editors can manage articles
CREATE POLICY "Editors can manage articles"
    ON articles FOR ALL
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM user_roles
            WHERE user_id = auth.uid()
            AND role IN ('editor', 'admin')
        )
    );

-- ============================================================================
-- UTILITY FUNCTIONS
-- ============================================================================

-- Function to get or create circuit breaker state
CREATE OR REPLACE FUNCTION get_circuit_breaker_state(p_platform social_platform)
RETURNS TABLE (
    state VARCHAR,
    failure_count INTEGER,
    failure_threshold INTEGER,
    timeout_seconds INTEGER,
    state_changed_at TIMESTAMPTZ
) AS $$
BEGIN
    RETURN QUERY
    SELECT 
        pcb.state::VARCHAR,
        pcb.failure_count,
        pcb.failure_threshold,
        pcb.timeout_seconds,
        pcb.state_changed_at
    FROM platform_circuit_breakers pcb
    WHERE pcb.platform = p_platform;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to update circuit breaker on success
CREATE OR REPLACE FUNCTION record_circuit_success(p_platform social_platform)
RETURNS VOID AS $$
DECLARE
    current_state VARCHAR;
    success_threshold_val INTEGER;
BEGIN
    -- Get current state
    SELECT state, success_threshold INTO current_state, success_threshold_val
    FROM platform_circuit_breakers
    WHERE platform = p_platform;
    
    IF current_state = 'half-open' THEN
        -- In half-open, need consecutive successes to close
        UPDATE platform_circuit_breakers
        SET 
            success_count = success_count + 1,
            failure_count = 0,
            state = CASE 
                WHEN success_count + 1 >= success_threshold_val THEN 'closed'
                ELSE state
            END,
            state_changed_at = CASE 
                WHEN success_count + 1 >= success_threshold_val THEN NOW()
                ELSE state_changed_at
            END,
            last_success_at = NOW(),
            updated_at = NOW()
        WHERE platform = p_platform;
    ELSE
        -- Normal success, reset failure count
        UPDATE platform_circuit_breakers
        SET 
            failure_count = 0,
            success_count = success_count + 1,
            last_success_at = NOW(),
            updated_at = NOW()
        WHERE platform = p_platform;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to update circuit breaker on failure
CREATE OR REPLACE FUNCTION record_circuit_failure(p_platform social_platform)
RETURNS VOID AS $$
DECLARE
    current_state VARCHAR;
    failure_threshold_val INTEGER;
    timeout_val INTEGER;
BEGIN
    -- Get current state
    SELECT state, failure_threshold, timeout_seconds 
    INTO current_state, failure_threshold_val, timeout_val
    FROM platform_circuit_breakers
    WHERE platform = p_platform;
    
    IF current_state = 'closed' THEN
        -- Increment failure count, open circuit if threshold reached
        UPDATE platform_circuit_breakers
        SET 
            failure_count = failure_count + 1,
            success_count = 0,
            state = CASE 
                WHEN failure_count + 1 >= failure_threshold_val THEN 'open'
                ELSE 'closed'
            END,
            state_changed_at = CASE 
                WHEN failure_count + 1 >= failure_threshold_val THEN NOW()
                ELSE state_changed_at
            END,
            last_failure_at = NOW(),
            updated_at = NOW()
        WHERE platform = p_platform;
        
    ELSIF current_state = 'half-open' THEN
        -- Any failure in half-open immediately opens circuit
        UPDATE platform_circuit_breakers
        SET 
            state = 'open',
            failure_count = failure_count + 1,
            success_count = 0,
            state_changed_at = NOW(),
            last_failure_at = NOW(),
            updated_at = NOW()
        WHERE platform = p_platform;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to check and transition open circuits to half-open
CREATE OR REPLACE FUNCTION check_circuit_timeout(p_platform social_platform)
RETURNS VARCHAR AS $$
DECLARE
    current_state VARCHAR;
    timeout_val INTEGER;
    changed_at TIMESTAMPTZ;
BEGIN
    SELECT state, timeout_seconds, state_changed_at
    INTO current_state, timeout_val, changed_at
    FROM platform_circuit_breakers
    WHERE platform = p_platform;
    
    IF current_state = 'open' AND (NOW() - changed_at) > (timeout_val || ' seconds')::interval THEN
        UPDATE platform_circuit_breakers
        SET 
            state = 'half-open',
            success_count = 0,
            state_changed_at = NOW(),
            updated_at = NOW()
        WHERE platform = p_platform;
        
        RETURN 'half-open';
    END IF;
    
    RETURN current_state;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- COMMENTS FOR DOCUMENTATION
-- ============================================================================
COMMENT ON TABLE articles IS 'Stores bilingual news articles with translation metadata and SEO data';
COMMENT ON TABLE distribution_logs IS 'Tracks all social media distribution attempts with error handling';
COMMENT ON TABLE platform_circuit_breakers IS 'Circuit breaker state per platform for resilience';
COMMENT ON COLUMN articles.seo_metadata IS 'Flexible JSONB for SEO: keywords, meta_description, og_image, schema_markup';
COMMENT ON COLUMN articles.platform_post_ids IS 'Maps platform names to their post IDs for cross-referencing';
COMMENT ON COLUMN articles.mammaaksa_used IS 'Tracks Oromo proverbs used in translation for quality assurance';