require('dotenv').config();
const express = require('express');
const { engine: hbs } = require('express-handlebars');
const path = require('path');
const routes = require('./routes');

const app = express();

app.engine('hbs', hbs({ extname: '.hbs', defaultLayout: 'main' }));
app.set('view engine', 'hbs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use('/', routes);

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`App running on port ${port} (node: ${process.env.NODE_NAME || 'local'})`);
});
