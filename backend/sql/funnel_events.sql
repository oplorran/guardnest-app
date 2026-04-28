-- Funnel Events Table
-- Tracks user journey through funnel steps
-- Run this on your PostgreSQL database

CREATE TABLE IF NOT EXISTS funnel_events (
    id SERIAL PRIMARY KEY,
    event_type VARCHAR(50) NOT NULL,           -- page_view, lead_capture, quiz_start, etc.
    funnel VARCHAR(50) NOT NULL,               -- whatsapp-en, whatsapp-es, insta-es, etc.
    step VARCHAR(100),                         -- Optional step identifier
    visitor_id VARCHAR(100) NOT NULL,          -- Unique visitor identifier
    session_id VARCHAR(100),                   -- Session identifier
    page_url TEXT,                             -- Current page URL
    referrer TEXT,                             -- Referrer URL
    ip_address VARCHAR(45),                    -- IPv4 or IPv6
    user_agent TEXT,                           -- Browser user agent
    utm_source VARCHAR(100),
    utm_medium VARCHAR(100),
    utm_campaign VARCHAR(255),
    utm_content VARCHAR(255),
    utm_term VARCHAR(255),
    metadata JSONB,                            -- Additional event data
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_funnel_events_created_at ON funnel_events(created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_events_funnel ON funnel_events(funnel);
CREATE INDEX IF NOT EXISTS idx_funnel_events_event_type ON funnel_events(event_type);
CREATE INDEX IF NOT EXISTS idx_funnel_events_visitor_id ON funnel_events(visitor_id);
CREATE INDEX IF NOT EXISTS idx_funnel_events_funnel_created ON funnel_events(funnel, created_at);

-- Composite index for analytics queries
CREATE INDEX IF NOT EXISTS idx_funnel_events_analytics 
ON funnel_events(funnel, event_type, created_at);

-- Index for visitor journey queries
CREATE INDEX IF NOT EXISTS idx_funnel_events_visitor_journey 
ON funnel_events(visitor_id, created_at);

-- Comment on table
COMMENT ON TABLE funnel_events IS 'Tracks user journey through funnel steps for conversion analytics';
