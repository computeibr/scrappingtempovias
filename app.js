const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const rotasvia = require('./controller/rotasvia');
const auth = require('./controller/auth');
const dashboard = require('./controller/dashboard');
const monitor = require('./controller/monitor');
const feriados = require('./controller/feriados');
const health = require('./controller/health');
const waze = require('./controller/waze');
const compararRota = require('./controller/compararRota');

const app = express();

app.use(express.json());
app.use('/files', express.static(path.resolve(__dirname, 'public', 'upload')));

app.use(
  cors({
    origin: '*',
    exposedHeaders: ['Content-Disposition'],
    methods: '*',
  }),
);

// Rotas legadas — mantidas para compatibilidade com o scraper interno
app.use('/rota', rotasvia);

// API
app.use('/api/auth', auth);
app.use('/api/dashboard', dashboard);
app.use('/api/monitor', monitor);
app.use('/api/feriados', feriados);
app.use('/api/health', health);
app.use('/api/rotas', rotasvia);
app.use('/api/comparar-rota', compararRota); // só SELECT
app.use('/api/waze', waze); // lê arquivos de waze/trafficview (sem banco)

// Serve o frontend (build do Vite) em produção
const frontendBuild = path.resolve(__dirname, 'frontend', 'dist');
app.use(express.static(frontendBuild));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/rota/')) {
    return res.status(404).json({ erro: true, mensagem: 'Rota não encontrada.' });
  }
  res.sendFile(path.join(frontendBuild, 'index.html'));
});

const port = process.env.PORT || 3001;
app.listen(port, () => {
  console.log('Tempovias API rodando na porta %s', port);
  if (process.env.ETL_ENABLED === 'true') {
    require('./controller/etl');
    console.log('ETL ativo — scraping a cada 5 minutos.');
  } else {
    console.log('ETL desativado (ETL_ENABLED != true).');
  }
  // Coletor do Waze Traffic View → banco (independe do ETL do Google)
  if (process.env.WAZE_ENABLED === 'true') require('./controller/wazeColetor');
  require('./utils/monitorSistema').iniciar();
});
