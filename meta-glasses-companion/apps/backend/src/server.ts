import 'dotenv/config';
import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { WebSocketServer } from './websocket/WebSocketServer.js';
import { RoomService } from './rooms/RoomService.js';

const PORT = parseInt(process.env.PORT || '8000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173';

// Initialize services
const roomService = new RoomService();

// Express app
const app: Express = express();
app.use(cors({ origin: CORS_ORIGIN, credentials: true }));
app.use(express.json());

// Health check
app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: Date.now() });
});

// Room REST endpoints (for initial room creation before WebSocket)
app.post('/api/rooms', (req: Request, res: Response) => {
  try {
    const { name, settings } = req.body;
    const room = roomService.createRoom(name, 'anonymous', settings);
    const shareableLink = `${req.protocol}://${req.get('host')}/join/${room.id}?code=${room.accessCode}`;

    res.json({
      room,
      shareableLink,
      accessCode: room.accessCode,
    });
  } catch (error) {
    console.error('Failed to create room:', error);
    res.status(500).json({ error: 'Failed to create room' });
  }
});

app.get('/api/rooms/:roomId', (req: Request, res: Response) => {
  const room = roomService.getRoom(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  // Return limited info for unauthenticated requests
  res.json({
    id: room.id,
    name: room.name,
    participantCount: room.participants.length,
    settings: {
      allowVoice: room.settings.allowVoice,
      allowAnnotations: room.settings.allowAnnotations,
    },
  });
});

// Create HTTP server
const server = createServer(app);

// Initialize WebSocket server
const wsServer = new WebSocketServer(server, roomService);

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down...');
  wsServer.close();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down...');
  wsServer.close();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

// Start server
server.listen(PORT, HOST, () => {
  console.log(`
╔═══════════════════════════════════════════════════╗
║   Meta Glasses Companion - Backend Server         ║
╠═══════════════════════════════════════════════════╣
║   HTTP:  http://${HOST}:${PORT}                       ║
║   WS:    ws://${HOST}:${PORT}                         ║
║   CORS:  ${CORS_ORIGIN.padEnd(35)}║
╚═══════════════════════════════════════════════════╝
  `);
});

export { app, server, wsServer };
