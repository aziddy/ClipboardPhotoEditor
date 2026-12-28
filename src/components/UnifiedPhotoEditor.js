import React, {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Flex,
  Grid,
  HStack,
  IconButton,
  Input,
  Progress,
  Slider,
  SliderFilledTrack,
  SliderThumb,
  SliderTrack,
  Text,
  Textarea,
  Tooltip,
  VStack,
  useBreakpointValue,
  useColorMode,
  useToast,
} from '@chakra-ui/react';
import {
  Aperture,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Brush,
  Check,
  Copy,
  Crop,
  Eraser,
  Eye,
  EyeOff,
  GripVertical,
  Hand,
  ImageIcon,
  ImagePlus,
  Info,
  Link2,
  Maximize2,
  Moon,
  MousePointer2,
  Plus,
  RectangleHorizontal,
  Redo2,
  RotateCcw,
  ScanText,
  Slash,
  Sun,
  Trash2,
  Type,
  Undo2,
  Unlink2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useImageExportControls } from '../utils/useImageExportControls';
import { createRasterClient } from '../utils/rasterClient';
import { createLiveDrawing } from '../utils/liveDrawing';
import { ShapePreview, ShapeProperties } from './ShapeEditing';
import { hasShapeExtent, isShape, isShapeLayer, reshapeLayer, shapeHandles, SHAPES, updateShapeLayer } from '../utils/drawingShapes';
import { importRasterBlob } from '../utils/rasterImport';
import { getEditorViewport } from '../utils/editorViewport';
import { useBrowserOcr } from '../utils/useBrowserOcr';
import { isTextLayer, textSignature } from '../utils/textLayers';
import { findTextAtPoint, useTextEditing } from '../utils/useTextEditing';
import { InlineTextEditor, TextControls } from './TextEditing';
import {
  ChromeIconButton,
  ColorSwatchInput,
  MenuBar,
  OptionsDivider,
  OptionsLabel,
  Panel,
  ToolButton,
  checkerboard,
} from './EditorChrome';
import {
  MAX_DIMENSION,
  applyLayerTransform,
  clamp,
  clampDimension,
  cloneLayer,
  createDefaultTransformDraft,
  createEmptyDocument,
  createLayerId,
  createRasterLayer,
  multiplyTransforms,
  invertTransform,
  transformPoint,
  cropFromEdges,
  editorReducer,
  findLayerAtPoint,
  getActiveLayer,
  getDraftRotation,
  getDraftScaleX,
  getDraftScaleY,
  getLayerDocumentBounds,
  getLayerGroupBounds,
  getLocalPoint,
  getTransformedGeometry,
  hasDocument,
  hasTransform,
  normalizeRotation,
  resizeDocument,
  rotateLocalPoint,
  toDegrees,
  translateLayer,
  updateLayer,
} from '../utils/editorLayers';

const MIN_DIMENSION = 1;
const DEFAULT_BRUSH_COLOR = '#ff2b2b';
const DEFAULT_BRUSH_SIZE = 8;
const MAX_BRUSH_SIZE = 80;
const LAYER_DRAG_TYPE = 'application/x-clipboard-photo-layer';
const VIEW_ZOOM_MIN = 25;
const VIEW_ZOOM_MAX = 400;
const VIEW_ZOOM_STEP = 25;
const VIEW_ZOOM_DEFAULT = 100;

const TOOLS = {
  ...SHAPES,
  MOVE: 'move',
  BRUSH: 'brush',
  ERASER: 'eraser',
  CROP: 'crop',
  RESIZE: 'resize',
  PAN: 'pan',
  TEXT: 'text',
};

// Tool strip order follows Photoshop; aria-labels stay the bare tool names.
const TOOLBAR_TOOLS = [
  { tool: TOOLS.MOVE, icon: MousePointer2, label: 'Move' },
  { tool: TOOLS.CROP, icon: Crop, label: 'Crop' },
  { tool: TOOLS.RESIZE, icon: Maximize2, label: 'Resize' },
  { tool: TOOLS.BRUSH, icon: Brush, label: 'Brush' },
  { tool: TOOLS.ERASER, icon: Eraser, label: 'Eraser' },
  { tool: TOOLS.TEXT, icon: Type, label: 'Text' },
  { tool: TOOLS.PAN, icon: Hand, label: 'Pan' },
  { tool: TOOLS.ARROW, icon: ArrowUpRight, label: 'Arrow' },
  { tool: TOOLS.LINE, icon: Slash, label: 'Line' },
  { tool: TOOLS.RECTANGLE, icon: RectangleHorizontal, label: 'Rectangle' },
];

const isDrawingTool = (tool) => tool === TOOLS.BRUSH || tool === TOOLS.ERASER || isShape(tool);

const isPaintTool = (tool, paintShapes) => isDrawingTool(tool) && (!isShape(tool) || paintShapes);
const shapeTool = (shape) => TOOLBAR_TOOLS.find(({ tool }) => tool === shape.type);

const SHAPE_HINTS = {
  [TOOLS.ARROW]: 'Drag from the tail to where the arrow should point.',
  [TOOLS.LINE]: 'Drag between the two ends of the line.',
  [TOOLS.RECTANGLE]: 'Drag from one corner to the opposite corner.',
};

// Number keys follow the toolbar order top to bottom, ending with 0.
const TOOL_SHORTCUTS = {
  ...Object.fromEntries(TOOLBAR_TOOLS.map(({ tool }, index) => [(index + 1) % 10, tool])),
  m: TOOLS.MOVE,
  h: TOOLS.PAN,
  b: TOOLS.BRUSH,
  t: TOOLS.TEXT,
  c: TOOLS.CROP,
  r: TOOLS.RESIZE,
};

// Advertise the number for shape tools, which have no letter shortcut.
const TOOL_SHORTCUT_KEYS = Object.entries(TOOL_SHORTCUTS)
  .filter(([key, tool]) => !/\d/.test(key) || isShape(tool))
  .reduce((keysByTool, [key, tool]) => ({
    ...keysByTool, [tool]: [...(keysByTool[tool] || []), key.toUpperCase()],
  }), {});

const SHORTCUT_TOOLTIP_MS = 1000;

const PANEL_ITEMS = [
  { id: 'properties', label: 'Properties' },
  { id: 'layers', label: 'Layers' },
  { id: 'ocr', label: 'Text Recognition' },
  { id: 'export', label: 'Export' },
];

const TRANSFORM_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const SELECTION_COLOR = '#2680eb';

const createDefaultViewOffset = () => ({ x: 0, y: 0 });

const areViewOffsetsEqual = (first, second) => (
  first.x === second.x && first.y === second.y
);

const createDefaultCrop = (doc) => {
  const insetX = Math.max(1, Math.round(doc.width * 0.1));
  const insetY = Math.max(1, Math.round(doc.height * 0.1));
  const width = Math.max(1, doc.width - insetX * 2);
  const height = Math.max(1, doc.height - insetY * 2);

  return {
    x: insetX,
    y: insetY,
    width,
    height,
  };
};

const getCropHitMode = (crop, point, tolerance) => {
  if (!crop) return 'create';

  const left = crop.x;
  const right = crop.x + crop.width;
  const top = crop.y;
  const bottom = crop.y + crop.height;
  const nearLeft = Math.abs(point.x - left) <= tolerance;
  const nearRight = Math.abs(point.x - right) <= tolerance;
  const nearTop = Math.abs(point.y - top) <= tolerance;
  const nearBottom = Math.abs(point.y - bottom) <= tolerance;
  const inside = point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;

  if (nearLeft && nearTop) return 'nw';
  if (nearRight && nearTop) return 'ne';
  if (nearLeft && nearBottom) return 'sw';
  if (nearRight && nearBottom) return 'se';
  if (nearLeft && inside) return 'w';
  if (nearRight && inside) return 'e';
  if (nearTop && inside) return 'n';
  if (nearBottom && inside) return 's';
  if (inside) return 'move';
  return 'create';
};

const moveCrop = (originCrop, dx, dy, doc) => {
  const x = clamp(originCrop.x + dx, 0, Math.max(0, doc.width - originCrop.width));
  const y = clamp(originCrop.y + dy, 0, Math.max(0, doc.height - originCrop.height));
  return {
    ...originCrop,
    x: Math.round(x),
    y: Math.round(y),
  };
};

const resizeCrop = (originCrop, mode, dx, dy, doc) => {
  let left = originCrop.x;
  let right = originCrop.x + originCrop.width;
  let top = originCrop.y;
  let bottom = originCrop.y + originCrop.height;

  if (mode.includes('w')) left += dx;
  if (mode.includes('e')) right += dx;
  if (mode.includes('n')) top += dy;
  if (mode.includes('s')) bottom += dy;

  return cropFromEdges(left, top, right, bottom, doc);
};

const CropOverlay = ({ doc, crop, viewport }) => {
  if (!crop) return null;

  const lineWidth = Math.max(2, Math.round(Math.min(doc.width, doc.height) / 500));
  const handleSize = Math.max(8, Math.round(Math.min(doc.width, doc.height) / 70));
  const right = crop.x + crop.width;
  const bottom = crop.y + crop.height;

  const handles = [
    [crop.x, crop.y],
    [right, crop.y],
    [crop.x, bottom],
    [right, bottom],
    [crop.x + crop.width / 2, crop.y],
    [crop.x + crop.width / 2, bottom],
    [crop.x, crop.y + crop.height / 2],
    [right, crop.y + crop.height / 2],
  ];

  // Keep the crop controls separate from image pixels: dragging them does not
  // change the document and should not request a new worker raster frame.
  return (
    <svg
      aria-hidden="true"
      data-editor-crop-overlay="true"
      viewBox={`0 0 ${doc.width} ${doc.height}`}
      preserveAspectRatio="none"
      style={{ position: 'absolute', left: viewport.x, top: viewport.y, width: viewport.width, height: viewport.height, overflow: 'visible', pointerEvents: 'none' }}
    >
      {/* One even-odd path avoids anti-aliased seams between separate shade rects. */}
      <path
        fill="rgba(0, 0, 0, 0.5)"
        fillRule="evenodd"
        d={`M0 0H${doc.width}V${doc.height}H0Z M${crop.x} ${crop.y}H${right}V${bottom}H${crop.x}Z`}
      />
      <g stroke="rgba(255, 255, 255, 0.55)" strokeWidth={1}>
        {[1, 2].map((third) => (
          <React.Fragment key={third}>
            <line x1={crop.x + crop.width * third / 3} y1={crop.y} x2={crop.x + crop.width * third / 3} y2={bottom} vectorEffect="non-scaling-stroke" />
            <line x1={crop.x} y1={crop.y + crop.height * third / 3} x2={right} y2={crop.y + crop.height * third / 3} vectorEffect="non-scaling-stroke" />
          </React.Fragment>
        ))}
      </g>
      <rect x={crop.x} y={crop.y} width={crop.width} height={crop.height} fill="none" stroke="#111111" strokeWidth={lineWidth * 2} />
      <rect x={crop.x} y={crop.y} width={crop.width} height={crop.height} fill="none" stroke="#ffffff" strokeWidth={lineWidth} />
      <g fill="#ffffff" stroke="#111111" strokeWidth={lineWidth}>
        {handles.map(([x, y], index) => (
          <rect key={index} x={x - handleSize / 2} y={y - handleSize / 2} width={handleSize} height={handleSize} />
        ))}
      </g>
    </svg>
  );
};

const getTranslationDraft = (draft) => ({
  ...createDefaultTransformDraft(),
  dx: draft?.dx ?? 0,
  dy: draft?.dy ?? 0,
});

const getShapeControls = (layer, scale) => {
  const points = shapeHandles(layer.shape).map((p) => transformPoint(layer.transform, p));
  const bounds = getLayerDocumentBounds(layer);
  const gap = 24 / scale;
  const rotate = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y >= gap ? bounds.y - gap : bounds.y + bounds.height + gap,
  };
  return { points, rotate };
};

const drawShapeHandles = (ctx, layer, scale) => {
  const { points, rotate } = getShapeControls(layer, scale);
  const half = 5 / scale;
  ctx.save();
  ctx.lineWidth = 1.5 / scale;
  ctx.strokeStyle = SELECTION_COLOR;
  ctx.fillStyle = '#ffffff';
  for (const { x, y } of points) {
    ctx.fillRect(x - half, y - half, half * 2, half * 2);
    ctx.strokeRect(x - half, y - half, half * 2, half * 2);
  }
  ctx.beginPath();
  ctx.arc(rotate.x, rotate.y, half, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
};

const drawLayerBounds = (ctx, layer, draft, doc) => {
  const geometry = getTransformedGeometry(layer, draft);
  if (!geometry) return;

  const lineWidth = Math.max(2, Math.round(Math.min(doc.width, doc.height) / 600));
  const handleSize = Math.max(9, Math.round(Math.min(doc.width, doc.height) / 70));
  const { nw, ne, se, sw } = geometry.corners;

  ctx.save();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = SELECTION_COLOR;
  ctx.beginPath();
  ctx.moveTo(nw.x, nw.y);
  ctx.lineTo(ne.x, ne.y);
  ctx.lineTo(se.x, se.y);
  ctx.lineTo(sw.x, sw.y);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = SELECTION_COLOR;
  TRANSFORM_HANDLES.forEach((handle) => {
    const point = geometry.handles[handle];
    ctx.fillRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
    ctx.strokeRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
  });

  ctx.restore();
};

const drawLayerGroupBounds = (ctx, layers, draft, doc) => {
  const bounds = getLayerGroupBounds(layers);
  if (!bounds) return;

  const lineWidth = Math.max(2, Math.round(Math.min(doc.width, doc.height) / 600));
  const dx = draft?.dx ?? 0;
  const dy = draft?.dy ?? 0;

  ctx.save();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = SELECTION_COLOR;
  ctx.strokeRect(bounds.x + dx, bounds.y + dy, bounds.width, bounds.height);
  ctx.restore();
};

const getDistance = (pointA, pointB) => (
  Math.hypot(pointA.x - pointB.x, pointA.y - pointB.y)
);

const isPointInRect = (point, rect, padding = 0) => (
  point.x >= rect.x - padding &&
  point.x <= rect.x + rect.width + padding &&
  point.y >= rect.y - padding &&
  point.y <= rect.y + rect.height + padding
);

const getSelectionRectFromPoints = (startPoint, currentPoint) => {
  const left = Math.min(startPoint.x, currentPoint.x);
  const top = Math.min(startPoint.y, currentPoint.y);
  const right = Math.max(startPoint.x, currentPoint.x);
  const bottom = Math.max(startPoint.y, currentPoint.y);

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
};

const getWordRect = (word) => ({
  x: word.bbox.x0,
  y: word.bbox.y0,
  width: word.bbox.x1 - word.bbox.x0,
  height: word.bbox.y1 - word.bbox.y0,
});

const isPointInOcrWord = (point, word) => (
  point.x >= word.bbox.x0 &&
  point.x <= word.bbox.x1 &&
  point.y >= word.bbox.y0 &&
  point.y <= word.bbox.y1
);

const doesRectIntersectOcrWord = (rect, word) => (
  rect.x <= word.bbox.x1 &&
  rect.x + rect.width >= word.bbox.x0 &&
  rect.y <= word.bbox.y1 &&
  rect.y + rect.height >= word.bbox.y0
);

const isPointInTransformBox = (point, geometry, padding = 0) => {
  const local = getLocalPoint(point, geometry.center, geometry.rotationDeg);

  return (
    local.x >= -geometry.width / 2 - padding &&
    local.x <= geometry.width / 2 + padding &&
    local.y >= -geometry.height / 2 - padding &&
    local.y <= geometry.height / 2 + padding
  );
};

const getTransformHit = (point, geometry, tolerance) => {
  const handle = TRANSFORM_HANDLES.find((handleId) => (
    getDistance(point, geometry.handles[handleId]) <= tolerance
  ));

  if (handle) {
    return { action: 'resize', handle };
  }

  if (isPointInTransformBox(point, geometry)) {
    return { action: 'move' };
  }

  if (isPointInTransformBox(point, geometry, tolerance * 3)) {
    return { action: 'rotate' };
  }

  return null;
};

const getAngleFromCenter = (center, point) => (
  toDegrees(Math.atan2(point.y - center.y, point.x - center.x))
);

const getResizeTransformDraft = (interaction, point, shiftKey) => {
  const { baseBounds, handle, startDraft, startGeometry } = interaction;
  const localPoint = getLocalPoint(point, startGeometry.center, startGeometry.rotationDeg);
  const minSize = 4;
  const moveWest = handle.includes('w');
  const moveEast = handle.includes('e');
  const moveNorth = handle.includes('n');
  const moveSouth = handle.includes('s');
  const movesHorizontally = moveWest || moveEast;
  const movesVertically = moveNorth || moveSouth;

  let left = -startGeometry.width / 2;
  let right = startGeometry.width / 2;
  let top = -startGeometry.height / 2;
  let bottom = startGeometry.height / 2;

  if (moveWest) left = Math.min(localPoint.x, right - minSize);
  if (moveEast) right = Math.max(localPoint.x, left + minSize);
  if (moveNorth) top = Math.min(localPoint.y, bottom - minSize);
  if (moveSouth) bottom = Math.max(localPoint.y, top + minSize);

  if (shiftKey) {
    const aspectRatio = startGeometry.width / startGeometry.height || 1;
    let width = right - left;
    let height = bottom - top;

    if (movesHorizontally && movesVertically) {
      const widthChange = Math.abs(width / startGeometry.width - 1);
      const heightChange = Math.abs(height / startGeometry.height - 1);

      if (widthChange >= heightChange) {
        height = Math.max(minSize, width / aspectRatio);
        if (moveNorth) {
          top = bottom - height;
        } else {
          bottom = top + height;
        }
      } else {
        width = Math.max(minSize, height * aspectRatio);
        if (moveWest) {
          left = right - width;
        } else {
          right = left + width;
        }
      }
    } else if (movesHorizontally) {
      height = Math.max(minSize, width / aspectRatio);
      top = -height / 2;
      bottom = height / 2;
    } else if (movesVertically) {
      width = Math.max(minSize, height * aspectRatio);
      left = -width / 2;
      right = width / 2;
    }
  }

  const width = Math.max(minSize, right - left);
  const height = Math.max(minSize, bottom - top);
  const localCenter = {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
  };
  const nextCenter = rotateLocalPoint(
    startGeometry.center,
    localCenter,
    startGeometry.rotationDeg
  );
  const baseCenter = {
    x: baseBounds.x + baseBounds.width / 2,
    y: baseBounds.y + baseBounds.height / 2,
  };

  return {
    ...startDraft,
    dx: nextCenter.x - baseCenter.x,
    dy: nextCenter.y - baseCenter.y,
    scaleX: clamp(width / baseBounds.width * 100, 1, 300),
    scaleY: clamp(height / baseBounds.height * 100, 1, 300),
    rotationDeg: startGeometry.rotationDeg,
  };
};

const getUniqueLayerIds = (layerIds) => (
  Array.from(new Set(layerIds.filter(Boolean)))
);

const areLayerIdListsEqual = (first, second) => (
  first.length === second.length && first.every((layerId, index) => layerId === second[index])
);

const getDocumentVisualSignature = (doc) => `${doc.width}x${doc.height}|${doc.layers.map((layer) => [layer.id, isShapeLayer(layer) ? JSON.stringify(layer.shape) : textSignature(layer), ...layer.transform, layer.visible, layer.opacity].join(':')).join('|')}`;

const reorderLayer = (doc, draggedLayerId, targetLayerId, placement) => {
  if (!draggedLayerId || !targetLayerId || draggedLayerId === targetLayerId) return doc;

  const draggedLayer = doc.layers.find((layer) => layer.id === draggedLayerId);
  if (!draggedLayer) return doc;

  const layersWithoutDragged = doc.layers.filter((layer) => layer.id !== draggedLayerId);
  const targetIndex = layersWithoutDragged.findIndex((layer) => layer.id === targetLayerId);
  if (targetIndex === -1) return doc;

  const nextIndex = placement === 'before' ? targetIndex + 1 : targetIndex;
  const layers = [...layersWithoutDragged];
  layers.splice(nextIndex, 0, draggedLayer);

  const isUnchanged = layers.every((layer, index) => layer.id === doc.layers[index]?.id);
  if (isUnchanged) return doc;

  return {
    ...doc,
    layers,
    activeLayerId: draggedLayerId,
  };
};

const isEditableShortcutTarget = (target) => {
  if (!target) return false;
  if (target.isContentEditable) return true;
  // Menu typeahead uses letters that are also tool shortcuts.
  if (target.closest?.('[role="menu"]')) return true;

  const tagName = target.tagName?.toLowerCase();
  return tagName === 'input' || tagName === 'textarea' || tagName === 'select';
};

const LayerThumbnail = ({ layer, client, suspended }) => {
  const canvasRef = useRef(null);
  const queueRef = useRef({ running: false, latest: null, generation: 0 });
  useEffect(() => {
    const queue = queueRef.current;
    const generation = ++queue.generation;
    const bounds = getLayerDocumentBounds(layer);
    const canvas = canvasRef.current;
    if (suspended || !bounds || !canvas) return undefined;
    const scale = Math.min(64 / bounds.width, 44 / bounds.height);
    const thumbnailDoc = {
      width: Math.ceil(bounds.width), height: Math.ceil(bounds.height),
      layers: [{ ...translateLayer(layer, -bounds.x, -bounds.y), visible: true }],
    };
    queue.latest = { client, generation, options: {
      doc: thumbnailDoc, width: 64, height: 44,
      view: [scale, 0, 0, scale, (64 - bounds.width * scale) / 2, (44 - bounds.height * scale) / 2],
    } };
    const drain = async () => {
      if (queue.running) return;
      queue.running = true;
      try {
        while (queue.latest) {
          const request = queue.latest;
          queue.latest = null;
          try {
            const { bitmap } = await request.client.call('render', request.options);
            try {
              if (request.generation !== queue.generation) continue;
              const ctx = canvas.getContext('2d');
              ctx.clearRect(0, 0, 64, 44); ctx.drawImage(bitmap, 0, 0);
            } finally { bitmap.close(); }
          } catch (error) { /* A removed layer or reset can cancel its thumbnail. */ }
        }
      } finally {
        queue.running = false;
      }
    };
    drain();
    return () => { queue.generation += 1; queue.latest = null; canvas.width = 64; };
  }, [layer, client, suspended]);
  return (
    <Box flexShrink={0} w="48px" h="33px" border="1px solid" borderColor="panel.border" borderRadius="sm" overflow="hidden" {...checkerboard(8)}>
      <canvas ref={canvasRef} width={64} height={44} style={{ display: 'block', width: '100%', height: '100%' }} />
    </Box>
  );
};

const LayerSummary = ({ layer }) => {
  const bounds = getLayerDocumentBounds(layer);
  const Icon = isShapeLayer(layer) ? shapeTool(layer.shape).icon : isTextLayer(layer) ? Type : ImageIcon;
  return (
    <VStack align="stretch" spacing={3}>
      <HStack spacing={2.5} minW={0}>
        <Flex flexShrink={0} align="center" justify="center" w="28px" h="28px" borderRadius="md" bg="surface.hover" color="text.muted">
          <Icon size={15} />
        </Flex>
        <Box minW={0}>
          <Text fontSize="sm" fontWeight="semibold" noOfLines={1}>{layer.name}</Text>
          <Text fontSize="xs" color="text.muted">
            {isShapeLayer(layer) ? shapeTool(layer.shape).label + ' layer' : isTextLayer(layer) ? 'Text layer' : 'Pixel layer'}{layer.visible ? '' : ' · Hidden'} · {layer.opacity}% opacity
          </Text>
        </Box>
      </HStack>
      {bounds && (
        <Grid templateColumns="repeat(2, minmax(0, 1fr))" columnGap={4} rowGap={1.5} fontSize="xs">
          {[['W', bounds.width], ['H', bounds.height], ['X', bounds.x], ['Y', bounds.y]].map(([label, value]) => (
            <HStack key={label} justify="space-between">
              <Text color="text.subtle">{label}</Text>
              <Text sx={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(value)} px</Text>
            </HStack>
          ))}
        </Grid>
      )}
    </VStack>
  );
};

function UnifiedPhotoEditor() {
  const toast = useToast();
  const { colorMode, toggleColorMode } = useColorMode();
  const toolTooltipPlacement = useBreakpointValue({ base: 'bottom', lg: 'right' }, { ssr: false });
  const fileInputRef = useRef(null);
  const viewportRef = useRef(null);
  const displayCanvasRef = useRef(null);
  const interactionRef = useRef(null);
  const docRef = useRef(createEmptyDocument());
  const cropRef = useRef(null);
  const transformDraftRef = useRef(createDefaultTransformDraft());
  const selectedLayerIdsRef = useRef([]);
  const viewZoomRef = useRef(VIEW_ZOOM_DEFAULT);
  const viewOffsetRef = useRef(createDefaultViewOffset());
  const previousHasDocumentRef = useRef(false);
  const visualSignatureRef = useRef('');
  const rasterClientRef = useRef(null);
  const editorEpochRef = useRef(0);
  const busyRef = useRef(false);
  const jobQueueRef = useRef(Promise.resolve());
  const queuedJobsRef = useRef(0);
  const renderQueueRef = useRef({ running: false, latest: null, generation: 0 });
  const liveDrawingRef = useRef(null);
  const textEditingRef = useRef(null);
  const [drawingState, setDrawingState] = useState({ pending: false, preparing: false, paused: false, queuedStrokes: 0 });
  const [displayRevision, invalidateDisplay] = useReducer((value) => value + 1, 0);
  const [isBusy, setIsBusy] = useState(false);
  const [viewportSize, setViewportSize] = useState({ width: 800, height: 600 });

  const [{ doc, history, historyIndex }, dispatch] = useReducer(editorReducer, {
    doc: createEmptyDocument(),
    history: [],
    historyIndex: -1,
  });

  const createClient = useCallback(() => createRasterClient((event) => {
    if (event.type === 'historyTrimmed') {
      dispatch({ type: 'dropHistory', keys: event.keys });
      if (!toast.isActive('storage-history')) toast({ id: 'storage-history', title: 'Older undo steps cleared', description: 'Space was freed for the current edit.', status: 'info', duration: 4000 });
    } else if (event.type === 'memoryFallback') {
      toast({ title: 'Temporary storage unavailable', description: 'Editing is using a limited memory cache. Fewer large images and undo steps may fit.', status: 'info', duration: 6000 });
    } else if (event.type === 'error') {
      toast({ title: 'Image processing stopped', description: event.message, status: 'error', duration: 6000 });
    }
  }), [toast]);
  if (!rasterClientRef.current) rasterClientRef.current = createClient();

  useEffect(() => {
    rasterClientRef.current = createClient();
    const renderQueue = renderQueueRef.current;
    return () => {
      editorEpochRef.current += 1;
      interactionRef.current?.resolveDone?.();
      interactionRef.current = null;
      liveDrawingRef.current?.reset();
      renderQueue.generation += 1;
      renderQueue.latest = null;
      rasterClientRef.current.dispose().catch(() => {});
    };
  }, [createClient]);

  useEffect(() => {
    if (!history.length && !doc.layers.length) return;
    const rasters = (document) => document.layers.map((layer) => layer.rasterId).filter(Boolean);
    rasterClientRef.current.call('retain', {
      documents: history.map((document) => ({ key: document.revisionId, rasters: rasters(document) })),
      current: rasters(doc), currentKey: history[historyIndex]?.revisionId,
    }).catch((error) => { if (error.name !== 'AbortError') console.error(error); });
  }, [doc, history, historyIndex]);

  const [shapePreview, setShapePreview] = useState(null);
  const [reshaped, setReshaped] = useState(null);
  const [transformDraft, setTransformDraft] = useState(createDefaultTransformDraft());
  const resetTransformDraft = useCallback(() => {
    const nextDraft = createDefaultTransformDraft();
    transformDraftRef.current = nextDraft;
    setTransformDraft(nextDraft);
  }, []);

  const cancelShape = useCallback(() => {
    if (!interactionRef.current?.shape) return;
    interactionRef.current = null;
    setShapePreview(null);
    setReshaped(null);
    resetTransformDraft();
    liveDrawingRef.current.cancelShape();
  }, [resetTransformDraft]);

  const runPixelOperation = useCallback((label, operation, { rethrow = false } = {}) => {
    cancelShape();
    textEditingRef.current?.finish();
    // Keep at most one waiting import alongside the active operation. Clipboard
    // Blobs can own substantial memory even before the worker decodes them.
    if (queuedJobsRef.current >= 2) {
      if (!toast.isActive('image-queue')) toast({ id: 'image-queue', title: 'Images are still loading', description: 'Wait for these images to finish before adding another.', status: 'info', duration: 3000 });
      return Promise.resolve();
    }
    queuedJobsRef.current += 1;
    busyRef.current = true; setIsBusy(true);
    const epoch = editorEpochRef.current;
    const client = rasterClientRef.current;
    if (interactionRef.current?.type === 'stroke') interactionRef.current = null;
    // Capture rejection immediately even when another pixel job precedes us.
    const strokeDone = (liveDrawingRef.current?.flush() || Promise.resolve()).then(() => null, (error) => error);
    const result = jobQueueRef.current.then(async () => {
      try {
        const drawingError = await strokeDone;
        if (epoch !== editorEpochRef.current) return;
        if (drawingError) throw drawingError;
        liveDrawingRef.current?.releasePreview();
        return await operation(client, () => epoch === editorEpochRef.current);
      }
      catch (error) {
        if (epoch === editorEpochRef.current && error.name !== 'AbortError') toast({ title: label, description: error.message, status: 'error', duration: 4500 });
        if (rethrow) throw error;
      } finally {
        if (epoch === editorEpochRef.current) {
          queuedJobsRef.current -= 1;
          busyRef.current = queuedJobsRef.current > 0; setIsBusy(busyRef.current);
          invalidateDisplay();
        }
      }
    });
    jobQueueRef.current = result.catch(() => {});
    return result;
  }, [cancelShape, toast]);

  // Metadata/view actions stay synchronous when idle. If drawing is still being
  // persisted, freeze new input and apply the action to the acknowledged document.
  const runAfterDrawing = useCallback((operation, { commitText = true } = {}) => {
    if (busyRef.current) return;
    cancelShape();
    if (commitText) textEditingRef.current?.finish();
    if (!liveDrawingRef.current?.hasWork()) {
      liveDrawingRef.current?.releasePreview();
      return operation();
    }
    return runPixelOperation('Could not complete edit', async () => operation());
  }, [cancelShape, runPixelOperation]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const observer = new ResizeObserver(() => {
      const measure = () => setViewportSize({ width: viewport.clientWidth, height: viewport.clientHeight });
      if (liveDrawingRef.current?.hasWork()) runPixelOperation('Could not update view', measure);
      else measure();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [runPixelOperation]);

  const [activeTool, setActiveTool] = useState(TOOLS.MOVE);
  const shortcutToolRef = useRef(null);
  const [flashedTool, setFlashedTool] = useState(null);
  const [paintEnabled, setPaintEnabled] = useState(false);
  const [brushColor, setBrushColor] = useState(DEFAULT_BRUSH_COLOR);
  const [brushSize, setBrushSize] = useState(DEFAULT_BRUSH_SIZE);
  const [crop, setCrop] = useState(null);
  const [aspectLocked, setAspectLocked] = useState(true);
  const [resizeDraft, setResizeDraft] = useState({ width: 0, height: 0, scale: 100 });
  const [viewZoom, setViewZoom] = useState(VIEW_ZOOM_DEFAULT);
  const [viewOffset, setViewOffset] = useState(createDefaultViewOffset);
  const [isSpacePanning, setIsSpacePanning] = useState(false);
  const spaceHeldRef = useRef(false);
  const [isViewDragging, setIsViewDragging] = useState(false);
  const [draggedLayerId, setDraggedLayerId] = useState(null);
  const [layerDropTarget, setLayerDropTarget] = useState(null);
  const [selectedLayerIds, setSelectedLayerIds] = useState([]);
  const [ocrDragSelection, setOcrDragSelection] = useState(null);
  const [openPanels, setOpenPanels] = useState({ properties: true, layers: true, ocr: true, export: true });

  const activeLayer = useMemo(() => getActiveLayer(doc), [doc]);
  const paintShapes = paintEnabled && Boolean(activeLayer?.rasterId);
  const selectedLayerIdSet = useMemo(() => new Set(selectedLayerIds), [selectedLayerIds]);
  const selectedMoveLayers = useMemo(() => (
    doc.layers.filter((layer) => selectedLayerIdSet.has(layer.id))
  ), [doc.layers, selectedLayerIdSet]);
  const hasMultiLayerSelection = selectedMoveLayers.length > 1;
  const canUndo = historyIndex > 0 || drawingState.pending;
  const canRedo = historyIndex >= 0 && historyIndex < history.length - 1;
  const documentWidth = doc.width;
  const documentHeight = doc.height;
  const documentLayerCount = doc.layers.length;
  const isResizePreview = activeTool === TOOLS.RESIZE && hasDocument(doc) && (
    resizeDraft.width !== doc.width || resizeDraft.height !== doc.height
  );
  const displayWidth = isResizePreview ? clampDimension(resizeDraft.width) : doc.width;
  const displayHeight = isResizePreview ? clampDimension(resizeDraft.height) : doc.height;
  const documentVisualSignature = useMemo(() => getDocumentVisualSignature(doc), [doc]);
  const viewport = getEditorViewport(
    { width: displayWidth, height: displayHeight }, viewportSize.width, viewportSize.height,
    viewZoom, viewOffset, window.devicePixelRatio || 1
  );

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  useEffect(() => {
    cropRef.current = crop;
  }, [crop]);

  useEffect(() => {
    transformDraftRef.current = transformDraft;
  }, [transformDraft]);

  useEffect(() => {
    selectedLayerIdsRef.current = selectedLayerIds;
  }, [selectedLayerIds]);

  useEffect(() => {
    viewZoomRef.current = viewZoom;
  }, [viewZoom]);

  useEffect(() => {
    viewOffsetRef.current = viewOffset;
  }, [viewOffset]);

  useEffect(() => {
    const layerIds = new Set(doc.layers.map((layer) => layer.id));
    let nextSelectedLayerIds = selectedLayerIdsRef.current.filter((layerId) => (
      layerIds.has(layerId)
    ));

    if (doc.activeLayerId && !nextSelectedLayerIds.includes(doc.activeLayerId)) {
      nextSelectedLayerIds = [doc.activeLayerId];
    }

    if (!hasDocument(doc)) {
      nextSelectedLayerIds = [];
    }

    if (areLayerIdListsEqual(nextSelectedLayerIds, selectedLayerIdsRef.current)) return;

    selectedLayerIdsRef.current = nextSelectedLayerIds;
    setSelectedLayerIds(nextSelectedLayerIds);
  }, [doc]);

  const commitDocument = useCallback((nextDoc) => {
    docRef.current = nextDoc;
    dispatch({ type: 'commit', doc: nextDoc });
  }, []);

  if (!liveDrawingRef.current) {
    liveDrawingRef.current = createLiveDrawing({
      getClient: () => rasterClientRef.current,
      getDocument: () => docRef.current,
      onCommit: commitDocument,
      onStateChange: setDrawingState,
      onInvalidate: invalidateDisplay,
      onError: (error, revertedStrokeCount) => {
        interactionRef.current = null;
        toast({ title: revertedStrokeCount ? 'Drawing could not be saved' : 'Could not prepare drawing',
          description: revertedStrokeCount ? `${revertedStrokeCount} unsaved stroke${revertedStrokeCount === 1 ? '' : 's'} reverted. ${error.message}` : error.message,
          status: 'error', duration: 6000 });
      },
    });
  }

  const setDocumentTransient = useCallback((nextDoc) => {
    docRef.current = nextDoc;
    dispatch({ type: 'setDoc', doc: nextDoc });
  }, []);

  const styleStart = useRef(null);
  const previewShapeStyle = useCallback((changes) => {
    const current = docRef.current;
    const layer = getActiveLayer(current);
    if (!isShapeLayer(layer) || busyRef.current) return;
    if (styleStart.current?.id !== layer.id) styleStart.current = layer;
    setDocumentTransient(updateLayer(current, layer.id, () => updateShapeLayer(layer, changes)));
  }, [setDocumentTransient]);

  const finishShapeStyle = useCallback(() => {
    const original = styleStart.current;
    styleStart.current = null;
    const layer = getActiveLayer(docRef.current);
    if (!original || !isShapeLayer(layer) || layer.id !== original.id) return;
    if (layer.shape.size !== original.shape.size || layer.shape.color !== original.shape.color) {
      commitDocument(docRef.current);
    }
  }, [commitDocument]);

  const updateSelectedLayerIds = useCallback((layerIds) => {
    const nextLayerIds = getUniqueLayerIds(layerIds);
    selectedLayerIdsRef.current = nextLayerIds;
    setSelectedLayerIds(nextLayerIds);
  }, []);

  // Leaves no layer active so the next canvas click can pick any layer.
  const releaseLayerSelection = useCallback(() => runAfterDrawing(() => {
    const currentDoc = docRef.current;
    if (!currentDoc.activeLayerId && selectedLayerIdsRef.current.length === 0) return;
    interactionRef.current = null;
    resetTransformDraft();
    setDocumentTransient({ ...currentDoc, activeLayerId: null });
    updateSelectedLayerIds([]);
  }), [resetTransformDraft, runAfterDrawing, setDocumentTransient, updateSelectedLayerIds]);

  const textEditing = useTextEditing({ doc, docRef, onCommit: commitDocument,
    onPreview: setDocumentTransient, onSelection: updateSelectedLayerIds, selectedLayerIdsRef });
  textEditingRef.current = textEditing;
  const finishText = useCallback(() => {
    textEditingRef.current.finish();
    setActiveTool(TOOLS.MOVE);
    displayCanvasRef.current?.focus({ preventScroll: true });
  }, []);
  const cancelText = useCallback(() => {
    textEditingRef.current.cancel();
    setActiveTool(TOOLS.MOVE);
    displayCanvasRef.current?.focus({ preventScroll: true });
  }, []);
  const handleTextKeyDown = useCallback((event) => {
    if (event.nativeEvent?.isComposing || event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); cancelText();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault(); event.stopPropagation(); finishText();
    }
  }, [cancelText, finishText]);
  const startText = useCallback((layerId = null, point = null, inline = false) => runAfterDrawing(() => {
    resetTransformDraft();
    setActiveTool(TOOLS.TEXT);
    textEditingRef.current.begin(layerId, point, inline);
  }), [resetTransformDraft, runAfterDrawing]);
  const convertLayer = useCallback(() => runPixelOperation('Could not convert layer', async (client, isCurrent) => {
    const currentDoc = docRef.current;
    const layer = getActiveLayer(currentDoc);
    if (!isTextLayer(layer) && !isShapeLayer(layer)) return;
    const source = await client.call('rasterizeLayer', { layer });
    if (!isCurrent()) return;
    const { type, text, textLayout, shape, ...properties } = layer;
    commitDocument(updateLayer(currentDoc, layer.id, () => ({ ...properties, ...source })));
    setActiveTool(TOOLS.MOVE);
  }), [commitDocument, runPixelOperation]);

  const getViewBounds = useCallback((
    targetZoom = viewZoomRef.current,
    renderedZoom = viewZoomRef.current
  ) => {
    const viewport = viewportRef.current;
    const canvas = displayCanvasRef.current;
    if (!viewport || !canvas || !hasDocument(docRef.current)) {
      return { maxX: 0, maxY: 0 };
    }

    return getEditorViewport(docRef.current, viewport.clientWidth, viewport.clientHeight, targetZoom);

  }, []);

  const clampViewOffset = useCallback((
    offset,
    targetZoom = viewZoomRef.current,
    renderedZoom = viewZoomRef.current
  ) => {
    const bounds = getViewBounds(targetZoom, renderedZoom);
    return {
      x: clamp(offset.x, -bounds.maxX, bounds.maxX),
      y: clamp(offset.y, -bounds.maxY, bounds.maxY),
    };
  }, [getViewBounds]);

  const updateViewOffset = useCallback((nextOffset) => {
    setViewOffset((current) => {
      const rawOffset = typeof nextOffset === 'function' ? nextOffset(current) : nextOffset;
      const clampedOffset = clampViewOffset(rawOffset);
      viewOffsetRef.current = clampedOffset;
      return areViewOffsetsEqual(current, clampedOffset) ? current : clampedOffset;
    });
  }, [clampViewOffset]);

  const updateViewZoom = useCallback((nextZoom) => {
    const renderedZoom = viewZoomRef.current;
    const clampedZoom = clamp(Math.round(nextZoom), VIEW_ZOOM_MIN, VIEW_ZOOM_MAX);

    setViewZoom(clampedZoom);
    setViewOffset((current) => {
      const clampedOffset = clampViewOffset(current, clampedZoom, renderedZoom);
      viewOffsetRef.current = clampedOffset;
      return areViewOffsetsEqual(current, clampedOffset) ? current : clampedOffset;
    });
    viewZoomRef.current = clampedZoom;
  }, [clampViewOffset]);

  const resetView = useCallback(() => {
    const defaultOffset = createDefaultViewOffset();
    viewZoomRef.current = VIEW_ZOOM_DEFAULT;
    viewOffsetRef.current = defaultOffset;
    setViewZoom(VIEW_ZOOM_DEFAULT);
    setViewOffset(defaultOffset);
  }, []);

  const zoomIn = useCallback(() => {
    runAfterDrawing(() => updateViewZoom(viewZoomRef.current + VIEW_ZOOM_STEP));
  }, [runAfterDrawing, updateViewZoom]);

  const zoomOut = useCallback(() => {
    runAfterDrawing(() => updateViewZoom(viewZoomRef.current - VIEW_ZOOM_STEP));
  }, [runAfterDrawing, updateViewZoom]);

  const exportProvider = useMemo(() => ({
    revision: documentVisualSignature,
    getRevision: () => getDocumentVisualSignature(docRef.current),
    exportBlob: (format, quality) => runPixelOperation('Could not export image', async (client, isCurrent) => {
      if (!isCurrent() || !hasDocument(docRef.current)) return null;
      const sourceDoc = docRef.current;
      const blob = await client.call('exportBlob', { doc: sourceDoc, format, quality });
      return { blob, revision: getDocumentVisualSignature(sourceDoc) };
    }, { rethrow: true }),
  }), [documentVisualSignature, runPixelOperation]);
  const {
    isExportBusy,
    resetExportState,
    handleCopyToPNG,
    handleDownloadPNG,
    handleDownloadJPEG,
    ExportControls,
  } = useImageExportControls(exportProvider, toast, 'edited', { automaticSizeUpdates: false });
  // Copies started from the top of the window report beside the top-bar button
  // instead of in the page toast.
  const [copyFeedback, setCopyFeedback] = useState(null);
  const copyFeedbackTimerRef = useRef();
  useEffect(() => () => clearTimeout(copyFeedbackTimerRef.current), []);
  const showCopyFeedback = useCallback(({ status, description }) => {
    clearTimeout(copyFeedbackTimerRef.current);
    setCopyFeedback({ status, label: status === 'success' ? 'Copied!' : description || 'Copy failed' });
    copyFeedbackTimerRef.current = setTimeout(() => setCopyFeedback(null), status === 'success' ? 2000 : 4000);
  }, []);
  const {
    ocrText,
    ocrWords,
    selectedOcrWordIds,
    selectedOcrText,
    ocrStatus,
    ocrStatusLabel,
    ocrProgress,
    ocrError,
    ocrConfidence,
    isOcrRunning,
    runOcr,
    cancelOcr,
    clearOcr,
    clearOcrSelection,
    setSelectedOcrWordIds,
    setOcrText,
  } = useBrowserOcr();
  const selectedOcrWordIdSet = useMemo(() => (
    new Set(selectedOcrWordIds)
  ), [selectedOcrWordIds]);
  const isViewPanning = activeTool === TOOLS.PAN || isSpacePanning;

  useEffect(() => {
    const previousSignature = visualSignatureRef.current;
    visualSignatureRef.current = documentVisualSignature;

    if (!previousSignature || previousSignature === documentVisualSignature) return;

    setOcrDragSelection(null);
    cancelOcr();
    clearOcr();
  }, [cancelOcr, clearOcr, documentVisualSignature]);

  const undoDocument = useCallback(() => runAfterDrawing(() => {
    interactionRef.current = null;
    resetTransformDraft();
    dispatch({ type: 'undo' });
  }), [resetTransformDraft, runAfterDrawing]);

  const redoDocument = useCallback(() => runAfterDrawing(() => {
    interactionRef.current = null;
    resetTransformDraft();
    dispatch({ type: 'redo' });
  }), [resetTransformDraft, runAfterDrawing]);

  const chooseTool = useCallback((nextTool) => {
    cancelShape();
    if (nextTool === TOOLS.TEXT) {
      cancelOcr(); clearOcr();
      const layer = getActiveLayer(docRef.current);
      startText(isTextLayer(layer) ? layer.id : null);
      return;
    }
    const target = getActiveLayer(docRef.current);
    if ((nextTool === TOOLS.BRUSH || nextTool === TOOLS.ERASER) && (isTextLayer(target) || isShapeLayer(target))) {
      toast({ title: 'Layer is still editable', description: 'Convert it to an image layer to draw or erase, or add a blank layer for drawing.', status: 'info', duration: 4000 });
      return;
    }
    if (isShape(nextTool) && !target?.rasterId) setPaintEnabled(false);
    if (!isShape(nextTool) && isDrawingTool(nextTool) && hasDocument(docRef.current) && !getActiveLayer(docRef.current)) {
      toast({ title: 'No layer selected', description: 'Select a layer to draw on.', status: 'info', duration: 4000 });
      return;
    }
    if (isDrawingTool(nextTool)) { cancelOcr(); clearOcr(); }
    if (isPaintTool(activeTool, paintShapes) && isPaintTool(nextTool, paintShapes) && target?.rasterId) {
      setActiveTool(nextTool);
    } else {
      runAfterDrawing(() => setActiveTool(nextTool));
    }
  }, [activeTool, cancelOcr, cancelShape, clearOcr, paintShapes, runAfterDrawing, startText, toast]);

  const renderDisplay = useCallback((renderDoc = doc) => {
    const canvas = displayCanvasRef.current;
    if (!canvas || !hasDocument(renderDoc)) return;
    const isGroupMove = activeTool === TOOLS.MOVE && hasMultiLayerSelection;
    const draft = isGroupMove ? getTranslationDraft(transformDraft) : transformDraft;
    const ids = new Set(isGroupMove ? selectedMoveLayers.map((layer) => layer.id) : activeTool === TOOLS.MOVE ? [renderDoc.activeLayerId] : []);
    const drawingDoc = { ...renderDoc, layers: renderDoc.layers.map((layer) => {
      if (textEditing.session?.inline && layer.id === textEditing.session.layerId) return { ...layer, visible: false };
      if (reshaped?.id === layer.id) return reshaped;
      return ids.has(layer.id) ? applyLayerTransform(layer, draft) : layer;
    }) };
    const view = getEditorViewport({ width: displayWidth, height: displayHeight }, viewportSize.width, viewportSize.height, viewZoom, viewOffset, window.devicePixelRatio || 1);
    const matrix = multiplyTransforms(view.matrix, [displayWidth / renderDoc.width, 0, 0, displayHeight / renderDoc.height, 0, 0]);
    const queue = renderQueueRef.current;
    const generation = ++queue.generation;
    const epoch = editorEpochRef.current;
    const drawingLayer = getActiveLayer(renderDoc);
    if (isPaintTool(activeTool, paintShapes) && drawingLayer?.rasterId && !isSpacePanning && !busyRef.current) {
      queue.latest = null;
      liveDrawingRef.current.prepare({ doc: renderDoc, activeLayerId: renderDoc.activeLayerId,
        width: view.pixelWidth, height: view.pixelHeight, view: matrix,
        key: `${documentVisualSignature}|${renderDoc.activeLayerId}|${view.pixelWidth}x${view.pixelHeight}|${matrix.join(',')}`,
        canvas,
      });
      return;
    }
    if (liveDrawingRef.current.ownsDisplay()) return;
    queue.latest = { drawingDoc, matrix, view, generation, epoch, client: rasterClientRef.current, drawOverlay: (ctx) => {
      ctx.save(); ctx.setTransform(...matrix);
      if (isGroupMove) drawLayerGroupBounds(ctx, selectedMoveLayers, draft, renderDoc);
      else if (activeTool === TOOLS.MOVE && isShapeLayer(activeLayer)) {
        const layer = getActiveLayer(drawingDoc);
        if (layer.visible && layer.opacity > 0) drawShapeHandles(ctx, layer, view.scale);
      } else if (activeTool === TOOLS.MOVE && activeLayer) drawLayerBounds(ctx, activeLayer, draft, renderDoc);
      ctx.restore();
    } };
    if (queue.running) return;
    queue.running = true;
    const drain = async () => {
      try {
        while (queue.latest) {
          const request = queue.latest; queue.latest = null;
          try {
            const { bitmap } = await request.client.call('render', { doc: request.drawingDoc, width: request.view.pixelWidth, height: request.view.pixelHeight, view: request.matrix });
            try {
              if (request.epoch !== editorEpochRef.current || liveDrawingRef.current.ownsDisplay()) continue;
              if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
              if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
              const ctx = canvas.getContext('2d');
              ctx.resetTransform(); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0);
              request.drawOverlay(ctx);
            } finally { bitmap.close(); }
          } catch (error) {
            if (request.epoch === editorEpochRef.current && error.name !== 'AbortError' && !toast.isActive('render-error')) toast({ id: 'render-error', title: 'Could not display image', description: error.message, status: 'error', duration: 5000 });
          }
        }
      } finally { queue.running = false; }
    };
    drain();
  }, [activeLayer, activeTool, displayHeight, displayWidth, doc, documentVisualSignature, hasMultiLayerSelection, isSpacePanning, paintShapes, reshaped, selectedMoveLayers, textEditing.session, toast, transformDraft, viewportSize, viewOffset, viewZoom]);

  useEffect(() => { renderDisplay(); }, [displayRevision, renderDisplay]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (busyRef.current) return;
      if (isEditableShortcutTarget(event.target)) return;
      const key = event.key.toLowerCase();

      if (key === 'escape' && interactionRef.current?.shape) {
        event.preventDefault();
        cancelShape();
        return;
      }

      if (event.metaKey && key === 'z') {
        event.preventDefault();

        if (event.shiftKey) {
          redoDocument();
        } else {
          undoDocument();
        }
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const nextTool = TOOL_SHORTCUTS[key];
      if (!nextTool || !hasDocument(docRef.current)) return;

      event.preventDefault();
      shortcutToolRef.current = nextTool;
      chooseTool(nextTool);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cancelShape, chooseTool, redoDocument, undoDocument]);

  // Flash the tooltip only once a shortcut's switch actually lands; chooseTool
  // can reject a switch or defer it until a pending stroke commits.
  useEffect(() => {
    setFlashedTool(shortcutToolRef.current === activeTool ? activeTool : null);
    shortcutToolRef.current = null;
  }, [activeTool]);

  useEffect(() => {
    if (!flashedTool) return undefined;
    const timer = setTimeout(() => setFlashedTool(null), SHORTCUT_TOOLTIP_MS);
    return () => clearTimeout(timer);
  }, [flashedTool]);

  useEffect(() => {
    const isSpaceKey = (event) => event.code === 'Space' || event.key === ' ';

    const handleSpaceKeyDown = (event) => {
      if (!isSpaceKey(event) || isEditableShortcutTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!hasDocument(docRef.current)) return;

      event.preventDefault();
      spaceHeldRef.current = true;
      if (!event.repeat) runAfterDrawing(() => setIsSpacePanning(spaceHeldRef.current));
    };

    const handleSpaceKeyUp = (event) => {
      if (!isSpaceKey(event)) return;

      event.preventDefault();
      spaceHeldRef.current = false;
      setIsSpacePanning(false);
    };

    const handleWindowBlur = () => {
      spaceHeldRef.current = false;
      cancelShape();
      if (interactionRef.current?.type === 'stroke' || liveDrawingRef.current?.state().paused) {
        interactionRef.current = null;
        liveDrawingRef.current?.end();
      }
      setIsSpacePanning(false);
    };

    window.addEventListener('keydown', handleSpaceKeyDown);
    window.addEventListener('keyup', handleSpaceKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleSpaceKeyDown);
      window.removeEventListener('keyup', handleSpaceKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [cancelShape, runAfterDrawing]);

  useEffect(() => {
    const documentExists = documentWidth > 0 && documentHeight > 0 && documentLayerCount > 0;
    const previouslyHadDocument = previousHasDocumentRef.current;
    previousHasDocumentRef.current = documentExists;

    if (!documentExists || !previouslyHadDocument) {
      resetView();
    }
  }, [documentHeight, documentLayerCount, documentWidth, resetView]);

  useEffect(() => {
    const clampOffsetToViewport = () => runAfterDrawing(() => updateViewOffset((current) => current), { commitText: false });

    clampOffsetToViewport();
    window.addEventListener('resize', clampOffsetToViewport);
    return () => window.removeEventListener('resize', clampOffsetToViewport);
  }, [displayHeight, displayWidth, runAfterDrawing, updateViewOffset]);

  useEffect(() => {
    if (documentWidth <= 0 || documentHeight <= 0 || documentLayerCount === 0) {
      setResizeDraft({ width: 0, height: 0, scale: 100 });
      return;
    }

    setResizeDraft({
      width: documentWidth,
      height: documentHeight,
      scale: 100,
    });
  }, [documentWidth, documentHeight, documentLayerCount]);

  useEffect(() => {
    resetTransformDraft();
  }, [activeTool, doc.activeLayerId, resetTransformDraft, selectedLayerIds]);

  useEffect(() => {
    if (activeTool !== TOOLS.CROP || !hasDocument(doc)) return;
    if (!crop || crop.width > doc.width || crop.height > doc.height) {
      setCrop(createDefaultCrop(doc));
    }
  }, [activeTool, crop, doc]);

  const importImageBlob = useCallback((blob) => runPixelOperation('Import failed', async (client, isCurrent) => {
    const source = await importRasterBlob(client, blob);
    if (!isCurrent()) return;
    const currentDoc = docRef.current;
    const isNewDocument = !hasDocument(currentDoc);
    const layer = createRasterLayer(source, currentDoc, currentDoc.layers.length + 1);
    const nextDoc = isNewDocument
      ? { width: source.sourceWidth, height: source.sourceHeight, layers: [layer], activeLayerId: layer.id }
      : { ...currentDoc, layers: [...currentDoc.layers, layer], activeLayerId: layer.id };
    if (isNewDocument) {
      // Start at 0.5% of the longest edge so large images have visible strokes.
      const relativeBrushSize = Math.round(Math.max(nextDoc.width, nextDoc.height) * 0.005);
      setBrushSize(clamp(relativeBrushSize, DEFAULT_BRUSH_SIZE, MAX_BRUSH_SIZE));
    }
    commitDocument(nextDoc); updateSelectedLayerIds([layer.id]); setCrop(null); setActiveTool(TOOLS.BRUSH);
    toast({ title: isNewDocument ? 'Image loaded' : 'Layer added', status: 'success', duration: 2200 });
  }), [commitDocument, runPixelOperation, toast, updateSelectedLayerIds]);

  const handleFiles = useCallback((files) => {
    const file = Array.from(files || []).find((candidate) => candidate.type.startsWith('image/'));
    if (!file) {
      toast({
        title: 'No image found',
        description: 'Choose an image file to import.',
        status: 'error',
        duration: 3000,
        isClosable: true,
      });
      return;
    }

    importImageBlob(file);
  }, [importImageBlob, toast]);

  const handleFileInputChange = useCallback((event) => {
    handleFiles(event.target.files);
    event.target.value = '';
  }, [handleFiles]);

  const insertLayerCopy = useCallback((layer) => {
    const currentDoc = docRef.current;
    const index = currentDoc.layers.findIndex((candidate) => candidate.id === layer.id);
    const duplicate = {
      ...cloneLayer(layer),
      id: createLayerId(),
      name: `${layer.name} copy`,
    };
    const layers = [...currentDoc.layers];
    // Place the copy above its source, or on top if the source is gone.
    layers.splice(index === -1 ? layers.length : index + 1, 0, duplicate);
    commitDocument({
      ...currentDoc,
      layers,
      activeLayerId: duplicate.id,
    });
    updateSelectedLayerIds([duplicate.id]);
  }, [commitDocument, updateSelectedLayerIds]);

  // Copying a text layer only writes its plain text to the clipboard, so a paste
  // whose text still matches pastes the remembered layer back.
  const copiedTextLayerRef = useRef(null);

  const handlePaste = useCallback((event) => {
    const items = event.clipboardData?.items;
    if (!items) return;

    const imageItem = Array.from(items).find((item) => item.type.startsWith('image/'));
    if (!imageItem) {
      const copiedLayer = copiedTextLayerRef.current;
      const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
      if (!copiedLayer || text !== copiedLayer.text.value) return;
      if (isEditableShortcutTarget(event.target) || !hasDocument(docRef.current)) return;

      event.preventDefault();
      runAfterDrawing(() => {
        insertLayerCopy(copiedLayer);
        setActiveTool(TOOLS.MOVE);
      });
      return;
    }

    event.preventDefault();
    const blob = imageItem.getAsFile();
    if (!blob) return;
    importImageBlob(blob);
  }, [importImageBlob, insertLayerCopy, runAfterDrawing]);

  useEffect(() => {
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handlePaste]);

  const handleDrop = useCallback((event) => {
    event.preventDefault();
    handleFiles(event.dataTransfer.files);
  }, [handleFiles]);

  const updateLayerMeta = useCallback((layerId, changes, saveToHistory = true) => {
    if (busyRef.current) return;
    const applyChanges = () => {
      const currentDoc = docRef.current;
      const nextDoc = updateLayer(currentDoc, layerId, (layer) => ({
        ...layer,
        ...changes,
      }));

      if (saveToHistory) {
        commitDocument(nextDoc);
      } else {
        setDocumentTransient(nextDoc);
      }
    };
    const drawing = liveDrawingRef.current?.state();
    if (drawing?.pending || drawing?.drawing) return runAfterDrawing(applyChanges);
    // Keep an in-flight preview alive so the drawing controller can coalesce
    // rapid opacity/visibility changes into its latest requested document.
    return applyChanges();
  }, [commitDocument, runAfterDrawing, setDocumentTransient]);

  // Name edits and keyboard slider changes preview their value before the
  // gesture ends. Only save a step if that field still differs from history.
  const commitLayerField = useCallback((layerId, field) => {
    const layer = docRef.current.layers.find((candidate) => candidate.id === layerId);
    const savedLayer = history[historyIndex]?.layers.find((candidate) => candidate.id === layerId);
    if (!layer || layer[field] === savedLayer?.[field]) return;
    updateLayerMeta(layerId, { [field]: layer[field] });
  }, [history, historyIndex, updateLayerMeta]);

  const addBlankLayer = useCallback(() => runPixelOperation('Could not add layer', async (client, isCurrent) => {
    const currentDoc = docRef.current;
    if (!hasDocument(currentDoc)) return;
    const source = await client.call('blank', { width: currentDoc.width, height: currentDoc.height });
    if (!isCurrent()) return;
    const layer = { ...createRasterLayer(source, currentDoc, currentDoc.layers.length + 1), name: `Layer ${currentDoc.layers.length + 1}` };
    commitDocument({ ...currentDoc, layers: [...currentDoc.layers, layer], activeLayerId: layer.id });
    updateSelectedLayerIds([layer.id]);
  }), [commitDocument, runPixelOperation, updateSelectedLayerIds]);

  const duplicateActiveLayer = useCallback(() => runAfterDrawing(() => {
    const layer = getActiveLayer(docRef.current);
    if (layer) insertLayerCopy(layer);
  }), [insertLayerCopy, runAfterDrawing]);

  const deleteActiveLayer = useCallback(() => runAfterDrawing(() => {
    const currentDoc = docRef.current;
    const layer = getActiveLayer(currentDoc);
    if (!layer) return;

    if (currentDoc.layers.length === 1) {
      commitDocument(createEmptyDocument());
      updateSelectedLayerIds([]);
      setCrop(null);
      return;
    }

    const index = currentDoc.layers.findIndex((candidate) => candidate.id === layer.id);
    const layers = currentDoc.layers.filter((candidate) => candidate.id !== layer.id);
    const fallbackLayer = layers[Math.min(index, layers.length - 1)];
    commitDocument({
      ...currentDoc,
      layers,
      activeLayerId: fallbackLayer.id,
    });
    updateSelectedLayerIds([fallbackLayer.id]);
  }), [commitDocument, runAfterDrawing, updateSelectedLayerIds]);

  const moveActiveLayer = useCallback((direction) => runAfterDrawing(() => {
    const currentDoc = docRef.current;
    const index = currentDoc.layers.findIndex((layer) => layer.id === currentDoc.activeLayerId);
    if (index === -1) return;

    const nextIndex = direction === 'up' ? index + 1 : index - 1;
    if (nextIndex < 0 || nextIndex >= currentDoc.layers.length) return;

    const layers = [...currentDoc.layers];
    const [layer] = layers.splice(index, 1);
    layers.splice(nextIndex, 0, layer);
    commitDocument({
      ...currentDoc,
      layers,
    });
  }), [commitDocument, runAfterDrawing]);

  const getCanvasPoint = useCallback((event, shouldClamp = true) => {
    const canvas = displayCanvasRef.current;
    const currentDoc = docRef.current;
    if (!canvas || !hasDocument(currentDoc)) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const view = getEditorViewport(currentDoc, rect.width, rect.height, viewZoomRef.current, viewOffsetRef.current);
    const point = {
      x: (event.clientX - rect.left - view.x) / view.scale,
      y: (event.clientY - rect.top - view.y) / view.scale,
    };

    if (!shouldClamp) return point;

    return {
      x: clamp(point.x, 0, currentDoc.width),
      y: clamp(point.y, 0, currentDoc.height),
    };
  }, []);

  const startStroke = useCallback((event) => {
    if (busyRef.current) return;
    const currentDoc = docRef.current;
    const layer = getActiveLayer(currentDoc);
    const point = getCanvasPoint(event, false);
    if (!point || point.x < 0 || point.y < 0 || point.x > currentDoc.width || point.y > currentDoc.height) return;
    if (isShape(activeTool) && !paintShapes) {
      interactionRef.current = { type: 'newShape', pointerId: event.pointerId,
        shape: { type: activeTool, from: point, size: brushSize, color: brushColor } };
      cancelOcr(); clearOcr();
      return;
    }
    if (!layer?.rasterId) return;
    if (!layer.visible) { toast({ title: 'Layer hidden', description: 'Make the active layer visible before drawing on it.', status: 'info' }); return; }
    const shape = isShape(activeTool) ? activeTool : null;
    if (liveDrawingRef.current.begin({ layerId: layer.id, point, size: brushSize, color: brushColor, shape,
      erase: activeTool === TOOLS.ERASER, pointerId: event.pointerId })) {
      interactionRef.current = { type: 'stroke', pointerId: event.pointerId, shape };
      cancelOcr(); clearOcr();
    }
  }, [activeTool, brushColor, brushSize, cancelOcr, clearOcr, getCanvasPoint, paintShapes, toast]);

  const continueStroke = useCallback((event) => {
    const stroke = interactionRef.current;
    if (!stroke || stroke.type !== 'stroke' || stroke.pointerId !== event.pointerId) return;
    const coalesced = !stroke.shape && event.nativeEvent?.getCoalescedEvents?.();
    const events = coalesced?.length ? coalesced : [event];
    liveDrawingRef.current.move(events.map((sample) => getCanvasPoint(sample)).filter(Boolean));
  }, [getCanvasPoint]);

  const finishStroke = useCallback(() => {
    const stroke = interactionRef.current;
    if (!stroke || stroke.type !== 'stroke') return;
    interactionRef.current = null;
    liveDrawingRef.current.end();
  }, []);

  const startCropInteraction = useCallback((event) => {
    const currentDoc = docRef.current;
    const point = getCanvasPoint(event);
    const canvas = displayCanvasRef.current;
    if (!point || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    const tolerance = Math.max(
      6,
      10 / getEditorViewport(currentDoc, rect.width, rect.height, viewZoomRef.current).scale
    );
    const currentCrop = cropRef.current || createDefaultCrop(currentDoc);
    const mode = getCropHitMode(currentCrop, point, tolerance);
    const originCrop = mode === 'create'
      ? cropFromEdges(point.x, point.y, point.x + 1, point.y + 1, currentDoc)
      : currentCrop;

    if (mode === 'create') {
      setCrop(originCrop);
    }

    interactionRef.current = {
      type: 'crop',
      pointerId: event.pointerId,
      mode,
      startPoint: point,
      originCrop,
    };
  }, [getCanvasPoint]);

  const continueCropInteraction = useCallback((event) => {
    const interaction = interactionRef.current;
    if (!interaction || interaction.type !== 'crop') return;

    const currentDoc = docRef.current;
    const point = getCanvasPoint(event);
    if (!point) return;

    const dx = point.x - interaction.startPoint.x;
    const dy = point.y - interaction.startPoint.y;

    if (interaction.mode === 'create') {
      setCrop(cropFromEdges(
        interaction.startPoint.x,
        interaction.startPoint.y,
        point.x,
        point.y,
        currentDoc
      ));
      return;
    }

    if (interaction.mode === 'move') {
      setCrop(moveCrop(interaction.originCrop, dx, dy, currentDoc));
      return;
    }

    setCrop(resizeCrop(interaction.originCrop, interaction.mode, dx, dy, currentDoc));
  }, [getCanvasPoint]);

  const finishCropInteraction = useCallback(() => {
    if (interactionRef.current?.type === 'crop') {
      interactionRef.current = null;
    }
  }, []);

  const startMoveInteraction = useCallback((event) => {
    const currentDoc = docRef.current;
    const point = getCanvasPoint(event, false);
    const canvas = displayCanvasRef.current;
    if (!point || !canvas) return;

    let startDraft = transformDraftRef.current;
    const rect = canvas.getBoundingClientRect();
    const scale = getEditorViewport(currentDoc, rect.width, rect.height, viewZoomRef.current).scale;
    const tolerance = Math.max(6, 10 / scale);
    const selectedLayerIdSetForMove = new Set(selectedLayerIdsRef.current);
    const selectedLayersForMove = currentDoc.layers.filter((candidate) => (
      selectedLayerIdSetForMove.has(candidate.id)
    ));

    if (selectedLayersForMove.length > 1) {
      const groupBounds = getLayerGroupBounds(selectedLayersForMove);
      if (!groupBounds) return;

      const translationDraft = getTranslationDraft(startDraft);
      const translatedGroupBounds = {
        ...groupBounds,
        x: groupBounds.x + translationDraft.dx,
        y: groupBounds.y + translationDraft.dy,
      };

      if (!isPointInRect(point, translatedGroupBounds, tolerance)) return;

      interactionRef.current = {
        type: 'move',
        shape: selectedLayersForMove.some(isShapeLayer),
        transformMode: 'groupMove',
        selectedLayerIds: selectedLayersForMove.map((candidate) => candidate.id),
        pointerId: event.pointerId,
        startPoint: point,
        startDraft: translationDraft,
      };
      return;
    }

    let layer = getActiveLayer(currentDoc);
    let rotating = false;
    if (isShapeLayer(layer) && layer.visible && layer.opacity > 0) {
      const displayed = applyLayerTransform(layer, startDraft);
      const { points, rotate } = getShapeControls(displayed, scale);
      const near = (p) => Math.hypot(point.x - p.x, point.y - p.y) * scale <= 10;
      const index = points.findIndex(near);
      if (index >= 0) {
        interactionRef.current = { type: 'reshape', shape: true, pointerId: event.pointerId,
          layer: displayed, index, startPoint: point, handle: points[index] };
        return;
      }
      rotating = near(rotate);
    }
    const picked = rotating ? layer : findLayerAtPoint(currentDoc, point, undefined, 5 / scale);
    const isNewSelection = picked !== layer && (!layer || isShapeLayer(layer) || isShapeLayer(picked));
    if (isNewSelection) {
      layer = picked;
      startDraft = createDefaultTransformDraft();
    }
    if (!layer) return;

    const startGeometry = getTransformedGeometry(layer, startDraft);
    const baseBounds = getLayerDocumentBounds(layer);
    if (!startGeometry || !baseBounds) return;

    // A single gesture can select an outline and immediately drag it.
    const hit = isNewSelection || isShapeLayer(layer)
      ? { action: rotating ? 'rotate' : 'move' }
      : getTransformHit(point, startGeometry, tolerance);
    if (!hit) return;
    if (isNewSelection) {
      setDocumentTransient({ ...currentDoc, activeLayerId: layer.id });
      updateSelectedLayerIds([layer.id]);
    }

    interactionRef.current = {
      type: 'move',
      shape: isShapeLayer(layer),
      transformMode: hit.action,
      handle: hit.handle,
      pointerId: event.pointerId,
      startPoint: point,
      startDraft,
      startGeometry,
      baseBounds,
      startAngle: getAngleFromCenter(startGeometry.center, point),
    };
  }, [getCanvasPoint, setDocumentTransient, updateSelectedLayerIds]);

  const continueMoveInteraction = useCallback((event) => {
    const interaction = interactionRef.current;
    if (!interaction || interaction.type !== 'move') return;

    const point = getCanvasPoint(event, false);
    if (!point) return;

    let nextDraft = interaction.startDraft;

    if (interaction.transformMode === 'move' || interaction.transformMode === 'groupMove') {
      nextDraft = {
        ...interaction.startDraft,
        dx: interaction.startDraft.dx + point.x - interaction.startPoint.x,
        dy: interaction.startDraft.dy + point.y - interaction.startPoint.y,
      };
    }

    if (interaction.transformMode === 'resize') {
      nextDraft = getResizeTransformDraft(interaction, point, event.shiftKey);
    }

    if (interaction.transformMode === 'rotate') {
      const angle = getAngleFromCenter(interaction.startGeometry.center, point);
      nextDraft = {
        ...interaction.startDraft,
        rotationDeg: normalizeRotation(
          getDraftRotation(interaction.startDraft) + angle - interaction.startAngle
        ),
      };
    }

    transformDraftRef.current = nextDraft;
    setTransformDraft(nextDraft);
  }, [getCanvasPoint]);

  const applyActiveTransform = useCallback((draft = transformDraftRef.current) => runAfterDrawing(() => {
    const currentDoc = docRef.current;
    const selectedLayerIdSetForMove = new Set(selectedLayerIdsRef.current);
    const selectedLayersForMove = currentDoc.layers.filter((candidate) => (
      selectedLayerIdSetForMove.has(candidate.id)
    ));

    if (selectedLayersForMove.length > 1) {
      const dx = Math.round(draft.dx ?? 0);
      const dy = Math.round(draft.dy ?? 0);

      if (dx === 0 && dy === 0) {
        resetTransformDraft();
        return;
      }

      const nextDoc = {
        ...currentDoc,
        layers: currentDoc.layers.map((candidate) => (
          selectedLayerIdSetForMove.has(candidate.id)
            ? translateLayer(candidate, dx, dy)
            : candidate
        )),
      };

      resetTransformDraft();
      commitDocument(nextDoc);
      return;
    }

    if (!hasTransform(draft)) return;

    const layer = getActiveLayer(currentDoc);
    if (!layer) return;

    const nextDoc = updateLayer(currentDoc, layer.id, (candidate) => ({
      ...applyLayerTransform(candidate, draft),
    }));

    resetTransformDraft();
    commitDocument(nextDoc);
  }), [commitDocument, resetTransformDraft, runAfterDrawing]);

  const finishMoveInteraction = useCallback(() => {
    if (interactionRef.current?.type !== 'move') return;

    interactionRef.current = null;
    applyActiveTransform(transformDraftRef.current);
  }, [applyActiveTransform]);

  const startPanInteraction = useCallback((event) => {
    interactionRef.current = {
      type: 'pan',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startOffset: viewOffsetRef.current,
    };
    setIsViewDragging(true);
  }, []);

  const continuePanInteraction = useCallback((event) => {
    const interaction = interactionRef.current;
    if (!interaction || interaction.type !== 'pan') return;

    updateViewOffset({
      x: interaction.startOffset.x + event.clientX - interaction.startClientX,
      y: interaction.startOffset.y + event.clientY - interaction.startClientY,
    });
  }, [updateViewOffset]);

  const finishPanInteraction = useCallback(() => {
    if (interactionRef.current?.type !== 'pan') return;

    interactionRef.current = null;
    setIsViewDragging(false);
  }, []);

  const handlePointerDown = useCallback((event) => {
    if (!hasDocument(docRef.current) || busyRef.current || interactionRef.current) return;

    event.preventDefault();
    // preventDefault also prevents the normal focus change. Explicitly leave
    // inputs (including the color picker) so canvas shortcuts receive the keys.
    event.currentTarget.focus({ preventScroll: true });
    if (busyRef.current) return;
    if (activeTool === TOOLS.TEXT && !isViewPanning) {
      const point = getCanvasPoint(event, false);
      const currentDoc = docRef.current;
      const inBounds = point && point.x >= 0 && point.y >= 0 && point.x <= currentDoc.width && point.y <= currentDoc.height;
      if (textEditingRef.current.isClickAway(inBounds ? point : null)) finishText();
      else if (inBounds) textEditingRef.current.place(point);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);

    if (isViewPanning) {
      startPanInteraction(event);
      return;
    }

    if (isDrawingTool(activeTool)) {
      startStroke(event);
      return;
    }

    if (activeTool === TOOLS.CROP) {
      startCropInteraction(event);
      return;
    }

    if (activeTool === TOOLS.MOVE) {
      startMoveInteraction(event);
    }
  }, [activeTool, finishText, getCanvasPoint, isViewPanning, startCropInteraction, startMoveInteraction, startPanInteraction, startStroke]);

  const handleCanvasDoubleClick = useCallback((event) => {
    if (activeTool !== TOOLS.MOVE || busyRef.current) return;
    const point = getCanvasPoint(event, false);
    const layer = point && findTextAtPoint(docRef.current, point);
    if (layer) startText(layer.id, null, true);
  }, [activeTool, getCanvasPoint, startText]);

  const updateShapeGesture = useCallback((event, interaction, finish) => {
    const current = docRef.current;
    const creating = interaction.type === 'newShape';
    const point = getCanvasPoint(event, creating);
    if (!point) return cancelShape();
    if (finish) interactionRef.current = null;
    if (creating) {
      const shape = { ...interaction.shape, to: point };
      const valid = hasShapeExtent(shape.type, shape.from, point);
      setShapePreview(!finish && valid ? shape : null);
      if (!finish || !valid) return;
      const number = current.layers.filter((layer) => layer.shape?.type === shape.type).length + 1;
      const layer = updateShapeLayer({
        id: createLayerId(), name: `${shapeTool(shape).label} ${number}`,
        visible: true, opacity: 100, transform: [1, 0, 0, 1, 0, 0],
      }, shape);
      commitDocument({ ...current, activeLayerId: layer.id, layers: [...current.layers, layer] });
      updateSelectedLayerIds([layer.id]);
      return;
    }
    const { layer, handle, startPoint, index } = interaction;
    const moved = { x: handle.x + (point.x - startPoint.x), y: handle.y + (point.y - startPoint.y) };
    const next = point.x === startPoint.x && point.y === startPoint.y
      ? layer
      : reshapeLayer(layer, index, transformPoint(invertTransform(layer.transform), moved));
    setReshaped(finish ? null : next);
    if (finish && next !== layer) {
      resetTransformDraft();
      commitDocument(updateLayer(current, layer.id, () => next));
    }
  }, [cancelShape, commitDocument, getCanvasPoint, resetTransformDraft, updateSelectedLayerIds]);

  const handlePointerMove = useCallback((event) => {
    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;

    event.preventDefault();

    if (interaction.type === 'newShape' || interaction.type === 'reshape') {
      return updateShapeGesture(event, interaction, false);
    }
    if (interaction.type === 'stroke') {
      continueStroke(event);
      return;
    }

    if (interaction.type === 'crop') {
      continueCropInteraction(event);
      return;
    }

    if (interaction.type === 'move') {
      continueMoveInteraction(event);
      return;
    }

    if (interaction.type === 'pan') {
      continuePanInteraction(event);
    }
  }, [continueCropInteraction, continueMoveInteraction, continuePanInteraction, continueStroke, updateShapeGesture]);

  const handlePointerUp = useCallback((event) => {
    const interaction = interactionRef.current;
    if (!interaction) {
      if (liveDrawingRef.current.state().paused) liveDrawingRef.current.end();
      return;
    }
    if (interaction.pointerId !== event.pointerId) return;

    event.preventDefault();

    if (interaction.shape && event.type === 'pointercancel') return cancelShape();
    if (interaction.type === 'newShape' || interaction.type === 'reshape') {
      return updateShapeGesture(event, interaction, true);
    }
    if (interaction.type === 'stroke') {
      if (event.type !== 'pointercancel') continueStroke(event);
      finishStroke();
      return;
    }

    if (interaction.type === 'crop') {
      finishCropInteraction();
      return;
    }

    if (interaction.type === 'move') {
      if (interaction.shape) continueMoveInteraction(event);
      finishMoveInteraction();
      return;
    }

    if (interaction.type === 'pan') {
      finishPanInteraction();
    }
  }, [cancelShape, continueMoveInteraction, continueStroke, finishCropInteraction, finishMoveInteraction, finishPanInteraction, finishStroke, updateShapeGesture]);

  const applyCrop = useCallback(() => runPixelOperation('Could not crop image', async (client, isCurrent) => {
    const currentDoc = docRef.current;
    const currentCrop = cropRef.current;
    if (!hasDocument(currentDoc) || !currentCrop) return;
    const safeCrop = cropFromEdges(currentCrop.x, currentCrop.y, currentCrop.x + currentCrop.width, currentCrop.y + currentCrop.height, currentDoc);
    const nextDoc = await client.call('crop', { doc: currentDoc, crop: safeCrop });
    if (!isCurrent()) return;
    setCrop(null); setActiveTool(TOOLS.MOVE); commitDocument(nextDoc);
  }), [commitDocument, runPixelOperation]);

  const applyResize = useCallback(() => runAfterDrawing(() => {
    const currentDoc = docRef.current;
    if (!hasDocument(currentDoc)) return;

    const nextDoc = resizeDocument(currentDoc, resizeDraft.width, resizeDraft.height);
    setActiveTool(TOOLS.MOVE);
    commitDocument(nextDoc);
  }), [commitDocument, resizeDraft.height, resizeDraft.width, runAfterDrawing]);

  const handleRunOcr = useCallback(async () => {
    if (!hasDocument(docRef.current) || busyRef.current) {
      toast({
        title: 'No image available',
        description: 'Import an image before running OCR.',
        status: 'info',
        duration: 2600,
        isClosable: true,
      });
      return;
    }

    try {
      const epoch = editorEpochRef.current;
      const prepared = await runPixelOperation('Could not prepare OCR', async (client) => {
        const sourceDoc = docRef.current;
        return { sourceDoc, input: await client.call('ocrInput', { doc: sourceDoc }) };
      }, { rethrow: true });
      if (!prepared || epoch !== editorEpochRef.current
        || getDocumentVisualSignature(prepared.sourceDoc) !== getDocumentVisualSignature(docRef.current)) return;
      const text = await runOcr(prepared.input);
      toast({
        title: text ? 'OCR complete' : 'No text found',
        description: text
          ? 'Recognized text is ready to copy.'
          : 'OCR finished, but no readable text was detected.',
        status: text ? 'success' : 'info',
        duration: 3000,
        isClosable: true,
      });
    } catch (err) {
      if (err?.name === 'AbortError') return;

      toast({
        title: 'OCR failed',
        description: err?.message || 'Could not recognize text in this image.',
        status: 'error',
        duration: 3500,
        isClosable: true,
      });
    }
  }, [runOcr, runPixelOperation, toast]);

  const handleCopyOcrText = useCallback(async () => {
    const text = ocrText.trim();
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: 'Text copied',
        description: 'Recognized text was copied to the clipboard.',
        status: 'success',
        duration: 2600,
        isClosable: true,
      });
    } catch (err) {
      toast({
        title: 'Copy failed',
        description: 'Could not copy text to the clipboard.',
        status: 'error',
        duration: 3000,
        isClosable: true,
      });
    }
  }, [ocrText, toast]);

  const handleCopySelectedOcrText = useCallback(async () => {
    const text = selectedOcrText.trim();
    if (!text) return;

    try {
      await navigator.clipboard.writeText(text);
      toast({
        title: 'Selection copied',
        description: 'Selected OCR text was copied to the clipboard.',
        status: 'success',
        duration: 2600,
        isClosable: true,
      });
    } catch (err) {
      toast({
        title: 'Copy failed',
        description: 'Could not copy selected text to the clipboard.',
        status: 'error',
        duration: 3000,
        isClosable: true,
      });
    }
  }, [selectedOcrText, toast]);

  const handleCopyTextLayer = useCallback(async (layer) => {
    try {
      await navigator.clipboard.writeText(layer.text.value);
      copiedTextLayerRef.current = layer;
      toast({
        title: 'Text layer copied',
        description: 'Paste to add a copy, or paste the text into another app.',
        status: 'success',
        duration: 2600,
        isClosable: true,
      });
    } catch (err) {
      toast({
        title: 'Copy failed',
        description: 'Could not copy the text layer to the clipboard.',
        status: 'error',
        duration: 3000,
        isClosable: true,
      });
    }
  }, [toast]);

  useEffect(() => {
    const handleCopyShortcut = (event) => {
      if (isEditableShortcutTarget(event.target)) return;
      if ((!event.metaKey && !event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() !== 'c') return;

      if (selectedOcrText.trim()) {
        event.preventDefault();
        handleCopySelectedOcrText();
      } else if (activeTool === TOOLS.MOVE && !hasMultiLayerSelection && isTextLayer(activeLayer) && activeLayer.text.value) {
        event.preventDefault();
        handleCopyTextLayer(activeLayer);
      }
    };

    window.addEventListener('keydown', handleCopyShortcut);
    return () => window.removeEventListener('keydown', handleCopyShortcut);
  }, [activeLayer, activeTool, handleCopySelectedOcrText, handleCopyTextLayer, hasMultiLayerSelection, selectedOcrText]);

  useEffect(() => {
    if (activeTool !== TOOLS.MOVE) return undefined;

    const handleEscape = (event) => {
      if (event.defaultPrevented || event.key !== 'Escape' || busyRef.current || isEditableShortcutTarget(event.target)) return;
      const currentDoc = docRef.current;
      if (!hasDocument(currentDoc)) return;
      if (!currentDoc.activeLayerId && selectedLayerIdsRef.current.length === 0) return;

      event.preventDefault();
      releaseLayerSelection();
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [activeTool, releaseLayerSelection]);

  const resetEditor = useCallback(() => {
    textEditingRef.current?.cancel();
    editorEpochRef.current += 1;
    setPaintEnabled(false);
    setShapePreview(null);
    setReshaped(null);
    liveDrawingRef.current.reset();
    if (displayCanvasRef.current) {
      displayCanvasRef.current.width = 1;
      displayCanvasRef.current.height = 1;
    }
    interactionRef.current?.resolveDone?.();
    interactionRef.current = null;
    renderQueueRef.current.generation += 1;
    renderQueueRef.current.latest = null;
    const previous = rasterClientRef.current;
    rasterClientRef.current = createClient();
    previous.dispose().catch(() => {});
    jobQueueRef.current = Promise.resolve();
    queuedJobsRef.current = 0;
    busyRef.current = false; setIsBusy(false);
    cancelOcr();
    dispatch({ type: 'reset' });
    docRef.current = createEmptyDocument();
    updateSelectedLayerIds([]);
    setCrop(null);
    setActiveTool(TOOLS.MOVE);
    resetTransformDraft();
    resetView();
    resetExportState();
    clearOcr();
  }, [cancelOcr, clearOcr, createClient, resetExportState, resetTransformDraft, resetView, updateSelectedLayerIds]);

  const updateResizeWidth = useCallback((value) => {
    const width = clampDimension(value);
    setResizeDraft((current) => {
      const height = aspectLocked && docRef.current.width > 0
        ? clampDimension(width * docRef.current.height / docRef.current.width)
        : current.height;
      return {
        width,
        height,
        scale: docRef.current.width ? Math.round(width / docRef.current.width * 100) : 100,
      };
    });
  }, [aspectLocked]);

  const updateResizeHeight = useCallback((value) => {
    const height = clampDimension(value);
    setResizeDraft((current) => {
      const width = aspectLocked && docRef.current.height > 0
        ? clampDimension(height * docRef.current.width / docRef.current.height)
        : current.width;
      return {
        width,
        height,
        scale: docRef.current.height ? Math.round(height / docRef.current.height * 100) : 100,
      };
    });
  }, [aspectLocked]);

  const updateResizeScale = useCallback((scale) => {
    setResizeDraft({
      width: clampDimension(docRef.current.width * scale / 100),
      height: clampDimension(docRef.current.height * scale / 100),
      scale,
    });
  }, []);

  const selectLayer = useCallback((layerId, options = {}) => runAfterDrawing(() => {
    const { replaceSelection = true, editText = true } = options;
    dispatch({ type: 'selectLayer', layerId });
    if (replaceSelection) {
      updateSelectedLayerIds([layerId]);
    }
    const layer = docRef.current.layers.find((candidate) => candidate.id === layerId);
    if (isShapeLayer(layer)) setActiveTool(TOOLS.MOVE);
    if (isTextLayer(layer) && editText) {
      setActiveTool(TOOLS.TEXT);
      textEditingRef.current.begin(layerId);
    }
  }), [runAfterDrawing, updateSelectedLayerIds]);

  const toggleLayerSelection = useCallback((layerId, isSelected) => runAfterDrawing(() => {
    const currentLayerIds = selectedLayerIdsRef.current;
    let nextLayerIds = isSelected
      ? getUniqueLayerIds([...currentLayerIds, layerId])
      : currentLayerIds.filter((candidateId) => candidateId !== layerId);

    if (nextLayerIds.length === 0) {
      nextLayerIds = [layerId];
    }

    updateSelectedLayerIds(nextLayerIds);

    if (isSelected) {
      dispatch({ type: 'selectLayer', layerId });
      return;
    }

    if (docRef.current.activeLayerId === layerId) {
      dispatch({ type: 'selectLayer', layerId: nextLayerIds[0] });
    }
  }), [runAfterDrawing, updateSelectedLayerIds]);

  const handleLayerRowClick = useCallback((event, layerId) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) {
      toggleLayerSelection(layerId, !selectedLayerIdsRef.current.includes(layerId));
      return;
    }

    selectLayer(layerId, { editText: !event.target.closest('input') });
  }, [selectLayer, toggleLayerSelection]);

  const handleLayerDragStart = useCallback((event, layerId) => {
    event.stopPropagation();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(LAYER_DRAG_TYPE, layerId);
    setDraggedLayerId(layerId);
    setLayerDropTarget(null);
    selectLayer(layerId, {
      replaceSelection: !selectedLayerIdsRef.current.includes(layerId),
    });
  }, [selectLayer]);

  const handleLayerDragOver = useCallback((event, targetLayerId) => {
    if (!draggedLayerId || draggedLayerId === targetLayerId) return;

    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';

    const rect = event.currentTarget.getBoundingClientRect();
    const placement = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';

    setLayerDropTarget((current) => {
      if (current?.layerId === targetLayerId && current?.placement === placement) {
        return current;
      }

      return {
        layerId: targetLayerId,
        placement,
      };
    });
  }, [draggedLayerId]);

  const handleLayerDrop = useCallback((event, targetLayerId) => {
    const sourceLayerId = draggedLayerId || event.dataTransfer.getData(LAYER_DRAG_TYPE);
    if (!sourceLayerId) return;

    event.preventDefault();
    event.stopPropagation();

    const rect = event.currentTarget.getBoundingClientRect();
    const fallbackPlacement = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    const placement = layerDropTarget?.layerId === targetLayerId
      ? layerDropTarget.placement
      : fallbackPlacement;
    setDraggedLayerId(null);
    setLayerDropTarget(null);
    runAfterDrawing(() => {
      const currentDoc = docRef.current;
      const nextDoc = reorderLayer(currentDoc, sourceLayerId, targetLayerId, placement);
      if (nextDoc !== currentDoc) commitDocument(nextDoc);
    });
  }, [commitDocument, draggedLayerId, layerDropTarget, runAfterDrawing]);

  const handleLayerDragEnd = useCallback(() => {
    setDraggedLayerId(null);
    setLayerDropTarget(null);
  }, []);

  const getOcrWordAtPoint = useCallback((point) => (
    [...ocrWords].reverse().find((word) => isPointInOcrWord(point, word)) || null
  ), [ocrWords]);

  const selectOcrWordsInRect = useCallback((rect) => {
    const selectedWordIds = ocrWords
      .filter((word) => doesRectIntersectOcrWord(rect, word))
      .map((word) => word.id);

    setSelectedOcrWordIds(selectedWordIds);
  }, [ocrWords, setSelectedOcrWordIds]);

  const handleOcrOverlayPointerDown = useCallback((event) => {
    if (!ocrWords.length) return;

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);

    const point = getCanvasPoint(event);
    if (!point) return;

    setOcrDragSelection({
      pointerId: event.pointerId,
      startPoint: point,
      currentPoint: point,
    });
  }, [getCanvasPoint, ocrWords.length]);

  const handleOcrOverlayPointerMove = useCallback((event) => {
    if (!ocrDragSelection || event.pointerId !== ocrDragSelection.pointerId) return;

    event.preventDefault();
    event.stopPropagation();

    const point = getCanvasPoint(event);
    if (!point) return;

    const nextSelection = {
      ...ocrDragSelection,
      currentPoint: point,
    };
    const selectionRect = getSelectionRectFromPoints(
      nextSelection.startPoint,
      nextSelection.currentPoint
    );

    setOcrDragSelection(nextSelection);
    selectOcrWordsInRect(selectionRect);
  }, [getCanvasPoint, ocrDragSelection, selectOcrWordsInRect]);

  const handleOcrOverlayPointerUp = useCallback((event) => {
    if (!ocrDragSelection || event.pointerId !== ocrDragSelection.pointerId) return;

    event.preventDefault();
    event.stopPropagation();

    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch (err) {
      // Pointer capture may already be released by the browser.
    }

    const point = getCanvasPoint(event) || ocrDragSelection.currentPoint;
    const distance = getDistance(ocrDragSelection.startPoint, point);

    if (distance < 4) {
      const word = getOcrWordAtPoint(point);
      setSelectedOcrWordIds(word ? [word.id] : []);
    } else {
      selectOcrWordsInRect(getSelectionRectFromPoints(ocrDragSelection.startPoint, point));
    }

    setOcrDragSelection(null);
  }, [
    getCanvasPoint,
    getOcrWordAtPoint,
    ocrDragSelection,
    selectOcrWordsInRect,
    setSelectedOcrWordIds,
  ]);

  const handleOcrOverlayPointerCancel = useCallback((event) => {
    if (!ocrDragSelection || event.pointerId !== ocrDragSelection.pointerId) return;

    event.preventDefault();
    event.stopPropagation();
    setOcrDragSelection(null);
  }, [ocrDragSelection]);

  const toolCursor = useMemo(() => {
    if (isViewDragging) return 'grabbing';
    if (isViewPanning) return 'grab';
    if (isDrawingTool(activeTool)) return 'crosshair';
    if (activeTool === TOOLS.CROP) return 'crosshair';
    if (activeTool === TOOLS.TEXT) return 'text';
    if (activeTool === TOOLS.MOVE) return 'move';
    return 'default';
  }, [activeTool, isViewDragging, isViewPanning]);

  const activeLayerIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
  const hasOcrText = ocrText.trim().length > 0;
  const hasSelectedOcrText = selectedOcrText.trim().length > 0;
  const ocrSelectionRect = ocrDragSelection
    ? getSelectionRectFromPoints(ocrDragSelection.startPoint, ocrDragSelection.currentPoint)
    : null;
  const drawingStatus = drawingState.paused ? 'Saving strokes—drawing paused'
    : drawingState.preparing ? 'Preparing drawing…'
      : drawingState.pending && !drawingState.drawing ? 'Saving strokes…' : null;

  const docReady = hasDocument(doc);
  const activeLayerIsText = isTextLayer(activeLayer);
  const activeToolItem = TOOLBAR_TOOLS.find((item) => item.tool === activeTool) || TOOLBAR_TOOLS[0];
  const ActiveToolIcon = activeToolItem.icon;
  const layerCountLabel = `${doc.layers.length} layer${doc.layers.length === 1 ? '' : 's'}`;
  const moveScale = Math.round((getDraftScaleX(transformDraft) + getDraftScaleY(transformDraft)) / 2);
  const canExport = docReady && !isBusy && !isExportBusy;
  const openFilePicker = () => fileInputRef.current?.click();
  const copyFromTop = () => handleCopyToPNG(showCopyFeedback);
  const togglePanel = (panelId) => setOpenPanels((current) => ({ ...current, [panelId]: !current[panelId] }));
  const recognizeText = () => {
    setOpenPanels((current) => ({ ...current, ocr: true }));
    handleRunOcr();
  };

  const menus = [
    {
      label: 'File',
      items: [
        { label: 'Import Image…', onClick: openFilePicker },
        { divider: true },
        { label: 'Download PNG', onClick: handleDownloadPNG, isDisabled: !canExport },
        { label: 'Download JPEG', onClick: handleDownloadJPEG, isDisabled: !canExport },
        { divider: true },
        { label: 'Reset Editor', onClick: resetEditor, isDisabled: !docReady && !isBusy, isReset: true },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', command: '⌘Z', onClick: undoDocument, isDisabled: !canUndo },
        { label: 'Redo', command: '⇧⌘Z', onClick: redoDocument, isDisabled: !canRedo },
        { divider: true },
        { label: 'Copy as PNG', onClick: copyFromTop, isDisabled: !canExport },
      ],
    },
    {
      label: 'Image',
      items: [
        { label: 'Crop', command: 'C', onClick: () => chooseTool(TOOLS.CROP), isDisabled: !docReady },
        { label: 'Resize Image', command: 'R', onClick: () => chooseTool(TOOLS.RESIZE), isDisabled: !docReady },
        { divider: true },
        { label: 'Recognize Text', onClick: recognizeText, isDisabled: !docReady || isOcrRunning },
      ],
    },
    {
      label: 'Layer',
      items: [
        { label: 'New Blank Layer', onClick: addBlankLayer, isDisabled: !docReady },
        { label: 'New Image Layer…', onClick: openFilePicker },
        { label: 'New Text Layer', onClick: () => startText(), isDisabled: !docReady },
        { divider: true },
        { label: 'Duplicate Layer', onClick: duplicateActiveLayer, isDisabled: !activeLayer },
        { label: 'Delete Layer', onClick: deleteActiveLayer, isDisabled: !activeLayer },
        { divider: true },
        { label: 'Bring Forward', onClick: () => moveActiveLayer('up'), isDisabled: activeLayerIndex === -1 || activeLayerIndex >= doc.layers.length - 1 },
        { label: 'Send Backward', onClick: () => moveActiveLayer('down'), isDisabled: activeLayerIndex <= 0 },
        { divider: true },
        { label: isShapeLayer(activeLayer) ? 'Convert Shape to Image' : 'Convert Text to Image', onClick: convertLayer, isDisabled: !activeLayerIsText && !isShapeLayer(activeLayer) },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Zoom In', onClick: zoomIn, isDisabled: !docReady || viewZoom >= VIEW_ZOOM_MAX },
        { label: 'Zoom Out', onClick: zoomOut, isDisabled: !docReady || viewZoom <= VIEW_ZOOM_MIN },
        { label: 'Reset Zoom (100%)', onClick: () => runAfterDrawing(resetView), isDisabled: !docReady },
        { divider: true },
        { label: colorMode === 'dark' ? 'Light Interface' : 'Dark Interface', onClick: toggleColorMode },
      ],
    },
    {
      label: 'Window',
      items: PANEL_ITEMS.map((panel) => ({ label: panel.label, isChecked: openPanels[panel.id], onClick: () => togglePanel(panel.id) })),
    },
  ];

  let toolOptions = null;
  let toolActions = null;
  let toolHint = null;
  if (!docReady) {
    toolOptions = <OptionsLabel>Paste, drop, or import an image to start.</OptionsLabel>;
  } else if (isDrawingTool(activeTool)) {
    const drawingShape = isShape(activeTool);
    if (drawingShape) toolHint = SHAPE_HINTS[activeTool] + ' Press Escape to cancel.';
    toolOptions = (
      <>
        {drawingShape && (
          <Checkbox isChecked={paintShapes} isDisabled={!activeLayer?.rasterId} flexShrink={0}
            onChange={(event) => {
              const enabled = event.target.checked;
              cancelShape();
              runAfterDrawing(() => setPaintEnabled(enabled));
            }}>Paint on active layer</Checkbox>
        )}
        {activeTool !== TOOLS.ERASER && (
          <>
            <HStack spacing={2} flexShrink={0}>
              <OptionsLabel>Color</OptionsLabel>
              <ColorSwatchInput aria-label={drawingShape ? 'Drawing color' : 'Brush color'} value={brushColor} onChange={(event) => setBrushColor(event.target.value)} />
            </HStack>
            <OptionsDivider />
          </>
        )}
        <HStack spacing={3} flexShrink={0}>
          <OptionsLabel>{drawingShape ? 'Thickness' : 'Size'}</OptionsLabel>
          <Slider aria-label={drawingShape ? 'Thickness' : 'Brush size'} value={brushSize} min={1} max={MAX_BRUSH_SIZE} onChange={setBrushSize} w={{ base: '96px', sm: '160px' }}>
            <SliderTrack><SliderFilledTrack /></SliderTrack>
            <SliderThumb />
          </Slider>
          <Text fontSize="xs" color="text.muted" w="36px">{brushSize}px</Text>
        </HStack>
      </>
    );
  } else if (activeTool === TOOLS.MOVE && hasMultiLayerSelection) {
    toolOptions = <OptionsLabel>{selectedMoveLayers.length} layers selected. Drag inside the group box to move them together. Press Esc to deselect.</OptionsLabel>;
  } else if (activeTool === TOOLS.MOVE && !activeLayer) {
    toolOptions = <OptionsLabel>Click a layer to select it.</OptionsLabel>;
  } else if (activeTool === TOOLS.MOVE) {
    toolOptions = (
      <>
        <HStack spacing={3} flexShrink={0}>
          <OptionsLabel>Scale</OptionsLabel>
          <Slider
            aria-label="Uniform scale"
            value={moveScale}
            min={10}
            max={300}
            onChange={(scale) => setTransformDraft((current) => ({
              ...current,
              scaleX: scale,
              scaleY: scale,
            }))}
            w="140px"
          >
            <SliderTrack><SliderFilledTrack /></SliderTrack>
            <SliderThumb />
          </Slider>
          <Text fontSize="xs" color="text.muted" w="36px">{moveScale}%</Text>
        </HStack>
        <OptionsDivider />
        <HStack spacing={2} flexShrink={0}>
          <OptionsLabel>Rotation</OptionsLabel>
          <Text fontSize="xs">{Math.round(getDraftRotation(transformDraft))}°</Text>
        </HStack>
      </>
    );
    toolActions = (
      <>
        <Button leftIcon={<X size={14} />} size="xs" variant="ghost" aria-label="Reset transform" onClick={resetTransformDraft} isDisabled={!hasTransform(transformDraft)}>
          Reset
        </Button>
        <Button leftIcon={<Check size={14} />} size="xs" variant="accent" onClick={() => applyActiveTransform(transformDraft)} isDisabled={!hasTransform(transformDraft)}>
          Apply
        </Button>
      </>
    );
    toolHint = isShapeLayer(activeLayer) ? 'Drag the outline to move, square handles to reshape, or the circle to rotate.' : 'Drag inside the box to move, drag handles to resize, and drag just outside the box to rotate. Press Esc to deselect.';
  } else if (activeTool === TOOLS.CROP) {
    toolOptions = (
      <HStack spacing={2} flexShrink={0}>
        <OptionsLabel>Selection</OptionsLabel>
        <Text fontSize="xs">{crop ? `${crop.width} × ${crop.height} px` : 'None'}</Text>
      </HStack>
    );
    toolActions = (
      <>
        <Button leftIcon={<RotateCcw size={14} />} size="xs" variant="ghost" aria-label="Reset crop" onClick={() => setCrop(createDefaultCrop(docRef.current))}>
          Reset
        </Button>
        <Button leftIcon={<Check size={14} />} size="xs" variant="accent" onClick={applyCrop}>
          Apply Crop
        </Button>
      </>
    );
    toolHint = 'Drag the crop box or its handles, then apply it to the whole document.';
  } else if (activeTool === TOOLS.RESIZE) {
    toolOptions = (
      <>
        <HStack spacing={2} flexShrink={0}>
          <OptionsLabel>W</OptionsLabel>
          <Input
            aria-label="Resize width"
            type="number"
            min={MIN_DIMENSION}
            max={MAX_DIMENSION}
            value={resizeDraft.width}
            onChange={(event) => updateResizeWidth(event.target.value)}
            size="xs"
            w="76px"
          />
        </HStack>
        <Tooltip label={aspectLocked ? 'Aspect ratio locked' : 'Aspect ratio unlocked'} hasArrow>
          <IconButton
            aria-label="Lock aspect ratio"
            aria-pressed={aspectLocked}
            icon={aspectLocked ? <Link2 size={14} /> : <Unlink2 size={14} />}
            onClick={() => setAspectLocked((current) => !current)}
            size="xs"
            variant="ghost"
            color={aspectLocked ? 'accent.default' : 'text.muted'}
            bg={aspectLocked ? 'surface.selected' : 'transparent'}
            _hover={{ bg: 'surface.hover' }}
          />
        </Tooltip>
        <HStack spacing={2} flexShrink={0}>
          <OptionsLabel>H</OptionsLabel>
          <Input
            aria-label="Resize height"
            type="number"
            min={MIN_DIMENSION}
            max={MAX_DIMENSION}
            value={resizeDraft.height}
            onChange={(event) => updateResizeHeight(event.target.value)}
            size="xs"
            w="76px"
          />
        </HStack>
        <OptionsDivider />
        <HStack spacing={3} flexShrink={0}>
          <OptionsLabel>Scale</OptionsLabel>
          <Slider aria-label="Resize scale" value={resizeDraft.scale} min={1} max={200} onChange={updateResizeScale} w="120px">
            <SliderTrack><SliderFilledTrack /></SliderTrack>
            <SliderThumb />
          </Slider>
          <Text fontSize="xs" color="text.muted" w="36px">{resizeDraft.scale}%</Text>
        </HStack>
      </>
    );
    toolActions = (
      <Button leftIcon={<Check size={14} />} size="xs" variant="accent" onClick={applyResize}>
        Apply Resize
      </Button>
    );
    toolHint = 'Preview updates as you change dimensions. Apply Resize to save the change.';
  } else if (activeTool === TOOLS.PAN) {
    toolOptions = (
      <HStack spacing={1} flexShrink={0}>
        <ChromeIconButton icon={ZoomOut} label="Zoom out" tooltipPlacement="bottom" onClick={zoomOut} isDisabled={viewZoom <= VIEW_ZOOM_MIN} />
        <Text fontSize="xs" w="44px" textAlign="center">{viewZoom}%</Text>
        <ChromeIconButton icon={ZoomIn} label="Zoom in" tooltipPlacement="bottom" onClick={zoomIn} isDisabled={viewZoom >= VIEW_ZOOM_MAX} />
        <Button size="xs" variant="subtle" onClick={() => runAfterDrawing(resetView)}>100%</Button>
      </HStack>
    );
    toolHint = 'Drag to pan the view. Hold Space with any tool to pan temporarily.';
  } else if (activeTool === TOOLS.TEXT) {
    toolOptions = <OptionsLabel>Click the image to place text, or type in the Properties panel. Enter adds a line, ⌘/Ctrl+Enter or clicking outside the text finishes, and Escape cancels.</OptionsLabel>;
  }

  const canvasPill = {
    position: 'absolute',
    px: 2.5,
    py: 1,
    borderRadius: 'full',
    bg: 'rgba(20, 20, 20, 0.82)',
    color: 'white',
    fontSize: 'xs',
    fontWeight: 'medium',
    boxShadow: 'md',
    pointerEvents: 'none',
  };

  return (
    <Box
      display="flex"
      flexDirection="column"
      h={{ base: 'auto', lg: '100vh' }}
      minH="100vh"
      overflow={{ base: 'visible', lg: 'hidden' }}
      bg="app.bg"
      color="text.primary"
      onDrop={handleDrop}
      onDragOver={(event) => event.preventDefault()}
      aria-busy={isBusy || drawingState.pending || drawingState.preparing}
      data-saving={drawingState.pending ? 'true' : 'false'}
      data-pending-strokes={drawingState.queuedStrokes || 0}
      onKeyDownCapture={(event) => {
        if (busyRef.current && !event.target.closest('[data-editor-reset]')) { event.preventDefault(); event.stopPropagation(); }
      }}
      onPointerDownCapture={(event) => {
        if (busyRef.current && !event.target.closest('canvas, [data-editor-reset]')) { event.preventDefault(); event.stopPropagation(); }
        else if (!event.target.closest('canvas, [data-text-editor], [data-editor-reset]')) textEditingRef.current?.finish();
      }}
      onFocusCapture={(event) => {
        if (!event.target.closest('canvas, [data-text-editor], [data-editor-reset]')) textEditingRef.current?.finish();
      }}
      onClickCapture={(event) => {
        if (busyRef.current && !event.target.closest('[data-editor-reset]')) { event.preventDefault(); event.stopPropagation(); }
      }}
    >
      <Flex
        as="header"
        align="center"
        gap={2}
        minH="44px"
        px={2}
        py={{ base: 1, lg: 0 }}
        wrap="wrap"
        flexShrink={0}
        bg="app.bg"
        borderBottom="1px solid"
        borderColor="panel.border"
      >
        <HStack spacing={2} px={1} flexShrink={0}>
          <Flex
            aria-hidden="true"
            align="center"
            justify="center"
            w="24px"
            h="24px"
            borderRadius="md"
            bgGradient="linear(to-br, #378ef0, #7c5cff)"
            color="white"
          >
            <Aperture size={15} />
          </Flex>
          <Text fontSize="sm" fontWeight="semibold" whiteSpace="nowrap" display={{ base: 'none', md: 'block' }}>
            Clipboard Photo Editor
          </Text>
        </HStack>
        <MenuBar menus={menus} />
        <Flex flex="1" />
        <HStack spacing={1} flexShrink={0}>
          <ChromeIconButton icon={Undo2} label="Undo" tooltipPlacement="bottom" iconSize={17} w="32px" h="32px" onClick={undoDocument} isDisabled={!canUndo} />
          <ChromeIconButton icon={Redo2} label="Redo" tooltipPlacement="bottom" iconSize={17} w="32px" h="32px" onClick={redoDocument} isDisabled={!canRedo} />
          <ChromeIconButton
            icon={RotateCcw}
            label="Reset"
            tooltip="Reset editor"
            tooltipPlacement="bottom"
            iconSize={17}
            w="32px"
            h="32px"
            data-editor-reset="true"
            onClick={resetEditor}
            isDisabled={!docReady && !isBusy}
            _hover={{ bg: 'surface.hover', color: 'text.danger' }}
          />
          <Box w="1px" h="20px" bg="panel.border" mx={1} />
          <ChromeIconButton
            icon={colorMode === 'dark' ? Sun : Moon}
            label={colorMode === 'dark' ? 'Switch to light interface' : 'Switch to dark interface'}
            tooltipPlacement="bottom"
            iconSize={17}
            w="32px"
            h="32px"
            onClick={toggleColorMode}
          />
          <Button leftIcon={<Upload size={15} />} variant="subtle" onClick={openFilePicker}>
            Import
          </Button>
          <Tooltip
            isOpen={Boolean(copyFeedback)}
            label={copyFeedback && (
              <HStack spacing={1}>
                {copyFeedback.status === 'success' && <Check size={14} />}
                <Text>{copyFeedback.label}</Text>
              </HStack>
            )}
            placement="bottom"
            hasArrow
            bg={copyFeedback?.status === 'error' ? 'red.500' : 'green.500'}
            color="white"
          >
            <Button leftIcon={<Copy size={15} />} variant="accent" onClick={copyFromTop} isDisabled={!canExport}>
              Copy as PNG
            </Button>
          </Tooltip>
        </HStack>
      </Flex>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileInputChange}
        style={{ display: 'none' }}
      />

      <Flex
        aria-label="Tool options"
        align="center"
        gap={3}
        minH="40px"
        px={3}
        flexShrink={0}
        bg="chrome.bar"
        borderBottom="1px solid"
        borderColor="panel.border"
        overflowX="auto"
        whiteSpace="nowrap"
      >
        <HStack spacing={2} flexShrink={0} color={docReady ? 'text.primary' : 'text.subtle'}>
          <ActiveToolIcon size={16} />
          <Text fontSize="sm" fontWeight="semibold">{activeToolItem.label}</Text>
        </HStack>
        <OptionsDivider />
        {toolOptions}
        <Box flex="1" minW={2} />
        {toolHint && (
          <Text
            fontSize="xs"
            color="text.subtle"
            display={{ base: 'none', xl: 'block' }}
            flex="0 1 auto"
            minW={0}
            overflow="hidden"
            textOverflow="ellipsis"
            title={toolHint}
          >
            {toolHint}
          </Text>
        )}
        {toolActions && <HStack spacing={2} flexShrink={0}>{toolActions}</HStack>}
      </Flex>

      <Grid
        flex="1"
        minH={0}
        templateColumns={{ base: 'minmax(0, 1fr)', lg: '48px minmax(0, 1fr) 300px' }}
        templateRows={{ base: 'auto', lg: 'minmax(0, 1fr)' }}
      >
        <Flex
          as="nav"
          aria-label="Tools"
          direction={{ base: 'row', lg: 'column' }}
          align="center"
          gap={{ base: 0, sm: 1 }}
          p={{ base: 1, sm: 1.5 }}
          bg="chrome.bar"
          borderRightWidth={{ base: 0, lg: '1px' }}
          borderBottomWidth={{ base: '1px', lg: 0 }}
          borderColor="panel.border"
          overflowX={{ base: 'auto', lg: 'hidden' }}
          overflowY={{ base: 'hidden', lg: 'auto' }}
        >
          {TOOLBAR_TOOLS.map(({ tool, icon, label }) => (
            <ToolButton
              key={tool}
              icon={icon}
              label={label}
              shortcutKeys={TOOL_SHORTCUT_KEYS[tool]}
              isActive={activeTool === tool}
              onClick={() => { shortcutToolRef.current = null; chooseTool(tool); }}
              isDisabled={!docReady}
              isTooltipOpen={flashedTool === tool}
              placement={toolTooltipPlacement}
            />
          ))}
          <Box flex="1" />
          <Tooltip label="Foreground color" placement={toolTooltipPlacement} hasArrow>
            <Box flexShrink={0} p={1}>
              <ColorSwatchInput aria-label="Foreground color" size="28px" value={brushColor} onChange={(event) => setBrushColor(event.target.value)} />
            </Box>
          </Tooltip>
        </Flex>

        <Flex direction="column" minW={0} minH={0} bg="canvas.bg">
          <Flex h="32px" align="flex-end" px={2} flexShrink={0} bg="chrome.bar" borderBottom="1px solid" borderColor="panel.border">
            {docReady && (
              <HStack
                spacing={2}
                h="27px"
                px={3}
                mb="-1px"
                bg="canvas.bg"
                border="1px solid"
                borderColor="panel.border"
                borderBottomColor="canvas.bg"
                borderTopRadius="md"
                fontSize="xs"
              >
                <Box w="6px" h="6px" borderRadius="full" bg="accent.default" />
                <Text whiteSpace="nowrap">Untitled @ {viewZoom}%</Text>
              </HStack>
            )}
          </Flex>

          <Flex
            ref={viewportRef}
            position="relative"
            flex={{ base: 'none', lg: 1 }}
            h={{ base: '58vh', lg: 'auto' }}
            minH={{ base: '58vh', lg: 0 }}
            bg="canvas.bg"
            align="center"
            justify="center"
            overflow="hidden"
            p={{ base: 3, md: 5 }}
          >
            {isBusy && <Box {...canvasPill} top={3} right={3} zIndex={2}>Processing image…</Box>}
            {drawingState.paused && <Box {...canvasPill} top={3} right={3} zIndex={3} bg="rgba(176, 96, 8, 0.94)">Saving strokes—drawing paused. Release the pointer to resume.</Box>}
            {isResizePreview && (
              <Box {...canvasPill} top={3} left={3} zIndex={1}>
                Resize preview: {displayWidth} × {displayHeight} px
              </Box>
            )}
            {!docReady ? (
              <VStack
                spacing={5}
                textAlign="center"
                bg="panel.bg"
                border="1px solid"
                borderColor="panel.border"
                borderRadius="xl"
                boxShadow="0 16px 48px rgba(0, 0, 0, 0.28)"
                p={{ base: 8, md: 10 }}
                w="100%"
                maxW="460px"
              >
                <Flex w="56px" h="56px" borderRadius="xl" align="center" justify="center" bg="surface.selected" color="accent.default">
                  <ImagePlus size={28} />
                </Flex>
                <Box>
                  <Text fontSize="lg" fontWeight="semibold">Paste, drop, or import an image</Text>
                  <Text color="text.muted" fontSize="sm" mt={1}>
                    The first image creates the document. Later imports become new layers.
                  </Text>
                </Box>
                <Button variant="accent" size="md" leftIcon={<Upload size={16} />} onClick={openFilePicker}>
                  Import Image
                </Button>
                <Text fontSize="xs" color="text.subtle">Or press ⌘V / Ctrl+V to paste from your clipboard.</Text>
              </VStack>
            ) : (
              <Box position="absolute" inset={0} lineHeight={0}>
                <Box
                  position="absolute" pointerEvents="none"
                  left={`${viewport.x}px`} top={`${viewport.y}px`} w={`${viewport.width}px`} h={`${viewport.height}px`}
                  {...checkerboard(16)}
                  // No box-shadow here: any shadow under the canvas is repainted with
                  // each live stroke and roughly triples drawing-time paint work.
                />
                <canvas
                  ref={displayCanvasRef}
                  data-editor-display="true"
                  aria-label="Image editing canvas"
                  tabIndex={0}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onLostPointerCapture={(event) => {
                    if (interactionRef.current?.pointerId === event.pointerId) cancelShape();
                  }}
                  onDoubleClick={handleCanvasDoubleClick}
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', cursor: toolCursor, touchAction: 'none', outline: 'none' }}
                />
                {shapePreview && <ShapePreview shape={shapePreview} viewport={viewport} doc={doc} />}
                {activeTool === TOOLS.CROP && <CropOverlay doc={doc} crop={crop} viewport={viewport} />}

                {textEditing.session?.inline && textEditing.layer && (
                  <InlineTextEditor layer={textEditing.layer}
                    matrix={multiplyTransforms([viewport.scale, 0, 0, viewport.scale, viewport.x, viewport.y], textEditing.layer.transform)}
                    onChange={textEditing.update} onKeyDown={handleTextKeyDown} />
                )}

                {ocrWords.length > 0 && (
                  <Box
                    as="svg"
                    aria-label="OCR text selection overlay"
                    viewBox={`0 0 ${doc.width} ${doc.height}`}
                    preserveAspectRatio="none"
                    position="absolute"
                    left={`${viewport.x}px`} top={`${viewport.y}px`}
                    w={`${viewport.width}px`} h={`${viewport.height}px`}
                    pointerEvents={isViewPanning ? 'none' : 'auto'}
                    cursor="text"
                    touchAction="none"
                    onPointerDown={handleOcrOverlayPointerDown}
                    onPointerMove={handleOcrOverlayPointerMove}
                    onPointerUp={handleOcrOverlayPointerUp}
                    onPointerCancel={handleOcrOverlayPointerCancel}
                  >
                    {ocrWords.map((word) => {
                      const rect = getWordRect(word);
                      const isSelected = selectedOcrWordIdSet.has(word.id);

                      return (
                        <rect
                          key={word.id}
                          x={rect.x}
                          y={rect.y}
                          width={rect.width}
                          height={rect.height}
                          rx={2}
                          fill={isSelected ? 'rgba(37, 99, 235, 0.28)' : 'rgba(59, 130, 246, 0.08)'}
                          stroke={isSelected ? '#1d4ed8' : 'rgba(37, 99, 235, 0.58)'}
                          strokeWidth={isSelected ? 2 : 1}
                          vectorEffect="non-scaling-stroke"
                        />
                      );
                    })}

                    {ocrSelectionRect && (
                      <rect
                        x={ocrSelectionRect.x}
                        y={ocrSelectionRect.y}
                        width={ocrSelectionRect.width}
                        height={ocrSelectionRect.height}
                        fill="rgba(37, 99, 235, 0.16)"
                        stroke="#1d4ed8"
                        strokeWidth={1.5}
                        strokeDasharray="5 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                  </Box>
                )}
              </Box>
            )}
          </Flex>

          <Flex
            align="center"
            gap={2}
            minH="30px"
            px={2}
            flexShrink={0}
            wrap="wrap"
            bg="chrome.bar"
            borderTop="1px solid"
            borderColor="panel.border"
            fontSize="xs"
            color="text.muted"
          >
            <HStack spacing={0.5}>
              <ChromeIconButton icon={ZoomOut} label="Zoom out" iconSize={14} w="24px" h="24px" minW="24px" onClick={zoomOut} isDisabled={!docReady || viewZoom <= VIEW_ZOOM_MIN} />
              <Text w="40px" textAlign="center" color="text.primary">{viewZoom}%</Text>
              <ChromeIconButton icon={ZoomIn} label="Zoom in" iconSize={14} w="24px" h="24px" minW="24px" onClick={zoomIn} isDisabled={!docReady || viewZoom >= VIEW_ZOOM_MAX} />
              <Tooltip label="Reset zoom to 100%" hasArrow>
                <Button
                  aria-label="Reset zoom to 100%"
                  onClick={() => runAfterDrawing(resetView)}
                  isDisabled={!docReady}
                  size="xs"
                  variant="ghost"
                  h="24px"
                  px={2}
                  fontWeight="normal"
                  color="text.muted"
                >
                  100%
                </Button>
              </Tooltip>
            </HStack>
            <Box w="1px" h="14px" bg="panel.border" />
            <Text data-document-size={docReady ? `${doc.width}x${doc.height}` : undefined} whiteSpace="nowrap">
              {docReady ? `${doc.width} × ${doc.height} px` : 'No document'}
            </Text>
            <Box w="1px" h="14px" bg="panel.border" />
            <Text whiteSpace="nowrap">{layerCountLabel}</Text>
            {isBusy && <Text color="accent.default" role="status">Processing image…</Text>}
            {!isBusy && drawingStatus && <Text color="accent.default" role="status">{drawingStatus}</Text>}
            <Box flex="1" />
            <Text color="text.subtle" whiteSpace="nowrap">by Alex Zidros</Text>
          </Flex>
        </Flex>

        <Box
          as="aside"
          aria-label="Panels"
          minW={0}
          minH={0}
          bg="panel.bg"
          borderLeftWidth={{ base: 0, lg: '1px' }}
          borderTopWidth={{ base: '1px', lg: 0 }}
          borderColor="panel.border"
          overflowY={{ base: 'visible', lg: 'auto' }}
        >
          <Panel title="Properties" isOpen={openPanels.properties} onToggle={() => togglePanel('properties')}>
            {!docReady && (
              <Text color="text.muted" fontSize="sm">Import an image to enable the editor tools.</Text>
            )}
            {docReady && activeTool === TOOLS.TEXT && (
              <TextControls editing={textEditing} onDone={finishText} onCancel={cancelText}
                canEdit={activeLayerIsText} onEdit={() => startText(activeLayer.id)}
                onNew={() => startText()} onConvert={convertLayer} onKeyDown={handleTextKeyDown} />
            )}
            {docReady && activeTool !== TOOLS.TEXT && (hasMultiLayerSelection ? (
              <Text color="text.muted" fontSize="sm">{selectedMoveLayers.length} layers selected</Text>
            ) : !activeLayer ? (
              <Text color="text.muted" fontSize="sm">No layer selected. Click a layer on the canvas or in the Layers panel.</Text>
            ) : (
              <VStack align="stretch" spacing={4}>
                <LayerSummary layer={activeLayer} />
                {isShapeLayer(activeLayer) && (
                  <ShapeProperties shape={activeLayer.shape} maxSize={MAX_BRUSH_SIZE}
                    onPreview={previewShapeStyle} onFinish={finishShapeStyle} onConvert={convertLayer} />
                )}
                {activeLayerIsText && (
                  <VStack align="stretch" spacing={2}>
                    <Button variant="subtle" onClick={() => startText(activeLayer.id)}>Edit text</Button>
                    <Button variant="subtle" onClick={convertLayer}>Convert to image layer</Button>
                    <Text fontSize="xs" color="text.muted">Convert to draw on or erase this text, or draw on a separate blank layer.</Text>
                  </VStack>
                )}
              </VStack>
            ))}
          </Panel>

          <Panel
            title="Layers"
            meta={layerCountLabel}
            isOpen={openPanels.layers}
            onToggle={() => togglePanel('layers')}
            footer={(
              <>
                <ChromeIconButton icon={ImagePlus} label="Add image layer" onClick={openFilePicker} />
                <ChromeIconButton icon={Plus} label="Add blank layer" onClick={addBlankLayer} isDisabled={!docReady} />
                <ChromeIconButton icon={Copy} label="Duplicate layer" onClick={duplicateActiveLayer} isDisabled={!activeLayer} />
                <ChromeIconButton icon={ArrowUp} label="Move layer up" onClick={() => moveActiveLayer('up')} isDisabled={activeLayerIndex === -1 || activeLayerIndex >= doc.layers.length - 1} />
                <ChromeIconButton icon={ArrowDown} label="Move layer down" onClick={() => moveActiveLayer('down')} isDisabled={activeLayerIndex <= 0} />
                <ChromeIconButton icon={Trash2} label="Delete layer" onClick={deleteActiveLayer} isDisabled={!activeLayer} _hover={{ bg: 'surface.hover', color: 'text.danger' }} />
              </>
            )}
          >
            {!docReady ? (
              <Text color="text.muted" fontSize="sm">Layers appear after importing an image.</Text>
            ) : (
              <>
                <HStack spacing={3} mb={3}>
                  <OptionsLabel>Opacity</OptionsLabel>
                  <Slider
                    aria-label="Layer opacity"
                    onKeyUp={() => activeLayer && commitLayerField(activeLayer.id, 'opacity')}
                    value={activeLayer?.opacity ?? 100}
                    min={0}
                    max={100}
                    isDisabled={!activeLayer}
                    onChange={(opacity) => activeLayer && updateLayerMeta(activeLayer.id, { opacity }, false)}
                    onChangeEnd={(opacity) => activeLayer && updateLayerMeta(activeLayer.id, { opacity }, true)}
                  >
                    <SliderTrack><SliderFilledTrack /></SliderTrack>
                    <SliderThumb />
                  </Slider>
                  <Text fontSize="xs" color="text.muted" w="36px" textAlign="right">{activeLayer?.opacity ?? 100}%</Text>
                </HStack>
                <VStack align="stretch" spacing={0.5} maxH="34vh" overflowY="auto" mx={-1}>
                  {[...doc.layers].reverse().map((layer) => {
                    const ShapeIcon = isShapeLayer(layer) && shapeTool(layer.shape).icon;
                    const isActive = layer.id === doc.activeLayerId;
                    const isSelectedForMove = selectedLayerIdSet.has(layer.id);
                    const isDragging = layer.id === draggedLayerId;
                    const isDropBefore = layerDropTarget?.layerId === layer.id &&
                      layerDropTarget?.placement === 'before';
                    const isDropAfter = layerDropTarget?.layerId === layer.id &&
                      layerDropTarget?.placement === 'after';
                    return (
                      <Flex
                        key={layer.id}
                        data-layer-row="true"
                        data-layer-id={layer.id}
                        aria-current={isActive ? 'true' : undefined}
                        align="center"
                        gap={1.5}
                        h="44px"
                        px={1}
                        borderRadius="md"
                        bg={isActive ? 'surface.selected' : isSelectedForMove ? 'surface.grouped' : 'transparent'}
                        _hover={{ bg: isActive ? 'surface.selected' : 'surface.hover' }}
                        boxShadow={
                          isDropBefore
                            ? 'inset 0 2px 0 var(--chakra-colors-accent-default)'
                            : isDropAfter
                              ? 'inset 0 -2px 0 var(--chakra-colors-accent-default)'
                              : undefined
                        }
                        opacity={isDragging ? 0.55 : 1}
                        onClick={(event) => handleLayerRowClick(event, layer.id)}
                        onDragOver={(event) => handleLayerDragOver(event, layer.id)}
                        onDrop={(event) => handleLayerDrop(event, layer.id)}
                        cursor="pointer"
                      >
                        <ChromeIconButton
                          icon={layer.visible ? Eye : EyeOff}
                          label={layer.visible ? 'Hide layer' : 'Show layer'}
                          tooltipPlacement="left"
                          iconSize={15}
                          color={layer.visible ? 'text.primary' : 'text.subtle'}
                          onClick={(event) => {
                            event.stopPropagation();
                            updateLayerMeta(layer.id, { visible: !layer.visible }, true);
                          }}
                        />
                        <LayerThumbnail layer={layer} client={rasterClientRef.current} suspended={drawingState.pending || drawingState.preparing} />
                        <Input
                          value={layer.name}
                          aria-label={`Layer name: ${layer.name}`}
                          variant="unstyled"
                          size="sm"
                          flex={1}
                          minW={0}
                          h="26px"
                          px={1.5}
                          borderRadius="sm"
                          fontWeight={isActive ? 'semibold' : 'normal'}
                          _focus={{ bg: 'field.bg', boxShadow: '0 0 0 1px var(--chakra-colors-accent-default)' }}
                          onChange={(event) => updateLayerMeta(layer.id, { name: event.target.value }, false)}
                          onBlur={() => commitLayerField(layer.id, 'name')}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur();
                          }}
                        />
                        {ShapeIcon && (
                          <Tooltip label={shapeTool(layer.shape).label + ' layer'} hasArrow>
                            <Flex flexShrink={0} color="text.muted"><ShapeIcon size={14} /></Flex>
                          </Tooltip>
                        )}
                        {isTextLayer(layer) && (
                          <Tooltip label="Text layer" hasArrow>
                            <Flex flexShrink={0} color="text.muted"><Type size={14} /></Flex>
                          </Tooltip>
                        )}
                        <Checkbox
                          aria-label={`Select ${layer.name} for move`}
                          isChecked={isSelectedForMove}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) => toggleLayerSelection(layer.id, event.target.checked)}
                        />
                        <Tooltip label="Drag to reorder" hasArrow>
                          <Box
                            aria-label="Drag layer"
                            color="text.subtle"
                            cursor={isDragging ? 'grabbing' : 'grab'}
                            display="flex"
                            alignItems="center"
                            justifyContent="center"
                            flexShrink={0}
                            h="32px"
                            w="16px"
                            draggable
                            onClick={(event) => event.stopPropagation()}
                            onDragStart={(event) => handleLayerDragStart(event, layer.id)}
                            onDragEnd={handleLayerDragEnd}
                          >
                            <GripVertical size={14} />
                          </Box>
                        </Tooltip>
                      </Flex>
                    );
                  })}
                </VStack>
              </>
            )}
          </Panel>

          <Panel
            title="Text Recognition"
            isOpen={openPanels.ocr}
            onToggle={() => togglePanel('ocr')}
            actions={(
              <HStack spacing={1.5}>
                <Tooltip
                  label="OCR runs locally in your browser against the current canvas. The image is not uploaded; only the OCR engine and English language data may download and cache in your browser."
                  hasArrow
                  placement="top"
                >
                  <Box
                    as="span"
                    display="inline-flex"
                    alignItems="center"
                    color="text.subtle"
                    cursor="help"
                    tabIndex={0}
                  >
                    <Info size={14} />
                  </Box>
                </Tooltip>
                <Badge fontSize="10px" variant="subtle">English</Badge>
              </HStack>
            )}
          >
            {!docReady ? (
              <Text color="text.muted" fontSize="sm">
                Import an image to enable OCR.
              </Text>
            ) : (
              <VStack align="stretch" spacing={3}>
                <HStack>
                  <Button
                    leftIcon={<ScanText size={15} />}
                    variant="accent"
                    onClick={handleRunOcr}
                    isLoading={isOcrRunning}
                    loadingText="Reading"
                    isDisabled={isOcrRunning}
                    flex={1}
                  >
                    Run OCR
                  </Button>
                  <Button
                    leftIcon={isOcrRunning ? <X size={15} /> : <Trash2 size={15} />}
                    variant="subtle"
                    onClick={isOcrRunning ? cancelOcr : clearOcr}
                    isDisabled={!isOcrRunning && !hasOcrText && !ocrError}
                  >
                    {isOcrRunning ? 'Cancel' : 'Clear'}
                  </Button>
                </HStack>

                {(isOcrRunning || ocrStatus === 'succeeded' || ocrStatus === 'canceled') && (
                  <Box>
                    <HStack justify="space-between" mb={1} fontSize="xs" color="text.muted">
                      <Text>{ocrStatusLabel || 'Ready'}</Text>
                      {isOcrRunning && <Text>{ocrProgress}%</Text>}
                      {!isOcrRunning && ocrConfidence !== null && <Text>{ocrConfidence}% confidence</Text>}
                    </HStack>
                    {isOcrRunning && (
                      <Progress value={ocrProgress} size="xs" borderRadius="full" />
                    )}
                  </Box>
                )}

                {ocrError && (
                  <Text color="text.danger" fontSize="sm">
                    {ocrError}
                  </Text>
                )}

                <Textarea
                  value={ocrText}
                  onChange={(event) => setOcrText(event.target.value)}
                  placeholder="Recognized text"
                  minH="132px"
                  resize="vertical"
                  fontFamily="mono"
                  fontSize="xs"
                />

                {selectedOcrWordIds.length > 0 && (
                  <HStack justify="space-between">
                    <Text fontSize="xs" color="text.muted">
                      {selectedOcrWordIds.length} word{selectedOcrWordIds.length === 1 ? '' : 's'} selected
                    </Text>
                    <Button size="xs" variant="ghost" onClick={clearOcrSelection}>
                      Clear Selection
                    </Button>
                  </HStack>
                )}

                <HStack spacing={2}>
                  <Button
                    leftIcon={<Copy size={15} />}
                    variant="subtle"
                    onClick={handleCopySelectedOcrText}
                    isDisabled={!hasSelectedOcrText}
                    flex={1}
                  >
                    Copy Selection
                  </Button>
                  <Button
                    leftIcon={<Copy size={15} />}
                    variant="subtle"
                    onClick={handleCopyOcrText}
                    isDisabled={!hasOcrText}
                    flex={1}
                  >
                    Copy All Text
                  </Button>
                </HStack>
              </VStack>
            )}
          </Panel>

          <Panel title="Export" isOpen={openPanels.export} onToggle={() => togglePanel('export')}>
            {docReady ? (
              <ExportControls />
            ) : (
              <Text color="text.muted" fontSize="sm">
                Import an image to enable copy and download controls.
              </Text>
            )}
          </Panel>
        </Box>
      </Grid>
    </Box>
  );
}

export default UnifiedPhotoEditor;
