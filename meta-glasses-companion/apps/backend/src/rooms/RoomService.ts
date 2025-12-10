import { v4 as uuidv4 } from 'uuid';
import type {
  Room,
  RoomSettings,
  Participant,
  ParticipantRole,
  ParticipantStatus,
} from '@meta-glasses/shared';

const DEFAULT_SETTINGS: RoomSettings = {
  maxParticipants: 10,
  allowVoice: true,
  allowAnnotations: true,
  requireEncryption: true,
  videoQuality: 'medium',
};

export class RoomService {
  private rooms: Map<string, Room> = new Map();

  /**
   * Generate a 6-character alphanumeric access code
   */
  private generateAccessCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Removed confusing chars (0, O, 1, I)
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  /**
   * Create a new room
   */
  createRoom(
    name: string,
    createdBy: string,
    settings?: Partial<RoomSettings>
  ): Room {
    const room: Room = {
      id: uuidv4(),
      name: name || 'Untitled Room',
      accessCode: this.generateAccessCode(),
      createdAt: Date.now(),
      createdBy,
      settings: { ...DEFAULT_SETTINGS, ...settings },
      participants: [],
    };

    this.rooms.set(room.id, room);
    console.log(`Room created: ${room.id} (${room.name})`);

    return room;
  }

  /**
   * Get room by ID
   */
  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  /**
   * Find room by access code
   */
  findRoomByAccessCode(accessCode: string): Room | undefined {
    console.log(`[DEBUG] Looking for room with access code: "${accessCode}"`);
    console.log(`[DEBUG] Current rooms (${this.rooms.size}):`);
    for (const room of this.rooms.values()) {
      console.log(`  - Room "${room.name}" code="${room.accessCode}" id=${room.id}`);
      if (room.accessCode === accessCode) {
        console.log(`[DEBUG] Found matching room!`);
        return room;
      }
    }
    console.log(`[DEBUG] No room found with code "${accessCode}"`);
    return undefined;
  }

  /**
   * Delete room
   */
  deleteRoom(roomId: string): boolean {
    const deleted = this.rooms.delete(roomId);
    if (deleted) {
      console.log(`Room deleted: ${roomId}`);
    }
    return deleted;
  }

  /**
   * Add participant to room
   */
  addParticipant(
    roomId: string,
    userId: string,
    displayName: string,
    role: ParticipantRole
  ): Participant | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    // Check if user already in room
    const existing = room.participants.find((p) => p.userId === userId);
    if (existing) {
      existing.status = 'connected';
      return existing;
    }

    // Check room capacity
    if (room.participants.length >= room.settings.maxParticipants) {
      return null;
    }

    // Only one wearer allowed
    if (role === 'wearer') {
      const hasWearer = room.participants.some((p) => p.role === 'wearer');
      if (hasWearer) {
        return null;
      }
    }

    const participant: Participant = {
      id: uuidv4(),
      userId,
      displayName,
      role,
      joinedAt: Date.now(),
      status: 'connected',
    };

    room.participants.push(participant);
    console.log(`Participant joined: ${displayName} (${role}) -> ${room.name}`);

    return participant;
  }

  /**
   * Remove participant from room
   */
  removeParticipant(roomId: string, participantId: string): Participant | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const index = room.participants.findIndex((p) => p.id === participantId);
    if (index === -1) return null;

    const [removed] = room.participants.splice(index, 1);
    console.log(`Participant left: ${removed.displayName} <- ${room.name}`);

    // Delete room if empty
    if (room.participants.length === 0) {
      this.deleteRoom(roomId);
    }

    return removed;
  }

  /**
   * Update participant status
   */
  updateParticipantStatus(
    roomId: string,
    participantId: string,
    status: ParticipantStatus
  ): Participant | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    const participant = room.participants.find((p) => p.id === participantId);
    if (!participant) return null;

    participant.status = status;
    return participant;
  }

  /**
   * Get all active rooms (for monitoring)
   */
  getAllRooms(): Room[] {
    return Array.from(this.rooms.values());
  }

  /**
   * Clean up expired rooms
   */
  cleanupExpiredRooms(): number {
    const now = Date.now();
    let cleaned = 0;

    for (const [roomId, room] of this.rooms) {
      if (room.expiresAt && room.expiresAt < now) {
        this.rooms.delete(roomId);
        cleaned++;
        console.log(`Room expired: ${room.name}`);
      }
    }

    return cleaned;
  }
}
