import React, { useState, useCallback } from 'react';
import { Box, HStack, Text } from '@chakra-ui/react';

const QualitySlider = ({ initialValue = 90, onQualityChange }) => {
  const [value, setValue] = useState(initialValue);

  const handleChange = useCallback((e) => {
    const newValue = parseInt(e.target.value);
    setValue(newValue);
  }, []);

  const handleEnd = useCallback((e) => {
    const newValue = parseInt(e.target.value);
    setValue(newValue);
    onQualityChange(newValue);
  }, [onQualityChange]);

  return (
    <Box w="100%">
      <HStack justify="space-between" mb={2}>
        <Text fontSize="xs" fontWeight="semibold" color="text.muted">JPEG quality</Text>
        <Text fontSize="xs" color="text.muted">{value}%</Text>
      </HStack>
      <Box
        as="input"
        type="range"
        aria-label="JPEG quality"
        min="10"
        max="100"
        value={value}
        onChange={handleChange}
        onMouseUp={handleEnd}
        onTouchEnd={handleEnd}
        display="block"
        w="100%"
        cursor="pointer"
        sx={{ accentColor: 'var(--chakra-colors-accent-default)' }}
      />
    </Box>
  );
};

export default QualitySlider; 