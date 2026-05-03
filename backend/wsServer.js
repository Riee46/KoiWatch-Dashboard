// wsServer.js
const { Server } = require('socket.io');

let io = null;

function initWsServer(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: '*', // untuk development, bisa ganti dengan URL React nanti
      methods: ['GET', 'POST']
    }
  });

  io.on('connection', (socket) => {
    console.log('Frontend connected, id:', socket.id);
    
    socket.on('disconnect', () => {
      console.log('Frontend disconnected:', socket.id);
    });
  });

  return io;
}

function broadcastSensorData(topic, value) {
  if (io) {
    io.emit('sensor_update', { topic, value, timestamp: Date.now() });
  }
}

module.exports = { initWsServer, broadcastSensorData };