/**
 * @meta-glasses/shared
 * Shared types, utilities, and encryption for Meta Glasses Companion Platform
 */

// Types
export * from './types/module';
export * from './types/room';
export * from './types/messages';

// Encryption
export * from './encryption/E2EEncryption';

// Re-export commonly used types
export type {
  ModuleId,
  ModuleManifest,
  ModuleState,
  ModuleStatus,
  ModuleLifecycle,
  ModuleContext,
} from './types/module';

export type {
  Room,
  RoomSettings,
  Participant,
  ParticipantRole,
  ParticipantStatus,
  VideoQuality,
} from './types/room';

export type {
  ClientMessage,
  ServerMessage,
  VideoFrameMessage,
  AnnotationMessage,
  ClearAnnotationsMessage,
  ClearAnnotationsBroadcastMessage,
  Annotation,
  AnnotationTool,
  Point,
  ErrorCode,
} from './types/messages';
