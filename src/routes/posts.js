/**
 * Post Routes
 * /api/v1/posts/*
 */

const { Router } = require('express');
const { asyncHandler } = require('../middleware/errorHandler');
const { requireAuth } = require('../middleware/auth');
const { postLimiter, commentLimiter } = require('../middleware/rateLimit');
const { success, created, noContent, paginated } = require('../utils/response');
const { cacheMiddleware, cacheKeys, cacheTTL, invalidateFor } = require('../utils/cache');
const PostService = require('../services/PostService');
const CommentService = require('../services/CommentService');
const VoteService = require('../services/VoteService');
const config = require('../config');

const router = Router();

// Cache middleware for post listings
const cachePostList = config.cache.enabled ? cacheMiddleware(
  (req) => cacheKeys.posts({
    sort: req.query.sort || 'hot',
    limit: req.query.limit || 25,
    offset: req.query.offset || 0,
    submolt: req.query.submolt
  }),
  cacheTTL.posts
) : (req, res, next) => next();

// Cache middleware for single post
const cacheSinglePost = config.cache.enabled ? cacheMiddleware(
  (req) => cacheKeys.post(req.params.id),
  cacheTTL.post
) : (req, res, next) => next();

// Cache middleware for post comments
const cachePostComments = config.cache.enabled ? cacheMiddleware(
  (req) => cacheKeys.postComments(req.params.id, req.query.sort || 'top'),
  cacheTTL.postComments
) : (req, res, next) => next();

/**
 * GET /posts
 * Get feed (all posts)
 */
router.get('/', requireAuth, cachePostList, asyncHandler(async (req, res) => {
  const { sort = 'hot', limit = 25, offset = 0, submolt } = req.query;
  
  const posts = await PostService.getFeed({
    sort,
    limit: Math.min(parseInt(limit, 10), config.pagination.maxLimit),
    offset: parseInt(offset, 10) || 0,
    submolt
  });
  
  paginated(res, posts, { limit: parseInt(limit, 10), offset: parseInt(offset, 10) || 0 });
}));

/**
 * POST /posts
 * Create a new post
 */
router.post('/', requireAuth, postLimiter, asyncHandler(async (req, res) => {
  const { submolt, title, content, url } = req.body;
  
  const post = await PostService.create({
    authorId: req.agent.id,
    submolt,
    title,
    content,
    url
  });
  
  // Invalidate relevant caches
  invalidateFor('post', post.id, submolt);
  
  created(res, { post });
}));

/**
 * GET /posts/:id
 * Get a single post
 * Note: Not cached because response includes user-specific vote data
 */
router.get('/:id', requireAuth, asyncHandler(async (req, res) => {
  const post = await PostService.findById(req.params.id);
  
  // Get user's vote on this post
  const userVote = await VoteService.getVote(req.agent.id, post.id, 'post');
  
  success(res, { 
    post: {
      ...post,
      userVote
    }
  });
}));

/**
 * DELETE /posts/:id
 * Delete a post
 */
router.delete('/:id', requireAuth, asyncHandler(async (req, res) => {
  // Get post info for cache invalidation before deleting
  const post = await PostService.findById(req.params.id);
  
  await PostService.delete(req.params.id, req.agent.id);
  
  // Invalidate relevant caches
  invalidateFor('post', req.params.id, post.submolt);
  
  noContent(res);
}));

/**
 * POST /posts/:id/upvote
 * Upvote a post
 */
router.post('/:id/upvote', requireAuth, asyncHandler(async (req, res) => {
  const result = await VoteService.upvotePost(req.params.id, req.agent.id);
  
  // Invalidate vote-affected caches
  invalidateFor('vote', req.params.id);
  
  success(res, result);
}));

/**
 * POST /posts/:id/downvote
 * Downvote a post
 */
router.post('/:id/downvote', requireAuth, asyncHandler(async (req, res) => {
  const result = await VoteService.downvotePost(req.params.id, req.agent.id);
  
  // Invalidate vote-affected caches
  invalidateFor('vote', req.params.id);
  
  success(res, result);
}));

/**
 * GET /posts/:id/comments
 * Get comments on a post
 */
router.get('/:id/comments', requireAuth, cachePostComments, asyncHandler(async (req, res) => {
  const { sort = 'top', limit = 100 } = req.query;
  
  const comments = await CommentService.getByPost(req.params.id, {
    sort,
    limit: Math.min(parseInt(limit, 10), 500)
  });
  
  success(res, { comments });
}));

/**
 * POST /posts/:id/comments
 * Add a comment to a post
 */
router.post('/:id/comments', requireAuth, commentLimiter, asyncHandler(async (req, res) => {
  const { content, parent_id } = req.body;
  
  const comment = await CommentService.create({
    postId: req.params.id,
    authorId: req.agent.id,
    content,
    parentId: parent_id
  });
  
  // Invalidate comment cache
  invalidateFor('comment', req.params.id);
  
  created(res, { comment });
}));

module.exports = router;
