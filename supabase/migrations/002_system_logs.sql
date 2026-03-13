-- ============================================================================
-- OROMO TIMES AI Pipeline - System Logs Table
-- ============================================================================
-- 
-- Stores structured logs for debugging and auditing.
-- Uses JSONB for flexible context storage.
-- 
-- Note: This table should use the service_role for writes to bypass RLS
-- while allowing authenticated users to read their own logs.

-- Create system_logs table
CREATE TABLE system_logs (
    id VARCHAR(50) PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    level VARCHAR(20) NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error', 'critical')),
    message TEXT NOT NULL,
    context JSONB DEFAULT '{}'::jsonb,
    error JSONB,
    duration_ms INTEGER,
    
    -- Index-friendly extracted fields
    component VARCHAR(100) GENERATED ALWAYS AS (context->>'component') STORED,
    operation VARCHAR(100) GENERATED ALWAYS AS (context->>'operation') STORED,
    article_id UUID GENERATED ALWAYS AS ((context->>'articleId')::uuid) STORED,
    platform VARCHAR(20) GENERATED ALWAYS AS (context->>'platform') STORED
);

-- Indexes for common query patterns
CREATE INDEX idx_system_logs_timestamp ON system_logs(timestamp DESC);
CREATE INDEX idx_system_logs_level ON system_logs(level);
CREATE INDEX idx_system_logs_component ON system_logs(component);
CREATE INDEX idx_system_logs_article_id ON system_logs(article_id) WHERE article_id IS NOT NULL;
CREATE INDEX idx_system_logs_platform ON system_logs(platform) WHERE platform IS NOT NULL;

-- Enable Row Level Security
ALTER TABLE system_logs ENABLE ROW LEVEL SECURITY;

-- Service role can insert logs
CREATE POLICY "Service role can insert logs"
    ON system_logs FOR INSERT
    TO service_role
    WITH CHECK (true);

-- Service role can read all logs
CREATE POLICY "Service role can read logs"
    ON system_logs FOR SELECT
    TO service_role
    USING (true);

-- Authenticated users can read recent logs
CREATE POLICY "Authenticated users can read recent logs"
    ON system_logs FOR SELECT
    TO authenticated
    USING (timestamp > NOW() - INTERVAL '7 days');

-- Admins can read all logs
CREATE POLICY "Admins can read all logs"
    ON system_logs FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM user_roles
            WHERE user_id = auth.uid()
            AND role = 'admin'
        )
    );

-- Function to clean old logs (run periodically)
CREATE OR REPLACE FUNCTION clean_old_logs(retention_days INTEGER DEFAULT 30)
RETURNS INTEGER AS $$
DECLARE
    deleted_count INTEGER;
BEGIN
    DELETE FROM system_logs
    WHERE timestamp < NOW() - (retention_days || ' days')::interval;
    
    GET DIAGNOSTICS deleted_count = ROW_COUNT;
    RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Comment for documentation
COMMENT ON TABLE system_logs IS 'Structured logs for the OROMO TIMES publishing pipeline';
COMMENT ON COLUMN system_logs.context IS 'JSONB context including component, operation, articleId, platform, and metadata';
COMMENT ON COLUMN system_logs.error IS 'Error details including name, message, stack trace, and code';