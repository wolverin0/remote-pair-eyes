/**
 * Room and Session Types
 * Defines room management, participants, and sessions
 */

export interface Room {
  id: string;
  name: string;
  accessCode: string;
  createdAt: number;
  createdBy: string;
  expiresAt?: number;
  settings: RoomSettings;
  participants: Participant[];
}

export interface RoomSettings {
  maxParticipants: number;
  allowVoice: boolean;
  allowAnnotations: boolean;
  requireEncryption: boolean;
  videoQuality: VideoQuality;
}

export type VideoQuality = 'low' | 'medium' | 'high';

export interface Participant {
  id: string;
  userId: string;
  displayName: string;
  role: ParticipantRole;
  joinedAt: number;
  status: ParticipantStatus;
  connectionQuality?: ConnectionQuality;
}

export type ParticipantRole =
  | 'wearer'     // Person wearing the glasses
  | 'expert'     // Can annotate and voice chat
  | 'viewer';    // Read-only access

export type ParticipantStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type ConnectionQuality =
  | 'excellent'
  | 'good'
  | 'fair'
  | 'poor';

export interface CreateRoomRequest {
  name: string;
  settings?: Partial<RoomSettings>;
}

export interface CreateRoomResponse {
  room: Room;
  shareableLink: string;
  accessCode: string;
}

export interface JoinRoomRequest {
  roomId: string;
  accessCode: string;
  displayName: string;
  role: ParticipantRole;
}

export interface JoinRoomResponse {
  room: Room;
  participantId: string;
  encryptionPublicKey?: string;
}

export interface RoomEvent {
  type: RoomEventType;
  roomId: string;
  timestamp: number;
  payload: unknown;
}

export type RoomEventType =
  | 'participant_joined'
  | 'participant_left'
  | 'participant_status_changed'
  | 'room_settings_changed'
  | 'room_closed';
