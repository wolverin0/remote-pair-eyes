import { useEffect, useRef, useState } from 'react';
import { useSessionStore } from '../../stores/sessionStore';
import { useEncryptionStore } from '../../stores/encryptionStore';
import { AnnotationCanvas } from './AnnotationCanvas';
import { AudioControls } from './AudioControls';

export function StreamViewer() {
  const { room, currentFrame, frameNumber, leaveRoom, setFrameDimensions } = useSessionStore();
  const { sharedKeys } = useEncryptionStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fps, setFps] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const frameTimestamps = useRef<number[]>([]);
  const videoContainerRef = useRef<HTMLDivElement>(null);

  // Calculate FPS
  useEffect(() => {
    if (frameNumber > 0) {
      const now = Date.now();
      frameTimestamps.current.push(now);
      // Keep only last 30 timestamps
      if (frameTimestamps.current.length > 30) {
        frameTimestamps.current.shift();
      }
      // Calculate FPS from timestamps
      if (frameTimestamps.current.length > 1) {
        const duration = now - frameTimestamps.current[0];
        const frames = frameTimestamps.current.length - 1;
        const calculatedFps = Math.round((frames / duration) * 1000);
        setFps(calculatedFps);
      }
    }
  }, [frameNumber]);

  // Draw video frame
  useEffect(() => {
    if (!currentFrame || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      // Set canvas size to match image
      if (canvas.width !== img.width || canvas.height !== img.height) {
        canvas.width = img.width;
        canvas.height = img.height;
        // Store frame dimensions for annotation canvas to use
        setFrameDimensions(img.width, img.height);
      }
      ctx.drawImage(img, 0, 0);
    };
    img.src = `data:image/jpeg;base64,${currentFrame}`;
  }, [currentFrame, setFrameDimensions]);

  // Fullscreen toggle
  const toggleFullscreen = () => {
    if (!videoContainerRef.current) return;
    if (!document.fullscreenElement) {
      videoContainerRef.current.requestFullscreen();
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  // Listen for fullscreen changes
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const hasSharedKeys = sharedKeys.size > 0;

  if (!room) return null;

  const wearer = room.participants.find((p) => p.role === 'wearer');
  const experts = room.participants.filter((p) => p.role === 'expert');
  const viewers = room.participants.filter((p) => p.role === 'viewer');

  return (
    <div className="space-y-6">
      {/* Room info header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold">{room.name}</h2>
          <p className="text-sm text-muted-foreground">
            {room.participants.length} participant
            {room.participants.length !== 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <span>Frame: {frameNumber}</span>
            <span>{fps > 0 ? `${fps} FPS` : '-- FPS'}</span>
            <span className={`flex items-center gap-1 ${hasSharedKeys ? 'text-green-500' : 'text-yellow-500'}`}>
              {hasSharedKeys ? (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                    <path fillRule="evenodd" d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z" clipRule="evenodd" />
                  </svg>
                  Encrypted
                </>
              ) : (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
                    <path fillRule="evenodd" d="M14.5 1A4.5 4.5 0 0010 5.5V9H3a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-1V5.5a3 3 0 116 0v2.75a.75.75 0 001.5 0V5.5A4.5 4.5 0 0014.5 1z" clipRule="evenodd" />
                  </svg>
                  Unencrypted
                </>
              )}
            </span>
          </div>
          <button onClick={leaveRoom} className="btn btn-secondary">
            Leave Room
          </button>
        </div>
      </div>

      {/* Main content */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Video feed */}
        <div className="lg:col-span-3">
          <div ref={videoContainerRef} className="video-container group">
            {currentFrame ? (
              <>
                <canvas ref={canvasRef} className="video-canvas" />
                <AnnotationCanvas />
                {/* Fullscreen button - appears on hover */}
                <button
                  onClick={toggleFullscreen}
                  className="absolute top-3 right-3 p-2 bg-black/50 hover:bg-black/70 rounded-lg text-white opacity-0 group-hover:opacity-100 transition-opacity"
                  title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                >
                  {isFullscreen ? (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
                      <path fillRule="evenodd" d="M3.28 2.22a.75.75 0 00-1.06 1.06L5.44 6.5H2.75a.75.75 0 000 1.5h5a.75.75 0 00.75-.75v-5a.75.75 0 00-1.5 0v2.69L3.28 2.22zM13.5 2.75a.75.75 0 00-1.5 0v5c0 .414.336.75.75.75h5a.75.75 0 000-1.5h-2.69l3.22-3.22a.75.75 0 00-1.06-1.06l-3.22 3.22V2.75zM2.75 12a.75.75 0 000 1.5h2.69l-3.22 3.22a.75.75 0 101.06 1.06l3.22-3.22v2.69a.75.75 0 001.5 0v-5a.75.75 0 00-.75-.75h-5zM12 13.5a.75.75 0 01.75-.75h5a.75.75 0 010 1.5h-2.69l3.22 3.22a.75.75 0 11-1.06 1.06l-3.22-3.22v2.69a.75.75 0 01-1.5 0v-5z" clipRule="evenodd" />
                    </svg>
                  ) : (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5">
                      <path d="M13.28 7.78l3.22-3.22v2.69a.75.75 0 001.5 0v-5a.75.75 0 00-.75-.75h-5a.75.75 0 000 1.5h2.69l-3.22 3.22a.75.75 0 001.06 1.06zM2 17.25v-5a.75.75 0 011.5 0v2.69l3.22-3.22a.75.75 0 011.06 1.06L4.56 15.5h2.69a.75.75 0 010 1.5h-5a.75.75 0 01-.75-.75zM12.28 13.72a.75.75 0 101.06-1.06l-3.22 3.22h2.69a.75.75 0 010 1.5h-5a.75.75 0 01-.75-.75v-5a.75.75 0 011.5 0v2.69l3.22-3.22a.75.75 0 011.5 0z" />
                    </svg>
                  )}
                </button>
                {/* Stream stats overlay */}
                <div className="absolute bottom-3 left-3 bg-black/50 px-2 py-1 rounded text-xs text-white">
                  {fps} FPS | Frame #{frameNumber}
                </div>
              </>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="text-center">
                  <div className="w-16 h-16 border-4 border-primary-500 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
                  <p className="text-muted-foreground">
                    {wearer
                      ? 'Waiting for video stream...'
                      : 'Waiting for wearer to connect...'}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          {/* Participants */}
          <div className="card">
            <h3 className="font-medium mb-3">Participants</h3>

            {wearer && (
              <div className="mb-3">
                <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                  Wearer
                </div>
                <ParticipantBadge participant={wearer} />
              </div>
            )}

            {experts.length > 0 && (
              <div className="mb-3">
                <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                  Experts ({experts.length})
                </div>
                <div className="space-y-2">
                  {experts.map((p) => (
                    <ParticipantBadge key={p.id} participant={p} />
                  ))}
                </div>
              </div>
            )}

            {viewers.length > 0 && (
              <div>
                <div className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                  Viewers ({viewers.length})
                </div>
                <div className="space-y-2">
                  {viewers.map((p) => (
                    <ParticipantBadge key={p.id} participant={p} />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Room Info */}
          <div className="card">
            <h3 className="font-medium mb-3">Room Info</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Code:</span>
                <span className="font-mono">{room.accessCode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Voice:</span>
                <span>{room.settings.allowVoice ? 'Enabled' : 'Disabled'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Annotations:</span>
                <span>
                  {room.settings.allowAnnotations ? 'Enabled' : 'Disabled'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-muted-foreground">Encryption:</span>
                <span className={`flex items-center gap-1 ${hasSharedKeys ? 'text-green-500' : 'text-yellow-500'}`}>
                  {hasSharedKeys ? (
                    <>
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5">
                        <path fillRule="evenodd" d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z" clipRule="evenodd" />
                      </svg>
                      E2E Active
                    </>
                  ) : (
                    <>
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5">
                        <path fillRule="evenodd" d="M14.5 1A4.5 4.5 0 0010 5.5V9H3a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-1V5.5a3 3 0 116 0v2.75a.75.75 0 001.5 0V5.5A4.5 4.5 0 0014.5 1z" clipRule="evenodd" />
                      </svg>
                      Waiting for keys
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Voice Chat Controls */}
          <AudioControls />
        </div>
      </div>
    </div>
  );
}

interface ParticipantBadgeProps {
  participant: {
    id: string;
    displayName: string;
    status: string;
    role: string;
  };
}

function ParticipantBadge({ participant }: ParticipantBadgeProps) {
  return (
    <div className="flex items-center gap-2">
      <div
        className={`connection-dot ${
          participant.status === 'connected' ? 'excellent' : 'poor'
        }`}
      />
      <span className="text-sm truncate">{participant.displayName}</span>
    </div>
  );
}
