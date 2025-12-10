/**
 * Encryption Store
 * Manages E2E encryption state and key exchange
 */

import { create } from 'zustand';
import {
  generateKeyPair,
  exportPublicKey,
  importPublicKey,
  deriveSharedKey,
  decryptBinary,
  type KeyPair,
} from '@meta-glasses/shared';

interface EncryptionState {
  isInitialized: boolean;
  keyPair: KeyPair | null;
  publicKeyBase64: string | null;
  sharedKeys: Map<string, CryptoKey>; // participantId -> shared key
  error: string | null;

  // Actions
  initialize: () => Promise<string | null>;
  addPeerPublicKey: (participantId: string, publicKeyBase64: string) => Promise<void>;
  removePeer: (participantId: string) => void;
  decryptFrame: (data: string, iv: string, senderId: string) => Promise<Uint8Array | null>;
  cleanup: () => void;
}

export const useEncryptionStore = create<EncryptionState>((set, get) => ({
  isInitialized: false,
  keyPair: null,
  publicKeyBase64: null,
  sharedKeys: new Map(),
  error: null,

  initialize: async () => {
    try {
      const keyPair = await generateKeyPair();
      const publicKeyBase64 = await exportPublicKey(keyPair.publicKey);

      set({
        isInitialized: true,
        keyPair,
        publicKeyBase64,
        error: null,
      });

      console.log('E2E encryption initialized');
      return publicKeyBase64;
    } catch (error) {
      console.error('Failed to initialize encryption:', error);
      const message = error instanceof Error ? error.message : 'Failed to initialize encryption';
      set({ error: message });
      return null;
    }
  },

  addPeerPublicKey: async (participantId: string, publicKeyBase64: string) => {
    const { keyPair, sharedKeys } = get();
    if (!keyPair) {
      console.warn('Cannot add peer key - encryption not initialized');
      return;
    }

    try {
      // Import peer's public key
      const peerPublicKey = await importPublicKey(publicKeyBase64);

      // Derive shared key
      const sharedKey = await deriveSharedKey(keyPair.privateKey, peerPublicKey);

      // Store shared key
      const newSharedKeys = new Map(sharedKeys);
      newSharedKeys.set(participantId, sharedKey);
      set({ sharedKeys: newSharedKeys });

      console.log(`Derived shared key with participant ${participantId}`);
    } catch (error) {
      console.error(`Failed to derive shared key with ${participantId}:`, error);
    }
  },

  removePeer: (participantId: string) => {
    const { sharedKeys } = get();
    if (sharedKeys.has(participantId)) {
      const newSharedKeys = new Map(sharedKeys);
      newSharedKeys.delete(participantId);
      set({ sharedKeys: newSharedKeys });
    }
  },

  decryptFrame: async (data: string, iv: string, senderId: string) => {
    const { sharedKeys } = get();
    const sharedKey = sharedKeys.get(senderId);

    if (!sharedKey) {
      console.warn(`No shared key for sender ${senderId}`);
      return null;
    }

    try {
      return await decryptBinary(data, iv, sharedKey);
    } catch (error) {
      console.error('Failed to decrypt frame:', error);
      return null;
    }
  },

  cleanup: () => {
    set({
      isInitialized: false,
      keyPair: null,
      publicKeyBase64: null,
      sharedKeys: new Map(),
      error: null,
    });
  },
}));
