import { cloneLayer, cropDocument, findLayerAtPoint, resizeDocument } from './editorLayers';
import { drawShape, hasShapeExtent, reshapeLayer, shapeGeometry, shapeHandles, updateShapeLayer } from './drawingShapes';

const start = { x: 100, y: 60 };

test('a line is a single open segment and ignores a subpixel drag', () => {
  const end = { x: 30, y: 60 };
  expect(shapeGeometry('line', start, end, 5).segments).toEqual([[start, end]]);
  expect(hasShapeExtent('line', start, end)).toBe(true);
  expect(hasShapeExtent('line', start, { x: 100.4, y: 60.1 })).toBe(false);
});

test.each([{ x: 100, y: 0 }, { x: 200, y: 60 }, { x: 1, y: 90 }, { x: 101, y: 61 }])(
  'both wings of an arrow point back along its shaft from %o', (end) => {
    const { segments } = shapeGeometry('arrow', start, end, 20);
    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual([start, end]);
    const dx = start.x - end.x;
    const dy = start.y - end.y;
    const sides = segments.slice(1).map(([tip, wing]) => {
      expect(tip).toEqual(end);
      const x = wing.x - end.x;
      const y = wing.y - end.y;
      expect(x * dx + y * dy).toBeGreaterThan(0);
      expect(Math.hypot(x, y)).toBeLessThan(Math.hypot(dx, dy));
      return x * dy - y * dx;
    });
    expect(sides[0]).toBeCloseTo(-sides[1]);
    expect(sides[0]).not.toBe(0);
  }
);

test('rectangles normalize reverse drags and stroke a rounded, empty outline', () => {
  const end = { x: 20, y: 40 };
  const rectangle = shapeGeometry('rectangle', start, end, 12);
  expect(rectangle.rect).toEqual(shapeGeometry('rectangle', end, start, 12).rect);
  const ctx = { beginPath: jest.fn(), roundRect: jest.fn(), stroke: jest.fn(), fill: jest.fn() };
  drawShape(ctx, rectangle);
  expect(ctx.roundRect).toHaveBeenCalledWith(20, 40, 80, 20, 5);
  expect(ctx.stroke).toHaveBeenCalledTimes(1);
  expect(ctx.fill).not.toHaveBeenCalled();
  expect(hasShapeExtent('rectangle', start, { x: 20, y: 60 })).toBe(false);
});

const rectangle = updateShapeLayer({
  visible: true, opacity: 100, transform: [0, 1, -1, 0, 100, 10],
}, { type: 'rectangle', from: start, to: { x: 20, y: 10 }, size: 4, color: '#000000' });

test.each([0, 1, 2, 3])('dragging corner %i preserves the opposite corner across a flip', (index) => {
  const opposite = (index + 2) % 4;
  const anchor = shapeHandles(rectangle.shape)[opposite];
  const point = { x: anchor.x === 20 ? 5 : 120, y: anchor.y === 10 ? 0 : 70 };
  const handles = shapeHandles(reshapeLayer(rectangle, index, point).shape);
  expect(handles[index]).toEqual(point);
  expect(handles[opposite]).toEqual(anchor);
});

test('rotated outlines allow click-through and remain editable after crop and resize', () => {
  const doc = { width: 200, height: 200, layers: [rectangle] };
  expect(findLayerAtPoint(doc, { x: 40, y: 70 })).toBe(rectangle);
  expect(findLayerAtPoint(doc, { x: 65, y: 70 })).toBeUndefined();
  const cropped = cropDocument(doc, { x: 10, y: 10, width: 150, height: 150 });
  const resized = resizeDocument(cropped, 300, 300);
  expect(findLayerAtPoint(resized, { x: 60, y: 120 }).shape).toEqual(rectangle.shape);
});

test('changing a duplicate stroke recomputes bounds independently', () => {
  const copy = updateShapeLayer(cloneLayer(rectangle), { size: 10 });
  expect(copy.shape.from).not.toBe(rectangle.shape.from);
  expect(copy.sourceBounds).toEqual({ x: 15, y: 5, width: 90, height: 60 });
  expect(rectangle.sourceBounds.x).toBe(18);
});
