export const SHAPES = {
  ARROW: 'arrow',
  LINE: 'line',
  RECTANGLE: 'rectangle',
};

export const isShape = (tool) => Object.values(SHAPES).includes(tool);

// Work in document pixels. A click, or dragging back to the anchor, leaves no dot.
export const hasShapeExtent = (type, from, to) => {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return type === SHAPES.RECTANGLE ? dx >= 1 && dy >= 1 : Math.hypot(dx, dy) >= 1;
};

// Segments also describe the outline to the tile picker. Rounded corners never
// extend farther than their radius from those edges.
export const shapeGeometry = (type, from, to, size) => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (type === SHAPES.RECTANGLE) {
    const width = Math.abs(dx);
    const height = Math.abs(dy);
    const a = { x: to.x, y: from.y };
    const b = { x: from.x, y: to.y };
    return {
      segments: [[from, a], [a, to], [to, b], [b, from]],
      rect: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width, height,
        radius: Math.min(size, width / 4, height / 4) },
    };
  }

  const segments = [[from, to]];
  if (type === SHAPES.ARROW) {
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      // Keep the open head legible with a thin pen and inside a short shaft.
      const head = Math.min(Math.max(8, size * 3), length * 0.45);
      const x = dx / length * head;
      const y = dy / length * head;
      for (const side of [-0.75, 0.75]) {
        segments.push([to, { x: to.x - x + side * y, y: to.y - y - side * x }]);
      }
    }
  }
  return { segments };
};

// Both the live preview and the native-resolution worker stroke one path, so
// overlapping arrowhead segments have the same antialiasing in both places.
export const drawShape = (ctx, { segments, rect }) => {
  ctx.beginPath();
  if (rect) {
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, rect.radius);
  } else {
    for (const [from, to] of segments) {
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
    }
  }
  ctx.stroke();
};

export const isShapeLayer = (layer) => layer?.type === 'shape';

export const updateShapeLayer = (layer, changes) => {
  const shape = { ...layer.shape, ...changes };
  const { type, from, to, size } = shape;
  const points = shapeGeometry(type, from, to, size).segments.flat();
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.floor(Math.min(...xs) - size / 2);
  const y = Math.floor(Math.min(...ys) - size / 2);
  const width = Math.ceil(Math.max(...xs) + size / 2) - x;
  const height = Math.ceil(Math.max(...ys) + size / 2) - y;
  return { ...layer, type: 'shape', shape, sourceBounds: { x, y, width, height } };
};

export const drawShapeLayer = (ctx, { shape }) => {
  const { type, from, to, size, color } = shape;
  ctx.lineWidth = size;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  drawShape(ctx, shapeGeometry(type, from, to, size));
};

export const shapeHandles = ({ type, from, to }) => type === SHAPES.RECTANGLE
  ? [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }]
  : [from, to];

export const reshapeLayer = (layer, index, point) => {
  const { type, from, to } = layer.shape;
  const start = { ...from };
  const end = { ...to };
  if (type === SHAPES.RECTANGLE) {
    // Each corner owns one horizontal and one vertical coordinate.
    (index === 0 || index === 3 ? start : end).x = point.x;
    (index === 0 || index === 1 ? start : end).y = point.y;
  } else {
    Object.assign(index === 0 ? start : end, point);
  }
  if (!hasShapeExtent(type, start, end) || (start.x === from.x && start.y === from.y && end.x === to.x && end.y === to.y)) return layer;
  return updateShapeLayer(layer, { from: start, to: end });
};

// Distance to the actual path, including rounded corners and both arrow wings.
export const hitsShape = ({ type, from, to, size }, point, tolerance = 0) => {
  const { segments, rect } = shapeGeometry(type, from, to, size);
  const reach = size / 2 + tolerance;
  if (rect) {
    const { x, y, width, height, radius } = rect;
    const dx = Math.abs(point.x - x - width / 2) - width / 2 + radius;
    const dy = Math.abs(point.y - y - height / 2) - height / 2 + radius;
    const distance = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
    return Math.abs(distance - radius) <= reach;
  }
  return segments.some(([a, b]) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy) <= reach;
  });
};
