// src/app.js already parses forms/JSON and mounts this router at '/'. Body parsers here are harmless repeats.
const path = require('path');
const express = require('express');
const engine = require('../engineSelect');
const router = express.Router();

router.use(express.urlencoded({ extended: true }));
router.use(express.json());
router.use(express.static(path.join(__dirname, '..', 'public')));
router.use((req, res, next) => {
  const id = engine.getCurrentNode();
  res.locals.nodeLabel = id ? `Node ${id}` : 'Laptop (local)';
  res.locals.port = process.env.PORT || 3000;
  res.locals.reports = engine.listReports();
  next();
});
router.use('/api', require('./api'));
router.use('/', require('./pages'));

module.exports = router;
