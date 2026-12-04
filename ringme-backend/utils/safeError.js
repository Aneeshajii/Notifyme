/**
 * Returns a sanitized error message safe for client responses.
 * In production, hides raw Prisma / database / internal stack errors.
 */
function safeErrorMessage(error, fallback = 'An unexpected server error occurred. Please try again.') {
  if (process.env.NODE_ENV === 'production') {
    return fallback;
  }
  return (error && error.message) ? error.message : fallback;
}

module.exports = { safeErrorMessage };
