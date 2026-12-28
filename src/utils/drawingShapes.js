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
