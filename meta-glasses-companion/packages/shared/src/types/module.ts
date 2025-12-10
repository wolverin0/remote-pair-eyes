/**
 * Module System Types
 * Defines the contract for feature modules in the platform
 */

export type ModuleId =
  | 'remote-pair-eyes'
  | 'ai-vision'
  | 'object-detection'
  | 'lifelog'
  | 'rag-context';

export interface ModuleManifest {
  id: ModuleId;
  name: string;
  description: string;
  version: string;
  permissions: ModulePermission[];
  settings: ModuleSettingDefinition[];
}

export type ModulePermission =
  | 'camera'
  | 'microphone'
  | 'location'
  | 'network'
  | 'storage';

export interface ModuleSettingDefinition {
  key: string;
  type: 'boolean' | 'number' | 'string' | 'select';
  label: string;
  description?: string;
  default: unknown;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
}

export type ModuleState =
  | 'idle'
  | 'initializing'
  | 'ready'
  | 'active'
  | 'error'
  | 'stopped';

export interface ModuleStatus {
  state: ModuleState;
  error?: string;
  lastActivity?: number;
}

export interface ModuleLifecycle {
  initialize(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  destroy(): Promise<void>;
}

export interface ModuleContext {
  roomId?: string;
  userId?: string;
  encryptionKey?: CryptoKey;
  settings: Record<string, unknown>;
}
