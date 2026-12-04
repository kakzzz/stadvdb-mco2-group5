require('dotenv').config(); // load .env first (USE_MOCK, NODE_ID, PORT, DB password)
const path = require('path');
const express = require('express');
const { engine } = require('express-handlebars');

const app = express();
const PORT = Number(process.env.PORT || 10028);
const NODE_ID = Number(process.env.NODE_ID || 1);

app.engine('hbs', engine({
  extname: '.hbs',
  defaultLayout: 'main',
  helpers: { eq: (a, b) => a === b, concat: (...a) => a.slice(0, -1).join(''), json: (o) => JSON.stringify(o, null, 2) }
}));
app.set('view engine', 'hbs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// every page can show which node it is served from
app.use((req, res, next) => {
  res.locals.nodeId = NODE_ID;
  res.locals.port = PORT;
  next();
});

app.use('/', require('./routes/pages'));
app.use('/api', require('./routes/api'));

app.listen(PORT, () => console.log(`Node ${NODE_ID} listening on ${PORT}`));
