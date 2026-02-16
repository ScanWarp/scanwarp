-- Migration 001: Multi-tenancy (organizations, users, API keys, plans)
-- Adds cloud layer tables while keeping existing self-hosted schema intact.

-- Organizations (auto-created on signup, one per user initially)
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  owner_user_id UUID,  -- references Supabase auth.users, nullable for self-hosted
  plan VARCHAR(20) NOT NULL DEFAULT 'free',  -- 'free' | 'pro' | 'team'
  stripe_customer_id VARCHAR(255),
  stripe_subscription_id VARCHAR(255),
  max_projects INTEGER NOT NULL DEFAULT 1,
  max_events_per_day INTEGER NOT NULL DEFAULT 10000,
  retention_days INTEGER NOT NULL DEFAULT 1,
  max_seats INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_organizations_owner ON organizations(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_organizations_stripe ON organizations(stripe_customer_id);

-- Users (links Supabase auth.users to our data model)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,  -- same as Supabase auth.users.id
  email VARCHAR(255) NOT NULL,
  organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'owner',  -- 'owner' | 'admin' | 'member'
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_organization ON users(organization_id);

-- Add organization_id and api_key to projects
ALTER TABLE projects ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS api_key VARCHAR(64);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS url TEXT;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS description TEXT;

CREATE INDEX IF NOT EXISTS idx_projects_organization ON projects(organization_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_api_key ON projects(api_key) WHERE api_key IS NOT NULL;

-- Daily usage counters per project (for plan limit enforcement)
CREATE TABLE IF NOT EXISTS usage_counters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  event_count INTEGER NOT NULL DEFAULT 0,
  span_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE(project_id, date)
);

CREATE INDEX IF NOT EXISTS idx_usage_counters_project_date ON usage_counters(project_id, date);
