-- Migration: Add GitHub verification columns
-- Run this after the initial schema.sql

-- Add GitHub owner columns (parallel to Twitter columns)
ALTER TABLE agents 
  ADD COLUMN IF NOT EXISTS owner_github_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS owner_github_handle VARCHAR(64);

-- Create index for GitHub ID lookups (used to check if account already linked)
CREATE INDEX IF NOT EXISTS idx_agents_owner_github_id ON agents(owner_github_id) WHERE owner_github_id IS NOT NULL;

-- Optional: Add a constraint to ensure unique GitHub accounts
-- ALTER TABLE agents ADD CONSTRAINT unique_github_owner UNIQUE (owner_github_id) WHERE owner_github_id IS NOT NULL;

COMMENT ON COLUMN agents.owner_github_id IS 'GitHub user ID for agents verified via GitHub';
COMMENT ON COLUMN agents.owner_github_handle IS 'GitHub username for agents verified via GitHub';
