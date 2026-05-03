const mqtt = require('mqtt');
const { InfluxDB, Point } = require('@influxdata/influxdb-client');

const mqttUrl = process.env.MQTT_BROKER || 'mqtt://broker.emqx.io:1883';
const influxUrl = process.env.INFLUX_URL || 'http://localhost:8086';
const influxToken = process.env.INFLUX_TOKEN;
const influxOrg = process.env.INFLUX_ORG || 'my-org';
const influxBucket = process.env.INFLUX_BUCKET || 'iot_data';

let influxWriteApi = null;
if (influxToken) {
  const influxDB = new InfluxDB({ url: influxUrl, token: influxToken });
  influxWriteApi = influxDB.getWriteApi(influxOrg, influxBucket, 'ns');
  console.log('InfluxDB writer initialized');
} else {
  console.warn('InfluxDB token missing, skipping InfluxDB writes');
}

let broadcastCallback = null;

function connectMqtt(callback) {
  broadcastCallback = callback;
  const client = mqtt.connect(mqttUrl, {
    clientId: 'backend_' + Math.random().toString(16).substr(2, 8),
    clean: true
  });

  client.on('connect', () => {
    console.log('MQTT connected to', mqttUrl);
    client.subscribe(['sensor/ph', 'sensor/tds', 'sensor/suhu'], (err, granted) => {
      if (err) {
        console.error('Subscribe error:', err);
      } else {
        console.log('Subscribed to topics:', granted);
      }
    });
  });

  client.on('message', (topic, message) => {
    // Tambahan RAW logging untuk debugging
    console.log('RAW MESSAGE RECEIVED:', topic, message.toString());
    
let raw = message.toString().trim();
let value = parseFloat(raw);

// Jika gagal, coba ekstrak dari JSON (misal: {"msg": "7.2"})
if (isNaN(value)) {
  try {
    const json = JSON.parse(raw);
    if (json.msg !== undefined) value = parseFloat(json.msg);
    else if (json.value !== undefined) value = parseFloat(json.value);
    // tambahkan field lain jika perlu
  } catch(e) { /* bukan JSON */ }
}

if (isNaN(value)) {
  console.warn(`Invalid payload on ${topic}: ${raw}`);
  return;
}
    console.log(`MQTT: ${topic} = ${value}`);

    // Simpan ke InfluxDB jika tersedia
    if (influxWriteApi) {
      const point = new Point('sensor_reading')
        .tag('sensor_type', topic.split('/')[1])
        .floatField('value', value)
        .timestamp(new Date());
      influxWriteApi.writePoint(point);
      influxWriteApi.flush().catch(err => console.error('InfluxDB flush error:', err));
    }

    // Broadcast ke WebSocket
    if (broadcastCallback) {
      broadcastCallback(topic, value);
    }
  });

  client.on('error', (err) => {
    console.error('MQTT error:', err);
  });

  client.on('close', () => {
    console.log('MQTT connection closed');
  });

  return client;
}

module.exports = { connectMqtt };