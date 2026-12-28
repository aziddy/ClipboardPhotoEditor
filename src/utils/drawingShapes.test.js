import { drawShape, hasShapeExtent, shapeGeometry } from './drawingShapes';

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
