import { useRef, useState, useCallback, useEffect } from 'react';
import { useSessionStore } from '../../stores/sessionStore';
import type { Annotation, AnnotationTool, Point } from '@meta-glasses/shared';
import { generateUUID } from '../../utils/uuid';

const COLORS = [
  '#ef4444', // red
  '#f97316', // orange
  '#eab308', // yellow
  '#22c55e', // green
  '#0ea5e9', // blue
  '#8b5cf6', // purple
  '#ffffff', // white
];

export function AnnotationCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { annotations, sendAnnotation, clearAnnotations, room, participantId, frameDimensions } = useSessionStore();

  const [tool, setTool] = useState<AnnotationTool>('freehand');
  const [color, setColor] = useState(COLORS[4]); // blue default
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [isDrawing, setIsDrawing] = useState(false);
  const [currentPoints, setCurrentPoints] = useState<Point[]>([]);
  const [startPoint, setStartPoint] = useState<Point | null>(null);
  const [durationMode, setDurationMode] = useState<'permanent' | 'pointer' | 'fade'>('fade');

  // Duration values for each mode
  const getDuration = () => {
    switch (durationMode) {
      case 'permanent': return undefined;
      case 'pointer': return 1500;  // 1.5 seconds
      case 'fade': return 5000;     // 5 seconds
    }
  };

  // Check if current user can annotate
  const currentParticipant = room?.participants.find(
    (p) => p.id === participantId
  );
  const canAnnotate = currentParticipant?.role === 'expert';

  // Get canvas-relative coordinates accounting for object-fit: contain letterboxing
  const getCanvasPoint = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>): Point => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };

      const rect = canvas.getBoundingClientRect();

      // Calculate how object-fit: contain scales and positions the content
      const canvasAspect = canvas.width / canvas.height;
      const rectAspect = rect.width / rect.height;

      let renderWidth, renderHeight, offsetX, offsetY;

      if (canvasAspect > rectAspect) {
        // Canvas is wider than container - letterboxing on top/bottom
        renderWidth = rect.width;
        renderHeight = rect.width / canvasAspect;
        offsetX = 0;
        offsetY = (rect.height - renderHeight) / 2;
      } else {
        // Canvas is taller than container - letterboxing on left/right
        renderHeight = rect.height;
        renderWidth = rect.height * canvasAspect;
        offsetX = (rect.width - renderWidth) / 2;
        offsetY = 0;
      }

      // Convert click position to canvas coordinates
      const clickX = e.clientX - rect.left - offsetX;
      const clickY = e.clientY - rect.top - offsetY;

      // Scale to canvas pixel coordinates
      const x = (clickX / renderWidth) * canvas.width;
      const y = (clickY / renderHeight) * canvas.height;

      return { x, y };
    },
    []
  );

  // Draw all annotations
  const drawAnnotations = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = canvas;

    // Clear canvas
    ctx.clearRect(0, 0, width, height);

    // Draw existing annotations (normalized 0-1 coords need scaling)
    annotations.forEach((annotation) => {
      drawAnnotation(ctx, annotation, width, height, true);
    });

    // Draw current drawing (pixel coords, no scaling needed)
    if (isDrawing && currentPoints.length > 0) {
      const tempAnnotation: Annotation = {
        id: 'temp',
        tool,
        points: currentPoints,
        color,
        strokeWidth,
        createdAt: Date.now(),
      };
      drawAnnotation(ctx, tempAnnotation, width, height, false);
    }
  }, [annotations, isDrawing, currentPoints, tool, color, strokeWidth]);

  useEffect(() => {
    drawAnnotations();
  }, [drawAnnotations]);

  // Resize canvas to match video frame dimensions (not parent container)
  // This ensures annotations align correctly with the video content
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const updateCanvasSize = () => {
      // Use frame dimensions if available, fallback to parent size
      if (frameDimensions) {
        canvas.width = frameDimensions.width;
        canvas.height = frameDimensions.height;
      } else {
        const parent = canvas.parentElement;
        if (parent) {
          canvas.width = parent.clientWidth;
          canvas.height = parent.clientHeight;
        }
      }
      drawAnnotations();
    };

    // Initial update
    updateCanvasSize();

    // Update on parent resize (for CSS scaling)
    const resizeObserver = new ResizeObserver(updateCanvasSize);
    if (canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement);
    }

    return () => resizeObserver.disconnect();
  }, [drawAnnotations, frameDimensions]);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canAnnotate) return;

    const point = getCanvasPoint(e);
    setIsDrawing(true);
    setStartPoint(point);
    setCurrentPoints([point]);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing || !canAnnotate) return;

    const point = getCanvasPoint(e);

    if (tool === 'freehand') {
      setCurrentPoints((prev) => [...prev, point]);
    } else {
      // For shapes, just update the end point
      setCurrentPoints([startPoint!, point]);
    }
  };

  const handleMouseUp = () => {
    if (!isDrawing || !canAnnotate) return;

    // Create and send annotation with normalized coordinates (0-1)
    if (currentPoints.length >= 2) {
      const canvas = canvasRef.current;
      const normalizedPoints = canvas ? currentPoints.map(p => ({
        x: p.x / canvas.width,
        y: p.y / canvas.height,
      })) : currentPoints;

      const annotation: Annotation = {
        id: generateUUID(),
        tool,
        points: normalizedPoints,
        color,
        strokeWidth,
        createdAt: Date.now(),
        duration: getDuration(),
      };
      sendAnnotation(annotation);
    }

    setIsDrawing(false);
    setCurrentPoints([]);
    setStartPoint(null);
  };

  if (!canAnnotate) {
    return (
      <canvas
        ref={canvasRef}
        className="annotation-canvas"
        style={{ cursor: 'default', pointerEvents: 'none' }}
      />
    );
  }

  return (
    <>
      <canvas
        ref={canvasRef}
        className="annotation-canvas"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      />

      {/* Annotation toolbar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-surface/90 backdrop-blur rounded-lg p-2 border border-border">
        {/* Tools */}
        <div className="flex gap-1">
          {(['freehand', 'arrow', 'circle', 'rectangle'] as AnnotationTool[]).map(
            (t) => (
              <button
                key={t}
                className={`p-2 rounded-lg transition-colors ${
                  tool === t
                    ? 'bg-primary-500 text-white'
                    : 'hover:bg-surface-hover'
                }`}
                onClick={() => setTool(t)}
                title={t.charAt(0).toUpperCase() + t.slice(1)}
              >
                <ToolIcon tool={t} />
              </button>
            )
          )}
        </div>

        <div className="w-px h-6 bg-border" />

        {/* Colors */}
        <div className="flex gap-1">
          {COLORS.map((c) => (
            <button
              key={c}
              className={`w-6 h-6 rounded-full border-2 transition-colors ${
                color === c ? 'border-white' : 'border-transparent'
              }`}
              style={{ backgroundColor: c }}
              onClick={() => setColor(c)}
            />
          ))}
        </div>

        <div className="w-px h-6 bg-border" />

        {/* Stroke width */}
        <input
          type="range"
          min="1"
          max="10"
          value={strokeWidth}
          onChange={(e) => setStrokeWidth(Number(e.target.value))}
          className="w-20 accent-primary-500"
        />

        <div className="w-px h-6 bg-border" />

        {/* Clear button */}
        <button
          onClick={clearAnnotations}
          className="p-2 rounded-lg transition-colors hover:bg-red-500/20 text-red-400"
          title="Clear all annotations"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="w-4 h-4"
          >
            <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
          </svg>
        </button>

        <div className="w-px h-6 bg-border" />

        {/* Duration mode selector */}
        <div className="flex gap-1">
          <button
            className={`px-2 py-1 text-xs rounded-lg transition-colors ${
              durationMode === 'permanent'
                ? 'bg-primary-500 text-white'
                : 'hover:bg-surface-hover'
            }`}
            onClick={() => setDurationMode('permanent')}
            title="Permanent - stays until cleared"
          >
            Pin
          </button>
          <button
            className={`px-2 py-1 text-xs rounded-lg transition-colors ${
              durationMode === 'pointer'
                ? 'bg-primary-500 text-white'
                : 'hover:bg-surface-hover'
            }`}
            onClick={() => setDurationMode('pointer')}
            title="Pointer - brief highlight (1.5s)"
          >
            Point
          </button>
          <button
            className={`px-2 py-1 text-xs rounded-lg transition-colors ${
              durationMode === 'fade'
                ? 'bg-primary-500 text-white'
                : 'hover:bg-surface-hover'
            }`}
            onClick={() => setDurationMode('fade')}
            title="Fade - disappears after 5s"
          >
            Fade
          </button>
        </div>
      </div>
    </>
  );
}

function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: Annotation,
  canvasWidth: number,
  canvasHeight: number,
  isNormalized: boolean = true  // true for stored annotations (0-1), false for temp while drawing
) {
  ctx.strokeStyle = annotation.color;
  ctx.lineWidth = annotation.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const { points, tool } = annotation;
  if (points.length < 2) return;

  // Scale normalized coords (0-1) to canvas pixels, or use as-is for temp drawings
  const scaledPoints = isNormalized
    ? points.map(p => ({ x: p.x * canvasWidth, y: p.y * canvasHeight }))
    : points;

  ctx.beginPath();

  switch (tool) {
    case 'freehand':
      ctx.moveTo(scaledPoints[0].x, scaledPoints[0].y);
      scaledPoints.forEach((point) => ctx.lineTo(point.x, point.y));
      break;

    case 'arrow':
      drawArrow(ctx, scaledPoints[0], scaledPoints[scaledPoints.length - 1]);
      break;

    case 'circle':
      const radius = Math.hypot(
        scaledPoints[1].x - scaledPoints[0].x,
        scaledPoints[1].y - scaledPoints[0].y
      );
      ctx.arc(scaledPoints[0].x, scaledPoints[0].y, radius, 0, Math.PI * 2);
      break;

    case 'rectangle':
      const width = scaledPoints[1].x - scaledPoints[0].x;
      const height = scaledPoints[1].y - scaledPoints[0].y;
      ctx.rect(scaledPoints[0].x, scaledPoints[0].y, width, height);
      break;
  }

  ctx.stroke();
}

function drawArrow(ctx: CanvasRenderingContext2D, from: Point, to: Point) {
  const headLength = 15;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = Math.atan2(dy, dx);

  // Line
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);

  // Arrowhead
  ctx.lineTo(
    to.x - headLength * Math.cos(angle - Math.PI / 6),
    to.y - headLength * Math.sin(angle - Math.PI / 6)
  );
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(
    to.x - headLength * Math.cos(angle + Math.PI / 6),
    to.y - headLength * Math.sin(angle + Math.PI / 6)
  );
}

function ToolIcon({ tool }: { tool: AnnotationTool }) {
  switch (tool) {
    case 'freehand':
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="w-4 h-4"
        >
          <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
        </svg>
      );
    case 'arrow':
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="w-4 h-4"
        >
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
      );
    case 'circle':
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="w-4 h-4"
        >
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
    case 'rectangle':
      return (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="w-4 h-4"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
        </svg>
      );
    default:
      return null;
  }
}
