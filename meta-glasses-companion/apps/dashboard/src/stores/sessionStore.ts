import { create } from 'zustand';
import type {
  Room,
  Participant,
  ParticipantRole,
  ServerMessage,
  Annotation,
} from '@meta-glasses/shared';
import { useEncryptionStore } from './encryptionStore';

// UUID helper that works in non-secure contexts (HTTP) - fixed v2
function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // Falls through to fallback
    }
  }
  // Fallback for non-secure contexts
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface SessionState {
  // Connection state
  isConnected: boolean;
  isConnecting: boolean;
  socket: WebSocket | null;

  // Room state
  room: Room | null;
  participantId: string | null;
  publicKeys: Record<string, string>;

  // Video state
  currentFrame: string | null;
  frameNumber: number;
  frameDimensions: { width: number; height: number } | null; // Actual video frame dimensions

  // Annotations
  annotations: Annotation[];

  // Actions
  connect: () => void;
  disconnect: () => void;
  createRoom: (name: string) => void;
  joinRoom: (roomId: string | undefined, accessCode: string, displayName: string, role: ParticipantRole) => void;
  leaveRoom: () => void;
  sendAnnotation: (annotation: Annotation) => void;
  clearAnnotations: () => void;
  setFrameDimensions: (width: number, height: number) => void;
}

const WS_URL = `ws://${window.location.hostname}:8000/ws`;

// Helper to schedule annotation removal based on duration
function scheduleAnnotationRemoval(
  annotation: Annotation,
  set: (state: Partial<SessionState> | ((state: SessionState) => Partial<SessionState>)) => void
) {
  if (annotation.duration && annotation.duration > 0) {
    setTimeout(() => {
      set((state) => ({
        annotations: state.annotations.filter((a) => a.id !== annotation.id),
      }));
    }, annotation.duration);
  }
  // If duration is undefined or 0, annotation is permanent (no auto-removal)
}

export const useSessionStore = create<SessionState>((set, get) => ({
  // Initial state
  isConnected: false,
  isConnecting: false,
  socket: null,
  room: null,
  participantId: null,
  publicKeys: {},
  currentFrame: null,
  frameNumber: 0,
  frameDimensions: null,
  annotations: [],

  connect: () => {
    const { socket, isConnected, isConnecting } = get();
    if (socket || isConnected || isConnecting) return;

    set({ isConnecting: true });

    const ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      console.log('WebSocket connected');
      set({ isConnected: true, isConnecting: false, socket: ws });
    };

    ws.onclose = () => {
      console.log('WebSocket disconnected');
      set({
        isConnected: false,
        isConnecting: false,
        socket: null,
        room: null,
        participantId: null,
      });

      // Reconnect after 3 seconds
      setTimeout(() => get().connect(), 3000);
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as ServerMessage;
        handleMessage(message, set, get);
      } catch (error) {
        console.error('Failed to parse message:', error);
      }
    };
  },

  disconnect: () => {
    const { socket } = get();
    if (socket) {
      socket.close();
    }
    set({ socket: null, isConnected: false });
  },

  createRoom: (name: string) => {
    const { socket, isConnected } = get();
    if (!socket || !isConnected) return;

    socket.send(
      JSON.stringify({
        type: 'create_room',
        timestamp: Date.now(),
        messageId: generateUUID(),
        name,
      })
    );
  },

  joinRoom: async (roomId: string | undefined, accessCode: string, displayName: string, role: ParticipantRole) => {
    const { socket, isConnected } = get();
    if (!socket || !isConnected) return;

    // Try to initialize encryption (optional - may fail in non-HTTPS contexts)
    let publicKey: string | null = null;
    try {
      const encryptionStore = useEncryptionStore.getState();
      publicKey = await encryptionStore.initialize();
    } catch (e) {
      console.warn('Encryption not available (non-secure context), proceeding without E2E encryption');
    }

    socket.send(
      JSON.stringify({
        type: 'join_room',
        timestamp: Date.now(),
        messageId: generateUUID(),
        roomId,
        accessCode,
        displayName,
        role,
        publicKey, // Include public key for E2E encryption
      })
    );
  },

  leaveRoom: () => {
    const { socket, room, isConnected } = get();
    if (!socket || !room || !isConnected) return;

    socket.send(
      JSON.stringify({
        type: 'leave_room',
        timestamp: Date.now(),
        messageId: generateUUID(),
        roomId: room.id,
      })
    );

    // Cleanup encryption
    useEncryptionStore.getState().cleanup();

    set({ room: null, participantId: null, annotations: [], currentFrame: null });
  },

  sendAnnotation: (annotation: Annotation) => {
    const { socket, room, isConnected } = get();
    if (!socket || !room || !isConnected) return;

    socket.send(
      JSON.stringify({
        type: 'annotation',
        timestamp: Date.now(),
        messageId: generateUUID(),
        roomId: room.id,
        annotation,
      })
    );

    // Also add to local state
    set((state) => ({ annotations: [...state.annotations, annotation] }));

    // Schedule auto-removal if duration is set
    scheduleAnnotationRemoval(annotation, set);
  },

  clearAnnotations: () => {
    const { socket, room, isConnected } = get();

    // Send clear message to server to broadcast to all clients (including phone)
    if (socket && room && isConnected) {
      socket.send(
        JSON.stringify({
          type: 'clear_annotations',
          timestamp: Date.now(),
          messageId: generateUUID(),
          roomId: room.id,
        })
      );
    }

    // Also clear local state
    set({ annotations: [] });
  },

  setFrameDimensions: (width: number, height: number) => {
    set({ frameDimensions: { width, height } });
  },
}));

function handleMessage(
  message: ServerMessage,
  set: (state: Partial<SessionState> | ((state: SessionState) => Partial<SessionState>)) => void,
  _get: () => SessionState
) {
  switch (message.type) {
    case 'room_created':
      console.log('Room created:', message.roomId);
      // Auto-join as expert after creating
      break;

    case 'room_joined':
      set({
        room: message.room,
        participantId: message.participantId,
        publicKeys: message.publicKeys,
      });
      // Derive shared keys with existing participants
      Object.entries(message.publicKeys).forEach(([participantId, publicKey]) => {
        useEncryptionStore.getState().addPeerPublicKey(participantId, publicKey);
      });
      break;

    case 'participant_update':
      set((state) => {
        if (!state.room) return {};

        const updatedParticipants =
          message.event === 'joined'
            ? [...state.room.participants, message.participant]
            : message.event === 'left'
              ? state.room.participants.filter((p: Participant) => p.id !== message.participant.id)
              : state.room.participants.map((p: Participant) =>
                  p.id === message.participant.id ? message.participant : p
                );

        return {
          room: { ...state.room, participants: updatedParticipants },
          publicKeys: message.publicKey
            ? { ...state.publicKeys, [message.participant.id]: message.publicKey }
            : state.publicKeys,
        };
      });
      // Derive shared key with new participant
      if (message.event === 'joined' && message.publicKey) {
        useEncryptionStore.getState().addPeerPublicKey(message.participant.id, message.publicKey);
      }
      // Remove shared key when participant leaves
      if (message.event === 'left') {
        useEncryptionStore.getState().removePeer(message.participant.id);
      }
      break;

    case 'video_frame_broadcast':
      // Handle encrypted and unencrypted frames
      if (message.encrypted && message.iv) {
        // Decrypt frame
        useEncryptionStore.getState().decryptFrame(message.frame, message.iv, message.senderId)
          .then((decrypted) => {
            if (decrypted) {
              // Convert decrypted bytes to base64 for display
              const binary = Array.from(decrypted).map(b => String.fromCharCode(b)).join('');
              const base64 = btoa(binary);
              set({
                currentFrame: base64,
                frameNumber: message.frameNumber,
              });
            }
          });
      } else {
        // Unencrypted frame (for development/testing)
        set({
          currentFrame: message.frame,
          frameNumber: message.frameNumber,
        });
      }
      break;

    case 'annotation_broadcast':
      set((state) => ({
        annotations: [...state.annotations, message.annotation],
      }));
      // Schedule auto-removal if duration is set
      scheduleAnnotationRemoval(message.annotation, set);
      break;

    case 'error':
      console.error('Server error:', message.code, message.message);
      break;
  }
}
