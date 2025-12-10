/**
 * AudioControls Component
 * Provides UI for WebRTC voice chat controls
 */

import { useEffect, useCallback } from 'react';
import { useSessionStore } from '../../stores/sessionStore';
import { useWebRTCStore } from '../../stores/webrtcStore';
import { generateUUID } from '../../utils/uuid';

export function AudioControls() {
  const { room, participantId, socket } = useSessionStore();
  const {
    localStream,
    isMuted,
    isCallActive,
    isConnecting,
    error,
    peers,
    initializeLocalAudio,
    startCall,
    handleOffer,
    handleAnswer,
    handleIceCandidate,
    toggleMute,
    endCall,
    cleanup,
  } = useWebRTCStore();

  // Signal sender function
  const sendSignal = useCallback(
    (targetId: string, signalType: 'offer' | 'answer' | 'ice-candidate', payload: RTCSessionDescriptionInit | RTCIceCandidateInit) => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;

      socket.send(
        JSON.stringify({
          type: 'webrtc_signal',
          timestamp: Date.now(),
          messageId: generateUUID(),
          targetId,
          signalType,
          payload,
        })
      );
    },
    [socket]
  );

  // Handle incoming WebRTC signals
  useEffect(() => {
    if (!socket) return;

    const handleMessage = (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data);
        if (message.type !== 'webrtc_signal') return;
        if (!message.senderId || message.senderId === participantId) return;

        // Find the sender's display name
        const sender = room?.participants.find((p) => p.id === message.senderId);
        const senderName = sender?.displayName || 'Unknown';

        switch (message.signalType) {
          case 'offer':
            handleOffer(message.senderId, senderName, message.payload, sendSignal);
            break;
          case 'answer':
            handleAnswer(message.senderId, message.payload);
            break;
          case 'ice-candidate':
            handleIceCandidate(message.senderId, message.payload);
            break;
        }
      } catch (error) {
        console.error('Error handling WebRTC signal:', error);
      }
    };

    socket.addEventListener('message', handleMessage);
    return () => socket.removeEventListener('message', handleMessage);
  }, [socket, participantId, room, handleOffer, handleAnswer, handleIceCandidate, sendSignal]);

  // Cleanup on unmount
  useEffect(() => {
    return () => cleanup();
  }, [cleanup]);

  if (!room?.settings.allowVoice) {
    return null;
  }

  const otherParticipants = room.participants.filter((p) => p.id !== participantId);
  const connectedPeerIds = Array.from(peers.keys());
  const unconnectedParticipants = otherParticipants.filter(
    (p) => !connectedPeerIds.includes(p.id)
  );

  const handleStartCall = async () => {
    if (!localStream) {
      const success = await initializeLocalAudio();
      if (!success) return;
    }

    // Start calls with all other participants
    for (const participant of unconnectedParticipants) {
      await startCall(participant.id, participant.displayName, sendSignal);
    }
  };

  return (
    <div className="card">
      <h3 className="font-medium mb-3 flex items-center gap-2">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="currentColor"
          className="w-5 h-5"
        >
          <path d="M8.25 4.5a3.75 3.75 0 117.5 0v8.25a3.75 3.75 0 11-7.5 0V4.5z" />
          <path d="M6 10.5a.75.75 0 01.75.75v1.5a5.25 5.25 0 1010.5 0v-1.5a.75.75 0 011.5 0v1.5a6.751 6.751 0 01-6 6.709v2.291h3a.75.75 0 010 1.5h-7.5a.75.75 0 010-1.5h3v-2.291a6.751 6.751 0 01-6-6.709v-1.5A.75.75 0 016 10.5z" />
        </svg>
        Voice Chat
      </h3>

      {error && (
        <div className="mb-3 p-2 bg-red-500/10 border border-red-500/30 rounded text-sm text-red-400">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {/* Call status */}
        <div className="flex items-center gap-2 text-sm">
          <div
            className={`connection-dot ${
              isCallActive ? 'excellent' : isConnecting ? 'fair' : 'poor'
            }`}
          />
          <span className="text-muted-foreground">
            {isCallActive
              ? `In call (${peers.size} peer${peers.size !== 1 ? 's' : ''})`
              : isConnecting
                ? 'Connecting...'
                : 'Not in call'}
          </span>
        </div>

        {/* Connected peers list */}
        {peers.size > 0 && (
          <div className="text-xs text-muted-foreground">
            Connected to:{' '}
            {Array.from(peers.values())
              .map((p) => p.displayName)
              .join(', ')}
          </div>
        )}

        {/* Control buttons */}
        <div className="flex items-center gap-2">
          {!isCallActive && !isConnecting ? (
            <button
              onClick={handleStartCall}
              disabled={otherParticipants.length === 0}
              className="btn btn-primary flex items-center gap-2"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="w-4 h-4"
              >
                <path
                  fillRule="evenodd"
                  d="M1.5 4.5a3 3 0 013-3h1.372c.86 0 1.61.586 1.819 1.42l1.105 4.423a1.875 1.875 0 01-.694 1.955l-1.293.97c-.135.101-.164.249-.126.352a11.285 11.285 0 006.697 6.697c.103.038.25.009.352-.126l.97-1.293a1.875 1.875 0 011.955-.694l4.423 1.105c.834.209 1.42.959 1.42 1.82V19.5a3 3 0 01-3 3h-2.25C8.552 22.5 1.5 15.448 1.5 6.75V4.5z"
                  clipRule="evenodd"
                />
              </svg>
              {otherParticipants.length === 0 ? 'Waiting for others' : 'Start Voice Call'}
            </button>
          ) : (
            <>
              <button
                onClick={toggleMute}
                className={`btn ${isMuted ? 'btn-secondary' : 'btn-primary'}`}
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="w-5 h-5"
                  >
                    <path d="M3.53 2.47a.75.75 0 00-1.06 1.06l18 18a.75.75 0 101.06-1.06l-18-18zM20.57 16.476c.223-.82.33-1.684.33-2.576v-1.5a.75.75 0 00-1.5 0v1.5c0 .634-.069 1.251-.2 1.846l1.37 1.73zM4.5 12.75v1.5a6.751 6.751 0 006 6.709v2.291H7.5a.75.75 0 000 1.5h9a.75.75 0 000-1.5h-3v-2.291a6.745 6.745 0 003.938-2.218l-1.11-1.4a5.25 5.25 0 01-8.828-3.841v-1.5a.75.75 0 00-1.5 0z" />
                    <path d="M9.195 4.008A3.75 3.75 0 0115.75 4.5v4.269l-7.555 9.525A5.218 5.218 0 016 12.75v-1.5A.75.75 0 007.5 10.5v-.25a5.24 5.24 0 01.245-1.59l1.45-4.652z" />
                  </svg>
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                    className="w-5 h-5"
                  >
                    <path d="M8.25 4.5a3.75 3.75 0 117.5 0v8.25a3.75 3.75 0 11-7.5 0V4.5z" />
                    <path d="M6 10.5a.75.75 0 01.75.75v1.5a5.25 5.25 0 1010.5 0v-1.5a.75.75 0 011.5 0v1.5a6.751 6.751 0 01-6 6.709v2.291h3a.75.75 0 010 1.5h-7.5a.75.75 0 010-1.5h3v-2.291a6.751 6.751 0 01-6-6.709v-1.5A.75.75 0 016 10.5z" />
                  </svg>
                )}
              </button>

              <button
                onClick={endCall}
                className="btn btn-secondary text-red-400 hover:text-red-300"
                title="End Call"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="w-5 h-5"
                >
                  <path
                    fillRule="evenodd"
                    d="M1.5 4.5a3 3 0 013-3h1.372c.86 0 1.61.586 1.819 1.42l1.105 4.423a1.875 1.875 0 01-.694 1.955l-1.293.97c-.135.101-.164.249-.126.352a11.285 11.285 0 006.697 6.697c.103.038.25.009.352-.126l.97-1.293a1.875 1.875 0 011.955-.694l4.423 1.105c.834.209 1.42.959 1.42 1.82V19.5a3 3 0 01-3 3h-2.25C8.552 22.5 1.5 15.448 1.5 6.75V4.5z"
                    clipRule="evenodd"
                  />
                  <path
                    fillRule="evenodd"
                    d="M16.72 7.72a.75.75 0 011.06 0l3.75 3.75a.75.75 0 010 1.06l-3.75 3.75a.75.75 0 11-1.06-1.06l2.47-2.47H13.5a.75.75 0 010-1.5h5.69l-2.47-2.47a.75.75 0 010-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
            </>
          )}
        </div>

        {/* Instructions */}
        {!isCallActive && otherParticipants.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Click "Start Voice Call" to talk with {otherParticipants.length} other participant
            {otherParticipants.length !== 1 ? 's' : ''}.
          </p>
        )}
      </div>
    </div>
  );
}
