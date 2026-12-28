import React, { useEffect, useRef } from 'react';
import { Button, HStack, Slider, SliderFilledTrack, SliderThumb, SliderTrack, Text, VStack } from '@chakra-ui/react';
import { shapeGeometry } from '../utils/drawingShapes';
import { ColorSwatchInput, OptionsLabel } from './EditorChrome';

export const ShapePreview = ({ shape, viewport, doc }) => {
  const { type, from, to, size, color } = shape;
  const { rect, segments } = shapeGeometry(type, from, to, size);
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${doc.width} ${doc.height}`}
      style={{ position: 'absolute', pointerEvents: 'none', left: viewport.x, top: viewport.y,
        width: viewport.width, height: viewport.height, overflow: 'hidden' }}
      stroke={color} strokeWidth={size} strokeLinecap="round" fill="none">
      {rect ? <rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} rx={rect.radius} />
        : <path d={segments.map(([a, b]) => `M${a.x} ${a.y} L${b.x} ${b.y}`).join(' ')} />}
    </svg>
  );
};

export const ShapeProperties = ({ shape, maxSize, onPreview, onFinish, onConvert }) => {
  const swatch = useRef(null);
  // React fires onChange for each live color sample. The native change
  // event marks the end of a picker session.
  useEffect(() => {
    const element = swatch.current;
    element.addEventListener('change', onFinish);
    return () => element.removeEventListener('change', onFinish);
  }, [onFinish]);
  return (
    <VStack align="stretch" spacing={3}>
      <HStack justify="space-between" ref={swatch}>
        <OptionsLabel>Shape color</OptionsLabel>
        <ColorSwatchInput aria-label="Shape color" size="28px" value={shape.color}
          onChange={(event) => onPreview({ color: event.target.value })} onBlur={onFinish} />
      </HStack>
      <HStack>
        <OptionsLabel>Thickness</OptionsLabel>
        <Slider aria-label="Shape thickness" min={1} max={maxSize} value={shape.size}
          onChange={(size) => onPreview({ size })} onChangeEnd={onFinish} onKeyUp={onFinish} onBlur={onFinish}>
          <SliderTrack><SliderFilledTrack /></SliderTrack>
          <SliderThumb />
        </Slider>
        <Text fontSize="xs" color="text.muted">{shape.size}px</Text>
      </HStack>
      <Button variant="subtle" onClick={onConvert}>Convert to image layer</Button>
    </VStack>
  );
};
