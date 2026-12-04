/**
 * Bounded in-process concurrency queue (e.g., for CPU-heavy ffmpeg transcoding).
 * Guarantees at most `maxConcurrent` jobs execute simultaneously and rejects
 * excess bursts with HTTP 503 instead of exhausting RAM or starving the event loop.
 */
function createConcurrencyQueue(maxConcurrent = 2, maxQueueSize = 20) {
  let active = 0;
  const waiting = [];

  const next = () => {
    while (active < maxConcurrent && waiting.length > 0) {
      const item = waiting.shift();
      active += 1;
      Promise.resolve()
        .then(() => item.task())
        .then(item.resolve, item.reject)
        .finally(() => {
          active -= 1;
          next();
        });
    }
  };

  return {
    run(task) {
      return new Promise((resolve, reject) => {
        if (active >= maxConcurrent && waiting.length >= maxQueueSize) {
          const err = new Error('Media processing queue is temporarily busy. Please retry shortly.');
          err.statusCode = 503;
          return reject(err);
        }
        waiting.push({ task, resolve, reject });
        next();
      });
    },
    stats() {
      return { active, queued: waiting.length, maxConcurrent, maxQueueSize };
    }
  };
}

module.exports = { createConcurrencyQueue };
