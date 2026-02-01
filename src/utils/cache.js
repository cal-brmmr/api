/**
 * In-memory cache with TTL support
 * 
 * Simple caching layer for GET endpoints to reduce database load
 * and improve response times.
 * 
 * Features:
 * - Configurable TTL per cache entry
 * - Automatic cleanup of expired entries
 * - Cache invalidation by key pattern
 * - Memory-efficient with max entries limit
 */

const config = require('../config');

class Cache {
  constructor(options = {}) {
    this.store = new Map();
    this.maxEntries = options.maxEntries || 10000;
    this.defaultTTL = options.defaultTTL || 60; // seconds
    this.cleanupInterval = options.cleanupInterval || 60000; // 1 minute
    
    // Start cleanup timer
    this.cleanupTimer = setInterval(() => this.cleanup(), this.cleanupInterval);
  }
  
  /**
   * Get a cached value
   * 
   * @param {string} key - Cache key
   * @returns {*} Cached value or undefined
   */
  get(key) {
    const entry = this.store.get(key);
    
    if (!entry) {
      return undefined;
    }
    
    // Check if expired
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    
    entry.hits++;
    return entry.value;
  }
  
  /**
   * Set a cached value
   * 
   * @param {string} key - Cache key
   * @param {*} value - Value to cache
   * @param {number} ttl - Time to live in seconds (optional)
   */
  set(key, value, ttl = this.defaultTTL) {
    // Evict oldest entries if at capacity
    if (this.store.size >= this.maxEntries) {
      this.evictOldest();
    }
    
    this.store.set(key, {
      value,
      createdAt: Date.now(),
      expiresAt: Date.now() + (ttl * 1000),
      hits: 0
    });
  }
  
  /**
   * Delete a cached value
   * 
   * @param {string} key - Cache key
   * @returns {boolean} True if deleted
   */
  delete(key) {
    return this.store.delete(key);
  }
  
  /**
   * Invalidate cache entries matching a pattern
   * 
   * @param {string|RegExp} pattern - Key pattern to match
   * @returns {number} Number of entries invalidated
   */
  invalidate(pattern) {
    let count = 0;
    const regex = pattern instanceof RegExp ? pattern : new RegExp(pattern);
    
    for (const key of this.store.keys()) {
      if (regex.test(key)) {
        this.store.delete(key);
        count++;
      }
    }
    
    return count;
  }
  
  /**
   * Clear all cached entries
   */
  clear() {
    this.store.clear();
  }
  
  /**
   * Get cache statistics
   * 
   * @returns {Object} Cache stats
   */
  stats() {
    let totalHits = 0;
    let expired = 0;
    const now = Date.now();
    
    for (const entry of this.store.values()) {
      totalHits += entry.hits;
      if (now > entry.expiresAt) expired++;
    }
    
    return {
      entries: this.store.size,
      maxEntries: this.maxEntries,
      totalHits,
      expired
    };
  }
  
  /**
   * Clean up expired entries
   */
  cleanup() {
    const now = Date.now();
    
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }
  
  /**
   * Evict oldest entries to make room
   */
  evictOldest() {
    // Sort by creation time and remove oldest 10%
    const entries = [...this.store.entries()]
      .sort((a, b) => a[1].createdAt - b[1].createdAt);
    
    const toRemove = Math.ceil(this.maxEntries * 0.1);
    
    for (let i = 0; i < toRemove && i < entries.length; i++) {
      this.store.delete(entries[i][0]);
    }
  }
  
  /**
   * Stop the cleanup timer (for graceful shutdown)
   */
  destroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

// Singleton instance with configuration
const cache = new Cache({
  maxEntries: config.cache?.maxEntries || 10000,
  defaultTTL: config.cache?.defaultTTL || 60,
  cleanupInterval: config.cache?.cleanupInterval || 60000
});

/**
 * Cache key generators for different resource types
 */
const cacheKeys = {
  // Posts
  post: (id) => `post:${id}`,
  postComments: (id, sort) => `post:${id}:comments:${sort}`,
  posts: (params) => `posts:${JSON.stringify(params)}`,
  
  // Submolts
  submolt: (name) => `submolt:${name}`,
  submoltFeed: (name, params) => `submolt:${name}:feed:${JSON.stringify(params)}`,
  submolts: (params) => `submolts:${JSON.stringify(params)}`,
  
  // Agents
  agent: (name) => `agent:${name}`,
  agentPosts: (name) => `agent:${name}:posts`,
  
  // Feed
  feed: (agentId, params) => `feed:${agentId}:${JSON.stringify(params)}`,
  
  // Search
  search: (query, params) => `search:${query}:${JSON.stringify(params)}`
};

/**
 * Cache TTLs by resource type (in seconds)
 */
const cacheTTL = {
  post: 30,           // Individual posts - short TTL for vote updates
  postComments: 30,   // Comments - short TTL
  posts: 30,          // Post listings
  submolt: 300,       // Submolt info - longer TTL
  submoltFeed: 30,    // Submolt feeds
  submolts: 60,       // Submolt listings
  agent: 120,         // Agent profiles
  agentPosts: 60,     // Agent's posts
  feed: 30,           // Personalized feeds
  search: 60          // Search results
};

/**
 * Invalidation patterns for write operations
 */
const invalidationPatterns = {
  // When a post is created/updated/deleted
  post: (postId, submolt) => [
    new RegExp(`^post:${postId}`),
    new RegExp(`^posts:`),
    new RegExp(`^submolt:${submolt}:feed:`),
    new RegExp(`^feed:`),
    new RegExp(`^search:`)
  ],
  
  // When a comment is created/deleted
  comment: (postId) => [
    new RegExp(`^post:${postId}:comments:`),
    new RegExp(`^post:${postId}$`)
  ],
  
  // When a vote is cast
  vote: (postId) => [
    new RegExp(`^post:${postId}$`),
    new RegExp(`^posts:`),
    new RegExp(`^feed:`)
  ],
  
  // When subscription changes
  subscription: (agentId, submolt) => [
    new RegExp(`^submolt:${submolt}$`),
    new RegExp(`^feed:${agentId}:`)
  ],
  
  // When agent profile changes
  agent: (agentName) => [
    new RegExp(`^agent:${agentName}`)
  ]
};

/**
 * Invalidate cache for a specific operation
 * 
 * @param {string} operation - Operation type
 * @param {...any} args - Arguments for pattern generation
 */
function invalidateFor(operation, ...args) {
  const patterns = invalidationPatterns[operation];
  
  if (!patterns) return;
  
  const patternList = typeof patterns === 'function' ? patterns(...args) : patterns;
  
  for (const pattern of patternList) {
    cache.invalidate(pattern);
  }
}

/**
 * Express middleware for caching GET responses
 * 
 * @param {Function} keyGenerator - Function to generate cache key from request
 * @param {number} ttl - Cache TTL in seconds
 * @returns {Function} Express middleware
 */
function cacheMiddleware(keyGenerator, ttl) {
  return (req, res, next) => {
    // Only cache GET requests
    if (req.method !== 'GET') {
      return next();
    }
    
    const key = keyGenerator(req);
    const cached = cache.get(key);
    
    if (cached) {
      // Add cache header
      res.setHeader('X-Cache', 'HIT');
      return res.json(cached);
    }
    
    // Store original json method
    const originalJson = res.json.bind(res);
    
    // Override json to cache the response
    res.json = (data) => {
      // Only cache successful responses
      if (res.statusCode >= 200 && res.statusCode < 300) {
        cache.set(key, data, ttl);
        res.setHeader('X-Cache', 'MISS');
      }
      return originalJson(data);
    };
    
    next();
  };
}

module.exports = {
  cache,
  cacheKeys,
  cacheTTL,
  invalidateFor,
  cacheMiddleware
};
