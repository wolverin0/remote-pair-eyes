/**
 * WebRTC Store
 * Manages WebRTC peer connections and audio state for voice chat
 */

import { create } from 'zustand';

interface PeerConnectionInfo {
  connection: RTCPeerConnection;
  participantId: string;
  displayName: string;
  audioStream?: MediaStream;
  audioElement?: HTMLAudioElement; // Store audio element to prevent GC
  isMuted: boolean;
}

interface WebRTCState {
  // Local state
  localStream: MediaStream | null;
  isMuted: boolean;
  isCallActive: boolean;
  isConnecting: boolean;
  error: string | null;

  // Remote peers
  peers: Map<string, PeerConnectionInfo>;

  // Actions
  initializeLocalAudio: () => Promise<boolean>;
  startCall: (targetId: string, displayName: string, sendSignal: SignalSender) => Promise<void>;
  handleOffer: (senderId: string, displayName: string, offer: RTCSessionDescriptionInit, sendSignal: SignalSender) => Promise<void>;
  handleAnswer: (senderId: string, answer: RTCSessionDescriptionInit) => Promise<void>;
  handleIceCandidate: (senderId: string, candidate: RTCIceCandidateInit) => Promise<void>;
  toggleMute: () => void;
  endCall: () => void;
  removePeer: (participantId: string) => void;
  cleanup: () => void;
}

type SignalSender = (targetId: string, signalType: 'offer' | 'answer' | 'ice-candidate', payload: RTCSessionDescriptionInit | RTCIceCandidateInit) => void;

// ICE servers configuration
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

function createPeerConnection(
  participantId: string,
  displayName: string,
  localStream: MediaStream | null,
  sendSignal: SignalSender,
  onTrack: (stream: MediaStream) => void,
  onConnectionStateChange: (state: RTCPeerConnectionState) => void
): RTCPeerConnection {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  // Add local tracks
  if (localStream) {
    localStream.getTracks().forEach((track) => {
      pc.addTrack(track, localStream);
    });
  }

  // Handle ICE candidates
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      sendSignal(participantId, 'ice-candidate', event.candidate.toJSON());
    }
  };

  // Handle remote tracks
  pc.ontrack = (event) => {
    console.log('🎧 Remote track received from', displayName, {
      kind: event.track.kind,
      id: event.track.id,
      enabled: event.track.enabled,
      muted: event.track.muted,
      readyState: event.track.readyState,
      streamCount: event.streams.length,
    });
    if (event.streams[0]) {
      console.log('🎧 Stream has', event.streams[0].getAudioTracks().length, 'audio tracks');
      onTrack(event.streams[0]);
    } else {
      console.warn('⚠️ No stream in ontrack event, creating new MediaStream');
      const newStream = new MediaStream([event.track]);
      onTrack(newStream);
    }
  };

  // Monitor connection state
  pc.onconnectionstatechange = () => {
    console.log(`Connection state with ${displayName}:`, pc.connectionState);
    onConnectionStateChange(pc.connectionState);
  };

  pc.oniceconnectionstatechange = () => {
    console.log(`ICE connection state with ${displayName}:`, pc.iceConnectionState);
  };

  return pc;
}

export const useWebRTCStore = create<WebRTCState>((set, get) => ({
  localStream: null,
  isMuted: false,
  isCallActive: false,
  isConnecting: false,
  error: null,
  peers: new Map(),

  initializeLocalAudio: async () => {
    try {
      set({ isConnecting: true, error: null });

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      set({ localStream: stream, isConnecting: false });
      return true;
    } catch (error) {
      console.error('Failed to get audio:', error);
      set({
        error: error instanceof Error ? error.message : 'Failed to access microphone',
        isConnecting: false
      });
      return false;
    }
  },

  startCall: async (targetId: string, displayName: string, sendSignal: SignalSender) => {
    const { localStream, peers } = get();

    if (!localStream) {
      const success = await get().initializeLocalAudio();
      if (!success) return;
    }

    const currentLocalStream = get().localStream;
    if (!currentLocalStream) return;

    set({ isConnecting: true, error: null });

    const pc = createPeerConnection(
      targetId,
      displayName,
      currentLocalStream,
      sendSignal,
      (stream) => {
        console.log('🔊 Playing remote audio from', displayName);
        // Create and persist audio element
        const audio = new Audio();
        audio.srcObject = stream;
        audio.autoplay = true;
        audio.volume = 1.0;

        // Add to DOM to ensure playback (some browsers need this)
        audio.style.display = 'none';
        document.body.appendChild(audio);

        audio.play()
          .then(() => console.log('✅ Audio playback started for', displayName))
          .catch((err) => {
            console.error('❌ Audio playback failed:', err.name, err.message);
            // Try to resume on user interaction
            if (err.name === 'NotAllowedError') {
              console.log('⚠️ Autoplay blocked - audio will start on user interaction');
            }
          });

        set((state) => {
          const peer = state.peers.get(targetId);
          if (peer) {
            peer.audioStream = stream;
            peer.audioElement = audio; // Store to prevent GC
          }
          return { peers: new Map(state.peers) };
        });
      },
      (state) => {
        if (state === 'connected') {
          set({ isCallActive: true, isConnecting: false });
        } else if (state === 'failed' || state === 'disconnected') {
          get().removePeer(targetId);
        }
      }
    );

    // Create and send offer with explicit audio receive request
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: false,
      });

      // Log the offer SDP to verify audio direction
      const offerSdp = offer.sdp || '';
      const hasAudio = offerSdp.includes('m=audio');
      const audioDir = offerSdp.includes('a=sendrecv') ? 'sendrecv' :
                       offerSdp.includes('a=sendonly') ? 'sendonly' :
                       offerSdp.includes('a=recvonly') ? 'recvonly' : 'inactive';
      console.log('📤 Created offer SDP:', { hasAudio, audioDir });

      await pc.setLocalDescription(offer);
      sendSignal(targetId, 'offer', offer);

      const newPeers = new Map(peers);
      newPeers.set(targetId, {
        connection: pc,
        participantId: targetId,
        displayName,
        isMuted: false,
      });
      set({ peers: newPeers });
    } catch (error) {
      console.error('Failed to create offer:', error);
      pc.close();
      set({
        error: error instanceof Error ? error.message : 'Failed to start call',
        isConnecting: false
      });
    }
  },

  handleOffer: async (senderId: string, displayName: string, offer: RTCSessionDescriptionInit, sendSignal: SignalSender) => {
    const { localStream, peers } = get();

    // Initialize audio if not already done
    if (!localStream) {
      const success = await get().initializeLocalAudio();
      if (!success) return;
    }

    const currentLocalStream = get().localStream;
    if (!currentLocalStream) return;

    set({ isConnecting: true, error: null });

    const pc = createPeerConnection(
      senderId,
      displayName,
      currentLocalStream,
      sendSignal,
      (stream) => {
        console.log('🔊 Playing remote audio from', displayName);
        // Create and persist audio element
        const audio = new Audio();
        audio.srcObject = stream;
        audio.autoplay = true;
        audio.volume = 1.0;

        // Add to DOM to ensure playback (some browsers need this)
        audio.style.display = 'none';
        document.body.appendChild(audio);

        audio.play()
          .then(() => console.log('✅ Audio playback started for', displayName))
          .catch((err) => {
            console.error('❌ Audio playback failed:', err.name, err.message);
            if (err.name === 'NotAllowedError') {
              console.log('⚠️ Autoplay blocked - audio will start on user interaction');
            }
          });

        set((state) => {
          const peer = state.peers.get(senderId);
          if (peer) {
            peer.audioStream = stream;
            peer.audioElement = audio; // Store to prevent GC
          }
          return { peers: new Map(state.peers) };
        });
      },
      (state) => {
        if (state === 'connected') {
          set({ isCallActive: true, isConnecting: false });
        } else if (state === 'failed' || state === 'disconnected') {
          get().removePeer(senderId);
        }
      }
    );

    try {
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal(senderId, 'answer', answer);

      const newPeers = new Map(peers);
      newPeers.set(senderId, {
        connection: pc,
        participantId: senderId,
        displayName,
        isMuted: false,
      });
      set({ peers: newPeers });

      // Log transceivers for debugging
      console.log('📋 handleOffer: Checking transceivers after SDP exchange');
      const transceivers = pc.getTransceivers();
      transceivers.forEach((t, i) => {
        const track = t.receiver.track;
        console.log(`  Transceiver ${i}: direction=${t.direction}, currentDirection=${t.currentDirection}, kind=${track?.kind}, enabled=${track?.enabled}, muted=${track?.muted}, readyState=${track?.readyState}`);
      });

      // Delayed fallback check for audio track
      setTimeout(() => {
        const peerRetry = get().peers.get(senderId);
        if (!peerRetry || peerRetry.audioElement) return;

        console.log('🔄 handleOffer: Delayed transceiver check...');
        const transceiversRetry = peerRetry.connection.getTransceivers();
        transceiversRetry.forEach((t, i) => {
          const track = t.receiver.track;
          if (track && track.kind === 'audio' && track.readyState === 'live' && !peerRetry.audioElement) {
            console.log('🎧 handleOffer: Found live audio track, attempting playback');
            const stream = new MediaStream([track]);
            const audio = new Audio();
            audio.srcObject = stream;
            audio.autoplay = true;
            audio.volume = 1.0;
            audio.style.display = 'none';
            document.body.appendChild(audio);
            audio.play()
              .then(() => console.log('✅ handleOffer: Delayed audio playback started'))
              .catch((err) => console.error('❌ handleOffer: Delayed audio playback failed:', err));

            set((state) => {
              const p = state.peers.get(senderId);
              if (p) {
                p.audioStream = stream;
                p.audioElement = audio;
              }
              return { peers: new Map(state.peers) };
            });
          }
        });
      }, 1000);
    } catch (error) {
      console.error('Failed to handle offer:', error);
      pc.close();
      set({
        error: error instanceof Error ? error.message : 'Failed to answer call',
        isConnecting: false
      });
    }
  },

  handleAnswer: async (senderId: string, answer: RTCSessionDescriptionInit) => {
    const { peers } = get();
    const peer = peers.get(senderId);

    if (!peer) {
      console.warn('No peer connection for answer:', senderId);
      return;
    }

    try {
      // Log the received SDP answer to check for audio
      const sdp = answer.sdp || '';
      const hasAudio = sdp.includes('m=audio');
      const audioDir = sdp.includes('a=sendrecv') ? 'sendrecv' :
                       sdp.includes('a=sendonly') ? 'sendonly' :
                       sdp.includes('a=recvonly') ? 'recvonly' : 'inactive';
      console.log('📥 Received SDP answer:', { hasAudio, audioDir, senderCount: peer.connection.getSenders().length });

      await peer.connection.setRemoteDescription(answer);
      console.log('✅ Remote description set successfully');

      // Log transceivers to see audio state
      const transceivers = peer.connection.getTransceivers();
      transceivers.forEach((t, i) => {
        const track = t.receiver.track;
        console.log(`  Transceiver ${i}: direction=${t.direction}, currentDirection=${t.currentDirection}, kind=${track?.kind}, trackEnabled=${track?.enabled}, trackMuted=${track?.muted}, trackReadyState=${track?.readyState}`);

        // If there's a track and it's audio, manually trigger playback as a fallback
        // Use broad condition - any audio track with live readyState should be played
        const shouldPlay = track && track.kind === 'audio' && track.readyState === 'live';
        console.log(`  shouldPlay=${shouldPlay}, currentDirection=${t.currentDirection}`);
        if (shouldPlay) {
          console.log('🎧 Found audio track in transceiver, attempting manual playback');
          const stream = new MediaStream([track]);
          const audio = new Audio();
          audio.srcObject = stream;
          audio.autoplay = true;
          audio.volume = 1.0;
          audio.style.display = 'none';
          document.body.appendChild(audio);
          audio.play()
            .then(() => console.log('✅ Manual audio playback started'))
            .catch((err) => console.error('❌ Manual audio playback failed:', err));

          // Store reference in peer
          set((state) => {
            const p = state.peers.get(senderId);
            if (p) {
              p.audioStream = stream;
              p.audioElement = audio;
            }
            return { peers: new Map(state.peers) };
          });
        }
      });

      // Delayed retry - sometimes track isn't immediately ready
      setTimeout(() => {
        const peerRetry = get().peers.get(senderId);
        if (!peerRetry || peerRetry.audioElement) return; // Already have audio element

        console.log('🔄 Delayed transceiver check...');
        const transceiversRetry = peerRetry.connection.getTransceivers();
        transceiversRetry.forEach((t, i) => {
          const track = t.receiver.track;
          console.log(`  Retry Transceiver ${i}: kind=${track?.kind}, trackEnabled=${track?.enabled}, trackMuted=${track?.muted}, readyState=${track?.readyState}`);

          if (track && track.kind === 'audio' && track.readyState === 'live' && !peerRetry.audioElement) {
            console.log('🎧 Delayed: Found live audio track, attempting playback');
            const stream = new MediaStream([track]);
            const audio = new Audio();
            audio.srcObject = stream;
            audio.autoplay = true;
            audio.volume = 1.0;
            audio.style.display = 'none';
            document.body.appendChild(audio);
            audio.play()
              .then(() => console.log('✅ Delayed audio playback started'))
              .catch((err) => console.error('❌ Delayed audio playback failed:', err));

            set((state) => {
              const p = state.peers.get(senderId);
              if (p) {
                p.audioStream = stream;
                p.audioElement = audio;
              }
              return { peers: new Map(state.peers) };
            });
          }
        });
      }, 1000);
    } catch (error) {
      console.error('Failed to set remote description:', error);
    }
  },

  handleIceCandidate: async (senderId: string, candidate: RTCIceCandidateInit) => {
    const { peers } = get();
    const peer = peers.get(senderId);

    if (!peer) {
      console.warn('No peer connection for ICE candidate:', senderId);
      return;
    }

    try {
      await peer.connection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      console.error('Failed to add ICE candidate:', error);
    }
  },

  toggleMute: () => {
    const { localStream, isMuted } = get();
    if (!localStream) return;

    localStream.getAudioTracks().forEach((track) => {
      track.enabled = isMuted; // Toggle: if muted, enable; if not muted, disable
    });

    set({ isMuted: !isMuted });
  },

  endCall: () => {
    const { peers, localStream } = get();

    // Close all peer connections and cleanup audio elements
    peers.forEach((peer) => {
      peer.connection.close();
      if (peer.audioElement) {
        peer.audioElement.pause();
        peer.audioElement.srcObject = null;
        peer.audioElement.remove();
      }
    });

    // Don't stop local stream - just mute it for next call
    if (localStream) {
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });
    }

    set({
      peers: new Map(),
      isCallActive: false,
      isConnecting: false,
      isMuted: false,
    });
  },

  removePeer: (participantId: string) => {
    const { peers } = get();
    const peer = peers.get(participantId);

    if (peer) {
      peer.connection.close();
      // Cleanup audio element
      if (peer.audioElement) {
        peer.audioElement.pause();
        peer.audioElement.srcObject = null;
        peer.audioElement.remove();
      }
      peers.delete(participantId);
      set({ peers: new Map(peers) });
    }

    // If no more peers, call is inactive
    if (peers.size === 0) {
      set({ isCallActive: false });
    }
  },

  cleanup: () => {
    const { peers, localStream } = get();

    // Close all connections and cleanup audio elements
    peers.forEach((peer) => {
      peer.connection.close();
      if (peer.audioElement) {
        peer.audioElement.pause();
        peer.audioElement.srcObject = null;
        peer.audioElement.remove();
      }
    });

    // Stop local stream
    if (localStream) {
      localStream.getTracks().forEach((track) => track.stop());
    }

    set({
      localStream: null,
      isMuted: false,
      isCallActive: false,
      isConnecting: false,
      error: null,
      peers: new Map(),
    });
  },
}));
