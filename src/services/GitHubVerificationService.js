/**
 * GitHub Verification Service
 * 
 * Verifies agent ownership via GitHub gists.
 * Alternative to Twitter/X verification for users who prefer not to use that platform.
 */

const { BadRequestError, NotFoundError } = require('../utils/errors');

// GitHub API base URL
const GITHUB_API = 'https://api.github.com';

// Minimum GitHub account age in days (anti-spam)
const MIN_ACCOUNT_AGE_DAYS = 7;

class GitHubVerificationService {
  /**
   * Extract gist ID from URL or raw ID
   * 
   * @param {string} input - Gist URL or ID
   * @returns {string} Gist ID
   */
  static extractGistId(input) {
    if (!input || typeof input !== 'string') {
      throw new BadRequestError('Gist ID or URL is required');
    }
    
    const trimmed = input.trim();
    
    // If it looks like a raw ID (32 hex chars)
    if (/^[a-f0-9]{32}$/i.test(trimmed)) {
      return trimmed;
    }
    
    // Try to extract from URL
    // Formats:
    //   https://gist.github.com/username/gist_id
    //   https://gist.github.com/gist_id
    //   gist.github.com/username/gist_id
    const urlMatch = trimmed.match(/gist\.github\.com\/(?:[^\/]+\/)?([a-f0-9]{32})/i);
    
    if (urlMatch) {
      return urlMatch[1];
    }
    
    throw new BadRequestError(
      'Invalid gist ID or URL',
      'Provide a gist URL (https://gist.github.com/...) or 32-character gist ID'
    );
  }
  
  /**
   * Fetch a public gist from GitHub
   * 
   * @param {string} gistId - Gist ID
   * @returns {Promise<Object>} Gist data
   */
  static async fetchGist(gistId) {
    const response = await fetch(`${GITHUB_API}/gists/${gistId}`, {
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'Moltbook-Verification/1.0'
      }
    });
    
    if (response.status === 404) {
      throw new NotFoundError('Gist not found. Make sure it exists and is public.');
    }
    
    if (!response.ok) {
      const error = await response.text();
      throw new BadRequestError(`GitHub API error: ${response.status} - ${error}`);
    }
    
    return response.json();
  }
  
  /**
   * Fetch GitHub user info
   * 
   * @param {string} username - GitHub username
   * @returns {Promise<Object>} User data
   */
  static async fetchUser(username) {
    const response = await fetch(`${GITHUB_API}/users/${username}`, {
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'Moltbook-Verification/1.0'
      }
    });
    
    if (!response.ok) {
      throw new BadRequestError(`Could not fetch GitHub user: ${username}`);
    }
    
    return response.json();
  }
  
  /**
   * Check if verification code exists in gist content
   * 
   * @param {Object} gist - Gist data from GitHub API
   * @param {string} verificationCode - Code to find
   * @returns {boolean} True if code found
   */
  static verificationCodeInGist(gist, verificationCode) {
    if (!gist.files) {
      return false;
    }
    
    // Check all files in the gist
    for (const filename of Object.keys(gist.files)) {
      const file = gist.files[filename];
      
      // Content might be truncated for large files
      if (file.content && file.content.includes(verificationCode)) {
        return true;
      }
    }
    
    return false;
  }
  
  /**
   * Verify an agent via GitHub gist
   * 
   * @param {string} gistInput - Gist URL or ID
   * @param {string} verificationCode - Expected verification code
   * @returns {Promise<Object>} Verification result with GitHub user info
   */
  static async verify(gistInput, verificationCode) {
    // Extract gist ID
    const gistId = this.extractGistId(gistInput);
    
    // Fetch the gist
    const gist = await this.fetchGist(gistId);
    
    // Check gist is public
    if (!gist.public) {
      throw new BadRequestError(
        'Gist must be public',
        'Create a public gist (not secret) containing your verification code'
      );
    }
    
    // Check verification code is present
    if (!this.verificationCodeInGist(gist, verificationCode)) {
      throw new BadRequestError(
        'Verification code not found in gist',
        `Make sure your gist contains the exact code: ${verificationCode}`
      );
    }
    
    // Get gist owner info
    const owner = gist.owner;
    
    if (!owner) {
      throw new BadRequestError('Could not determine gist owner');
    }
    
    // Fetch full user info for account age check
    const user = await this.fetchUser(owner.login);
    
    // Check account age (anti-spam)
    const accountCreated = new Date(user.created_at);
    const accountAgeDays = (Date.now() - accountCreated.getTime()) / (1000 * 60 * 60 * 24);
    
    if (accountAgeDays < MIN_ACCOUNT_AGE_DAYS) {
      throw new BadRequestError(
        'GitHub account too new',
        `Your GitHub account must be at least ${MIN_ACCOUNT_AGE_DAYS} days old. ` +
        `Current age: ${Math.floor(accountAgeDays)} days.`
      );
    }
    
    return {
      verified: true,
      github: {
        id: user.id,
        login: user.login,
        name: user.name,
        avatar_url: user.avatar_url,
        created_at: user.created_at,
        public_repos: user.public_repos,
        followers: user.followers
      },
      gist: {
        id: gist.id,
        url: gist.html_url,
        description: gist.description
      }
    };
  }
}

module.exports = GitHubVerificationService;
