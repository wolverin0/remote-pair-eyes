import { WebSocketServer as WSServer, WebSocket } from 'ws';
import { Server } from 'http';
import { v4 as uuidv4 } from 'uuid';
import type {
  ClientMessage,
  ServerMessage,
  VideoFrameMessage,
  AnnotationMessage,
  WebRTCSignalMessage,
  ParticipantRole,
} from '@meta-glasses/shared';
import { RoomService } from '../rooms/RoomService.js';

interface ConnectedClient {
  ws: WebSocket;
  id: string;
  userId?: string;
  displayName?: string;
  roomId?: string;
  participantId?: string;
  role?: ParticipantRole;
  publicKey?: string;
  lastPing: number;
}

export class WebSocketServer {
  private wss: WSServer;
  private clients: Map<string, ConnectedClient> = new Map();
  private pingInterval: ReturnType<typeof setInterval>;

  constructor(
    server: Server,
    private roomService: RoomService
  ) {
    this.wss = new WSServer({ server, path: '/ws' });
    this.setupHandlers();

    // Ping clients every 30 seconds
    this.pingInterval = setInterval(() => this.pingClients(), 30000);
  }

  private setupHandlers(): void {
    this.wss.on('connection', (ws: WebSocket) => {
      const clientId = uuidv4();
      const client: ConnectedClient = {
        ws,
        id: clientId,
        lastPing: Date.now(),
      };
      this.clients.set(clientId, client);

      console.log(`Client connected: ${clientId}`);

      ws.on('message', (data: Buffer) => {
        try {
          const message = JSON.parse(data.toString()) as ClientMessage;
          this.handleMessage(client, message);
        } catch (error) {
          console.error('Failed to parse message:', error);
          this.sendError(client, 'internal_error', 'Invalid message format');
        }
      });

      ws.on('close', () => {
        this.handleDisconnect(client);
      });

      ws.on('error', (error) => {
        console.error(`WebSocket error for client ${clientId}:`, error);
      });

      ws.on('pong', () => {
        client.lastPing = Date.now();
      });
    });
  }

  private handleMessage(client: ConnectedClient, message: ClientMessage): void {
    switch (message.type) {
      case 'ping':
        this.send(client, {
          type: 'pong',
          timestamp: Date.now(),
          messageId: uuidv4(),
        });
        break;

      case 'authenticate':
        this.handleAuthenticate(client, message.token);
        break;

      case 'create_room':
        this.handleCreateRoom(client, message.name, message.settings);
        break;

      case 'join_room':
        this.handleJoinRoom(
          client,
          message.roomId,
          message.accessCode,
          message.displayName,
          message.role,
          message.publicKey
        );
        break;

      case 'leave_room':
        this.handleLeaveRoom(client);
        break;

      case 'video_frame':
        this.handleVideoFrame(client, message);
        break;

      case 'annotation':
        this.handleAnnotation(client, message);
        break;

      case 'clear_annotations':
        this.handleClearAnnotations(client);
        break;

      case 'webrtc_signal':
        this.handleWebRTCSignal(client, message);
        break;

      default:
        console.warn('Unknown message type:', (message as ClientMessage).type);
    }
  }

  private handleAuthenticate(client: ConnectedClient, token: string): void {
    // TODO: Validate token with Supabase
    // For now, accept any token and use it as userId
    client.userId = token || uuidv4();
    client.displayName = `User-${client.userId.slice(0, 6)}`;

    this.send(client, {
      type: 'authenticated',
      timestamp: Date.now(),
      messageId: uuidv4(),
      userId: client.userId,
      displayName: client.displayName,
    });
  }

  private handleCreateRoom(
    client: ConnectedClient,
    name: string,
    settings?: Parameters<RoomService['createRoom']>[2]
  ): void {
    const userId = client.userId || 'anonymous';
    const room = this.roomService.createRoom(name, userId, settings);

    this.send(client, {
      type: 'room_created',
      timestamp: Date.now(),
      messageId: uuidv4(),
      roomId: room.id,
      accessCode: room.accessCode,
      shareableLink: `/join/${room.id}?code=${room.accessCode}`,
    });
  }

  private handleJoinRoom(
    client: ConnectedClient,
    roomId: string | undefined,
    accessCode: string,
    displayName: string,
    role: ParticipantRole,
    publicKey?: string
  ): void {
    console.log(`[DEBUG] handleJoinRoom called:`);
    console.log(`  - roomId: "${roomId}"`);
    console.log(`  - accessCode: "${accessCode}"`);
    console.log(`  - displayName: "${displayName}"`);
    console.log(`  - role: "${role}"`);

    // If roomId provided, look up directly; otherwise find by access code
    let room = roomId ? this.roomService.getRoom(roomId) : undefined;

    // If no room found by ID or no ID provided, try finding by access code
    if (!room && accessCode) {
      room = this.roomService.findRoomByAccessCode(accessCode);
    }

    if (!room) {
      console.log(`[DEBUG] Room NOT found, sending error`);
      this.sendError(client, 'room_not_found', 'Room does not exist. Check your access code.');
      return;
    }

    console.log(`[DEBUG] Room FOUND: ${room.name} (${room.id})`)

    // Validate access code if both roomId and accessCode provided
    if (roomId && room.accessCode !== accessCode) {
      this.sendError(client, 'invalid_access_code', 'Invalid access code');
      return;
    }

    if (room.participants.length >= room.settings.maxParticipants) {
      this.sendError(client, 'room_full', 'Room is at capacity');
      return;
    }

    // Use room.id since we might have found room by access code
    const actualRoomId = room.id;

    // Add participant
    const participant = this.roomService.addParticipant(
      actualRoomId,
      client.userId || uuidv4(),
      displayName,
      role
    );

    if (!participant) {
      this.sendError(client, 'internal_error', 'Failed to join room');
      return;
    }

    client.roomId = actualRoomId;
    client.participantId = participant.id;
    client.displayName = displayName;
    client.role = role;
    client.publicKey = publicKey;

    // Collect public keys from other participants
    const publicKeys: Record<string, string> = {};
    for (const [, c] of this.clients) {
      if (c.roomId === actualRoomId && c.publicKey && c.participantId) {
        publicKeys[c.participantId] = c.publicKey;
      }
    }

    // Send room info to joiner
    this.send(client, {
      type: 'room_joined',
      timestamp: Date.now(),
      messageId: uuidv4(),
      room: this.roomService.getRoom(actualRoomId)!,
      participantId: participant.id,
      publicKeys,
    });

    // Notify other participants
    this.broadcastToRoom(
      actualRoomId,
      {
        type: 'participant_update',
        timestamp: Date.now(),
        messageId: uuidv4(),
        event: 'joined',
        participant,
        publicKey,
      },
      client.id
    );
  }

  private handleLeaveRoom(client: ConnectedClient): void {
    if (!client.roomId || !client.participantId) return;

    const roomId = client.roomId;
    const participant = this.roomService.removeParticipant(
      roomId,
      client.participantId
    );

    if (participant) {
      this.broadcastToRoom(roomId, {
        type: 'participant_update',
        timestamp: Date.now(),
        messageId: uuidv4(),
        event: 'left',
        participant,
      });
    }

    client.roomId = undefined;
    client.participantId = undefined;
    client.role = undefined;
    client.publicKey = undefined;
  }

  private handleVideoFrame(
    client: ConnectedClient,
    message: VideoFrameMessage
  ): void {
    if (!client.roomId || client.role !== 'wearer') return;

    // Broadcast frame to all other participants in the room
    this.broadcastToRoom(
      client.roomId,
      {
        type: 'video_frame_broadcast',
        timestamp: Date.now(),
        messageId: uuidv4(),
        senderId: client.participantId!,
        frame: message.frame,
        encrypted: message.encrypted,
        iv: message.iv,
        frameNumber: message.frameNumber,
        width: message.width,
        height: message.height,
      },
      client.id
    );
  }

  private handleAnnotation(
    client: ConnectedClient,
    message: AnnotationMessage
  ): void {
    if (!client.roomId) return;

    // Only experts can annotate
    if (client.role !== 'expert') return;

    // Broadcast annotation to all participants
    this.broadcastToRoom(client.roomId, {
      type: 'annotation_broadcast',
      timestamp: Date.now(),
      messageId: uuidv4(),
      senderId: client.participantId!,
      senderName: client.displayName!,
      annotation: message.annotation,
    });
  }

  private handleClearAnnotations(client: ConnectedClient): void {
    if (!client.roomId) return;

    // Only experts can clear annotations
    if (client.role !== 'expert') return;

    // Broadcast clear to all participants
    this.broadcastToRoom(client.roomId, {
      type: 'clear_annotations_broadcast',
      timestamp: Date.now(),
      messageId: uuidv4(),
      senderId: client.participantId!,
      senderName: client.displayName!,
    });
  }

  private handleWebRTCSignal(
    client: ConnectedClient,
    message: WebRTCSignalMessage
  ): void {
    // Find target client
    const targetClient = Array.from(this.clients.values()).find(
      (c) =>
        c.participantId === message.targetId && c.roomId === client.roomId
    );

    if (!targetClient) {
      console.warn(`WebRTC target not found: ${message.targetId}`);
      return;
    }

    // Forward signal with sender info
    this.send(targetClient, {
      ...message,
      senderId: client.participantId!,
    });
  }

  private handleDisconnect(client: ConnectedClient): void {
    console.log(`Client disconnected: ${client.id}`);

    // Leave room if in one
    if (client.roomId && client.participantId) {
      const participant = this.roomService.removeParticipant(
        client.roomId,
        client.participantId
      );

      if (participant) {
        this.broadcastToRoom(client.roomId, {
          type: 'participant_update',
          timestamp: Date.now(),
          messageId: uuidv4(),
          event: 'left',
          participant,
        });
      }
    }

    this.clients.delete(client.id);
  }

  private send(client: ConnectedClient, message: ServerMessage): void {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify(message));
    }
  }

  private sendError(
    client: ConnectedClient,
    code: string,
    message: string
  ): void {
    this.send(client, {
      type: 'error',
      timestamp: Date.now(),
      messageId: uuidv4(),
      code: code as import('@meta-glasses/shared').ErrorCode,
      message,
    });
  }

  private broadcastToRoom(
    roomId: string,
    message: ServerMessage,
    excludeClientId?: string
  ): void {
    for (const [clientId, client] of this.clients) {
      if (client.roomId === roomId && clientId !== excludeClientId) {
        this.send(client, message);
      }
    }
  }

  private pingClients(): void {
    const now = Date.now();
    const timeout = 60000; // 1 minute timeout

    for (const [clientId, client] of this.clients) {
      if (now - client.lastPing > timeout) {
        console.log(`Client ${clientId} timed out`);
        client.ws.terminate();
        this.handleDisconnect(client);
      } else if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }

  public close(): void {
    clearInterval(this.pingInterval);

    for (const [, client] of this.clients) {
      client.ws.close();
    }

    this.wss.close();
  }
}
