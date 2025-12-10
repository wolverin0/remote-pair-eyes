/**
 * WebSocket Message Types
 * Defines all message types for client-server communication
 */

// Base message structure
export interface BaseMessage {
  type: string;
  timestamp: number;
  messageId: string;
}

// Client -> Server Messages
export type ClientMessage =
  | AuthenticateMessage
  | CreateRoomMessage
  | JoinRoomMessage
  | LeaveRoomMessage
  | VideoFrameMessage
  | AnnotationMessage
  | ClearAnnotationsMessage
  | WebRTCSignalMessage
  | PingMessage;

// Server -> Client Messages
export type ServerMessage =
  | AuthenticatedMessage
  | RoomCreatedMessage
  | RoomJoinedMessage
  | ParticipantUpdateMessage
  | VideoFrameBroadcastMessage
  | AnnotationBroadcastMessage
  | ClearAnnotationsBroadcastMessage
  | WebRTCSignalMessage
  | ErrorMessage
  | PongMessage;

// Authentication
export interface AuthenticateMessage extends BaseMessage {
  type: 'authenticate';
  token: string;
}

export interface AuthenticatedMessage extends BaseMessage {
  type: 'authenticated';
  userId: string;
  displayName: string;
}

// Room Management
export interface CreateRoomMessage extends BaseMessage {
  type: 'create_room';
  name: string;
  settings?: Partial<import('./room').RoomSettings>;
}

export interface RoomCreatedMessage extends BaseMessage {
  type: 'room_created';
  roomId: string;
  accessCode: string;
  shareableLink: string;
}

export interface JoinRoomMessage extends BaseMessage {
  type: 'join_room';
  roomId: string;
  accessCode: string;
  displayName: string;
  role: import('./room').ParticipantRole;
  publicKey?: string;  // For E2E encryption key exchange
}

export interface RoomJoinedMessage extends BaseMessage {
  type: 'room_joined';
  room: import('./room').Room;
  participantId: string;
  publicKeys: Record<string, string>;  // participantId -> publicKey
}

export interface LeaveRoomMessage extends BaseMessage {
  type: 'leave_room';
  roomId: string;
}

export interface ParticipantUpdateMessage extends BaseMessage {
  type: 'participant_update';
  event: 'joined' | 'left' | 'status_changed';
  participant: import('./room').Participant;
  publicKey?: string;
}

// Video Streaming
export interface VideoFrameMessage extends BaseMessage {
  type: 'video_frame';
  roomId: string;
  frame: string;        // Base64 encoded JPEG
  encrypted: boolean;
  iv?: string;          // Initialization vector if encrypted
  frameNumber: number;
  width: number;
  height: number;
}

export interface VideoFrameBroadcastMessage extends BaseMessage {
  type: 'video_frame_broadcast';
  senderId: string;
  frame: string;
  encrypted: boolean;
  iv?: string;
  frameNumber: number;
  width: number;
  height: number;
}

// Annotations
export interface AnnotationMessage extends BaseMessage {
  type: 'annotation';
  roomId: string;
  annotation: Annotation;
}

export interface AnnotationBroadcastMessage extends BaseMessage {
  type: 'annotation_broadcast';
  senderId: string;
  senderName: string;
  annotation: Annotation;
}

// Clear all annotations
export interface ClearAnnotationsMessage extends BaseMessage {
  type: 'clear_annotations';
  roomId: string;
}

export interface ClearAnnotationsBroadcastMessage extends BaseMessage {
  type: 'clear_annotations_broadcast';
  senderId: string;
  senderName: string;
}

export interface Annotation {
  id: string;
  tool: AnnotationTool;
  points: Point[];
  color: string;
  strokeWidth: number;
  text?: string;
  createdAt: number;
  duration?: number;  // How long to display (ms), undefined = permanent
}

export type AnnotationTool =
  | 'arrow'
  | 'circle'
  | 'rectangle'
  | 'freehand'
  | 'text'
  | 'pointer';

export interface Point {
  x: number;
  y: number;
}

// WebRTC Signaling
export interface WebRTCSignalMessage extends BaseMessage {
  type: 'webrtc_signal';
  targetId: string;     // Recipient participant ID
  senderId?: string;    // Added by server
  signalType: 'offer' | 'answer' | 'ice-candidate';
  payload: RTCSessionDescriptionInit | RTCIceCandidateInit;
}

// Error Handling
export interface ErrorMessage extends BaseMessage {
  type: 'error';
  code: ErrorCode;
  message: string;
  details?: unknown;
}

export type ErrorCode =
  | 'auth_failed'
  | 'room_not_found'
  | 'room_full'
  | 'invalid_access_code'
  | 'permission_denied'
  | 'rate_limited'
  | 'internal_error';

// Keep-alive
export interface PingMessage extends BaseMessage {
  type: 'ping';
}

export interface PongMessage extends BaseMessage {
  type: 'pong';
}

// Helper to create messages
export function createMessage<T extends BaseMessage>(
  type: T['type'],
  payload: Omit<T, 'type' | 'timestamp' | 'messageId'>
): T {
  return {
    type,
    timestamp: Date.now(),
    messageId: crypto.randomUUID(),
    ...payload,
  } as T;
}
