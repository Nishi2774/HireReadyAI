const mongoose = require('mongoose');

// Bounded retry with backoff: a Mongo restart / brief network blip at
// boot should not crash-loop the API. After connect, the driver itself
// reconnects (retryWrites + server selection) for runtime restarts.
async function connectDB(uri = process.env.MONGO_URI, { retries = 5, baseDelayMs = 1000 } = {}) {
  if (!uri) throw new Error('MONGO_URI is not set (see server/.env.example)');
  mongoose.set('strictQuery', true);
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, retryWrites: true });
      console.log(`MongoDB connected: ${mongoose.connection.host}/${mongoose.connection.name}`);
      return mongoose.connection;
    } catch (err) {
      lastErr = err;
      if (attempt === retries) break;
      const delay = baseDelayMs * 2 ** (attempt - 1);
      console.warn(`[db] connect attempt ${attempt}/${retries} failed (${err.message}); retrying in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

module.exports = { connectDB };
