// server.js
require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const { Pool } = require('pg');

const { initWsServer, broadcastSensorData } = require('./wsServer');
const { connectMqtt } = require('./mqttClient');

const app = express();
app.use(cors());
app.use(express.json());

// PostgreSQL connection pool
const pgPool = new Pool({
  host: process.env.PG_HOST || 'localhost',
  port: process.env.PG_PORT || 5432,
  user: process.env.PG_USER || 'postgres',
  password: process.env.PG_PASSWORD || 'postgres',
  database: process.env.PG_DATABASE || 'koiwatch',
});

// Test PostgreSQL connection
pgPool.connect((err, client, release) => {
  if (err) {
    console.error('PostgreSQL connection error:', err.stack);
  } else {
    console.log('PostgreSQL connected');
    release();
  }
});

// Import tambahan
const bcrypt = require('bcrypt');
const { body, validationResult } = require('express-validator');
const { generateToken } = require('./auth');

// Endpoint REGISTER
app.post('/api/register', [
  body('username').isAlphanumeric().withMessage('Username must be alphanumeric').isLength({ min: 3 }),
  body('email').isEmail().withMessage('Invalid email'),
  body('password').isLength({ min: 6 }).withMessage('Password minimal 6 karakter')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { username, email, password } = req.body;
  try {
    // Cek apakah username atau email sudah ada
    const check = await pgPool.query('SELECT id FROM users WHERE username = $1 OR email = $2', [username, email]);
    if (check.rows.length > 0) {
      return res.status(409).json({ error: 'Username or email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await pgPool.query(
      'INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id, username, role',
      [username, email, hashedPassword]
    );
    const user = result.rows[0];
    const token = generateToken(user.id, user.username, user.role);
    res.status(201).json({ token, user: { id: user.id, username: user.username, role: user.role } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Endpoint LOGIN
app.post('/api/login', [
  body('usernameOrEmail').notEmpty().withMessage('Username or email required'),
  body('password').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const { usernameOrEmail, password } = req.body;
  try {
    const result = await pgPool.query(
      'SELECT id, username, email, password_hash, role FROM users WHERE username = $1 OR email = $1',
      [usernameOrEmail]
    );
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

    const user = result.rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    const token = generateToken(user.id, user.username, user.role);
    res.json({ token, user: { id: user.id, username: user.username, role: user.role } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// API: kontrol relay manual
app.post('/api/relay/:id/:action', async (req, res) => {
  const relayId = parseInt(req.params.id);
  const action = req.params.action; // 'on' atau 'off'
  const boolAction = action === 'on';

  if (global.mqttClient) {
    const command = `${relayId},${boolAction ? '1' : '0'}`;
    global.mqttClient.publish('relay/control', command);
    console.log(`MQTT publish: relay/control -> ${command}`);
  } else {
    console.warn('MQTT client not ready');
  }

  try {
    await pgPool.query(
      'INSERT INTO relay_log(relay_id, action, triggered_by) VALUES($1, $2, $3)',
      [relayId, boolAction, 'manual']
    );
    res.json({ status: 'ok', message: `Relay ${relayId} turned ${action}` });
  } catch (err) {
    console.error('DB insert error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// Optional: endpoint untuk cek status server
app.get('/api/status', (req, res) => {
  res.json({ status: 'running', mqtt: global.mqttClient ? 'connected' : 'disconnected' });
});

// Buat HTTP server
const server = http.createServer(app);
const port = process.env.WS_PORT || 4000;

// Inisialisasi WebSocket server
const io = initWsServer(server);

// Hubungkan MQTT, broadcast ke WebSocket
const mqttClient = connectMqtt((topic, value) => {
  broadcastSensorData(topic, value);
});
global.mqttClient = mqttClient;

// Jalankan server
server.listen(port, () => {
  console.log(`Backend running on http://localhost:${port}`);
  console.log(`WebSocket server ready`);
});