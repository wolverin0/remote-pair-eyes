import { useState } from 'react';
import { useSessionStore } from '../../stores/sessionStore';
import type { ParticipantRole } from '@meta-glasses/shared';

export function JoinRoom() {
  const { joinRoom, createRoom, isConnected } = useSessionStore();

  const [mode, setMode] = useState<'join' | 'create'>('join');
  const [roomId] = useState(''); // Room ID is optional - access code is primary
  const [accessCode, setAccessCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roomName, setRoomName] = useState('');
  const [role, setRole] = useState<ParticipantRole>('expert');

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;

    if (mode === 'join') {
      // Only access code is required - roomId is optional
      if (!accessCode.trim()) return;
      joinRoom(roomId.trim() || undefined, accessCode.trim(), displayName.trim(), role);
    } else {
      if (!roomName.trim()) return;
      createRoom(roomName.trim());
      // TODO: Auto-join after creation
    }
  };

  return (
    <div className="max-w-md mx-auto">
      <div className="card">
        <div className="flex gap-2 mb-6">
          <button
            type="button"
            className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-colors ${
              mode === 'join'
                ? 'bg-primary-500 text-white'
                : 'bg-surface-hover text-muted-foreground'
            }`}
            onClick={() => setMode('join')}
          >
            Join Room
          </button>
          <button
            type="button"
            className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-colors ${
              mode === 'create'
                ? 'bg-primary-500 text-white'
                : 'bg-surface-hover text-muted-foreground'
            }`}
            onClick={() => setMode('create')}
          >
            Create Room
          </button>
        </div>

        <form onSubmit={handleJoin} className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-2">
              Your Name
            </label>
            <input
              type="text"
              className="input"
              placeholder="Enter your display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          {mode === 'join' ? (
            <>
              <div>
                <label className="block text-sm font-medium mb-2">
                  Access Code
                </label>
                <input
                  type="text"
                  className="input font-mono tracking-wider text-center text-2xl"
                  placeholder="ABC123"
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value.toUpperCase())}
                  maxLength={6}
                  required
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Enter the 6-character code from the glasses app
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  Join As
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={`flex-1 py-2 px-4 rounded-lg text-sm border transition-colors ${
                      role === 'expert'
                        ? 'border-primary-500 bg-primary-500/10 text-primary-400'
                        : 'border-border hover:border-border/80'
                    }`}
                    onClick={() => setRole('expert')}
                  >
                    Expert
                    <span className="block text-xs text-muted-foreground mt-1">
                      Can annotate & voice
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`flex-1 py-2 px-4 rounded-lg text-sm border transition-colors ${
                      role === 'viewer'
                        ? 'border-primary-500 bg-primary-500/10 text-primary-400'
                        : 'border-border hover:border-border/80'
                    }`}
                    onClick={() => setRole('viewer')}
                  >
                    Viewer
                    <span className="block text-xs text-muted-foreground mt-1">
                      Watch only
                    </span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div>
              <label className="block text-sm font-medium mb-2">
                Room Name
              </label>
              <input
                type="text"
                className="input"
                placeholder="Give your room a name"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                required
              />
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary w-full"
            disabled={!isConnected}
          >
            {!isConnected
              ? 'Connecting...'
              : mode === 'join'
                ? 'Join Room'
                : 'Create Room'}
          </button>
        </form>
      </div>

      <p className="text-center text-sm text-muted-foreground mt-6">
        Share the room link with others to let them view your glasses feed.
      </p>
    </div>
  );
}
