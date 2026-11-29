const express = require('express');
const engine = require('../engine');

const router = express.Router();

// Home: shows which node this copy of the app is running on.
router.get('/', async (req, res) => {
  const status = await engine.getNodeStatus();
  res.render('home', {
    nodeName: process.env.NODE_NAME || 'local',
    status: Object.entries(status).map(([node, state]) => ({ node, state })),
  });
});

// Example JSON route so Pair B can see the engine working.
router.get('/api/transactions', async (req, res) => {
  res.json(await engine.search(req.query));
});

module.exports = router;
