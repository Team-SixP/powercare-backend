// Loads .env.test before any test module. Jest evaluates CommonJS packages such as
// @prisma/client before our ES modules run, and Prisma would otherwise read .env (the
// development database). Variables already set (CI, or a DATABASE_URL on the command line) win.
/* global __dirname */
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.test'), quiet: true });
