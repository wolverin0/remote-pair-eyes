/**
 * WebRTC Signaling Server
 * Handles offer/answer/ICE candidate exchange between peers
 *
 * This is integrated into WebSocketServer but provides
 * a clean interface for WebRTC-specific logic.
 */

export interface SignalingMessage {
  type: 'offer' | 'answer' | 'ice-candidate';
  fromPeerId: string;
  toPeerId: string;
  payload: RTCSessionDescriptionInit | RTCIceCandidateInit;
}

export interface PeerConnection {
  peerId: string;
  roomId: string;
  isReady: boolean;
}

/**
 * TURN/STUN server configuration for NAT traversal
 */
export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    // Public STUN servers
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  // Add TURN server if configured
  const turnUrl = process.env.TURN_SERVER_URL;
  const turnUsername = process.env.TURN_SERVER_USERNAME;
  const turnCredential = process.env.TURN_SERVER_CREDENTIAL;

  if (turnUrl && turnUsername && turnCredential) {
    servers.push({
      urls: turnUrl,
      username: turnUsername,
      credential: turnCredential,
    });
  }

  return servers;
}

/**
 * Generate WebRTC configuration for clients
 */
export function getWebRTCConfig(): RTCConfiguration {
  return {
    iceServers: getIceServers(),
    iceCandidatePoolSize: 10,
  };
}

/**
 * Validate SDP offers/answers for security
 * Basic validation - extend as needed
 */
export function validateSDP(sdp: RTCSessionDescriptionInit): boolean {
  if (!sdp.sdp || !sdp.type) return false;

  // Check for basic SDP structure
  if (!sdp.sdp.includes('v=0')) return false;
  if (!sdp.sdp.includes('o=')) return false;

  // Reject if SDP is too large (potential DoS)
  if (sdp.sdp.length > 50000) return false;

  return true;
}

/**
 * Validate ICE candidates
 */
export function validateIceCandidate(
  candidate: RTCIceCandidateInit
): boolean {
  if (!candidate.candidate) return false;

  // Reject if candidate is too large
  if (candidate.candidate.length > 500) return false;

  return true;
}

export class SignalingHandler {
  private activeSessions: Map<string, Set<string>> = new Map();

  /**
   * Register a peer in a room
   */
  registerPeer(roomId: string, peerId: string): void {
    if (!this.activeSessions.has(roomId)) {
      this.activeSessions.set(roomId, new Set());
    }
    this.activeSessions.get(roomId)!.add(peerId);
  }

  /**
   * Unregister a peer from a room
   */
  unregisterPeer(roomId: string, peerId: string): void {
    const room = this.activeSessions.get(roomId);
    if (room) {
      room.delete(peerId);
      if (room.size === 0) {
        this.activeSessions.delete(roomId);
      }
    }
  }

  /**
   * Get all peers in a room
   */
  getPeersInRoom(roomId: string): string[] {
    return Array.from(this.activeSessions.get(roomId) || []);
  }

  /**
   * Check if peer exists in room
   */
  peerExists(roomId: string, peerId: string): boolean {
    return this.activeSessions.get(roomId)?.has(peerId) || false;
  }
}
