import { useEffect } from 'react';
import { useSessionStore } from './stores/sessionStore';
import { JoinRoom } from './modules/remote-pair-eyes/JoinRoom';
import { StreamViewer } from './modules/remote-pair-eyes/StreamViewer';

function App() {
  const { room, connect } = useSessionStore();

  useEffect(() => {
    // Connect WebSocket on mount
    connect();
  }, [connect]);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-primary-500 flex items-center justify-center">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="w-5 h-5"
              >
                <path d="M12 15a3 3 0 100-6 3 3 0 000 6z" />
                <path
                  fillRule="evenodd"
                  d="M1.323 11.447C2.811 6.976 7.028 3.75 12 3.75c4.972 0 9.189 3.226 10.677 7.697.057.168.057.35 0 .518C21.189 16.524 16.972 19.75 12 19.75c-4.972 0-9.189-3.226-10.677-7.697a1.028 1.028 0 010-.518zM12 16.5a4.5 4.5 0 110-9 4.5 4.5 0 010 9z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
            <div>
              <h1 className="text-lg font-semibold">Remote Pair-Eyes</h1>
              <p className="text-xs text-muted-foreground">
                Meta Glasses Companion
              </p>
            </div>
          </div>
          <ConnectionStatus />
        </div>
      </header>

      <main className="container mx-auto px-6 py-8 max-w-6xl">
        {room ? <StreamViewer /> : <JoinRoom />}
      </main>
    </div>
  );
}

function ConnectionStatus() {
  const { isConnected, isConnecting } = useSessionStore();

  return (
    <div className="flex items-center gap-2">
      <div
        className={`connection-dot ${isConnected ? 'excellent' : isConnecting ? 'fair' : 'poor'}`}
      />
      <span className="text-sm text-muted-foreground">
        {isConnected ? 'Connected' : isConnecting ? 'Connecting...' : 'Disconnected'}
      </span>
    </div>
  );
}

export default App;
