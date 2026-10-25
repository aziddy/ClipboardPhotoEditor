import { useState, useCallback, useEffect, useRef } from 'react';
import {
  Box,
  Button,
  VStack,
  Text,
  HStack,
  Tooltip,
} from '@chakra-ui/react';
import { 
  calculateImageSize,
  copyImageBlob,
  downloadImageBlob
} from './imageExport';
import QualitySlider from './QualitySlider';

/**
 * Format size display to show KB in brackets when under 1MB
 * @param {string} sizeInMB - Size in MB as string
 * @returns {string} - Formatted size string
 */
const formatSizeDisplay = (sizeInMB) => {
  if (sizeInMB == null) return '—';
  const size = parseFloat(sizeInMB);
  if (size < 1 && size > 0) {
    const sizeInKB = (size * 1024).toFixed(1);
    return `${sizeInMB} MB (${sizeInKB} KB)`;
  }
  return `${sizeInMB} MB`;
};

/**
 * Custom hook that provides image export functionality and UI components
 * @param {function|object} canvasSource - Either a canvas ref or a function that returns a canvas
 * @param {function} toast - Toast notification function
 * @param {string} downloadPrefix - Prefix for downloaded filenames (e.g., 'cropped', 'resized', 'drawn')
 * @returns {object} - Object containing state, handlers, and UI components
 */
export const useImageExportControls = (canvasSource, toast, downloadPrefix = 'edited', { automaticSizeUpdates = true } = {}) => {
  const [outputSizes, setOutputSizes] = useState({ png: null, jpg: null });
  const [jpegQuality, setJpegQuality] = useState(90);
  const [isExportBusy, setIsExportBusy] = useState(false);
  const generationRef = useRef(0);
  const revisionRef = useRef(canvasSource?.revision ?? canvasSource);
  const sizeRevisionsRef = useRef({ png: null, jpg: null });
  const qualityRef = useRef(jpegQuality);
  const jobsRef = useRef(new Map());
  const busyCountRef = useRef(0);
  const revision = canvasSource?.revision ?? canvasSource;
  revisionRef.current = revision;
  qualityRef.current = jpegQuality;

  useEffect(() => {
    setOutputSizes((current) => ({
      png: sizeRevisionsRef.current.png === revision ? current.png : null,
      jpg: sizeRevisionsRef.current.jpg === revision ? current.jpg : null,
    }));
  }, [revision]);
  useEffect(() => {
    sizeRevisionsRef.current.jpg = null;
    setOutputSizes((current) => ({ ...current, jpg: null }));
  }, [jpegQuality]);
  useEffect(() => () => {
    generationRef.current += 1;
    jobsRef.current.clear();
  }, []);

  const getCurrentRevision = useCallback(() => (
    typeof canvasSource?.getRevision === 'function' ? canvasSource.getRevision() : revisionRef.current
  ), [canvasSource]);

  const getExport = useCallback((format, quality) => {
    const generation = generationRef.current;
    const requestedRevision = typeof canvasSource?.getRevision === 'function' ? canvasSource.getRevision() : revision;
    const key = `${format}:${quality}`;
    const existing = jobsRef.current.get(key);
    if (existing?.revision === requestedRevision && existing.generation === generation) return existing.promise;
    const promise = (async () => {
      let blob;
      let exportedRevision = requestedRevision;
      if (typeof canvasSource?.exportBlob === 'function') {
        const result = await canvasSource.exportBlob(format, quality);
        // A provider can first persist pending edits. Its returned revision names
        // the pixels actually encoded, which can differ from the click's revision.
        if (result && typeof result === 'object' && 'blob' in result && 'revision' in result) {
          blob = result.blob;
          exportedRevision = result.revision;
        } else blob = result;
      } else {
        const canvas = await (typeof canvasSource === 'function' ? canvasSource() : canvasSource?.current);
        blob = (await calculateImageSize(canvas, format, quality)).blob;
      }
      if (!blob) throw new Error('No image is available to export.');
      if (generation === generationRef.current && exportedRevision === getCurrentRevision() && (format === 'image/png' || quality === qualityRef.current / 100)) {
        const type = format === 'image/png' ? 'png' : 'jpg';
        sizeRevisionsRef.current[type] = exportedRevision;
        setOutputSizes((current) => ({ ...current, [type]: (blob.size / (1024 * 1024)).toFixed(2) }));
      }
      return { blob, revision: exportedRevision };
    })();
    jobsRef.current.set(key, { promise, revision: requestedRevision, generation });
    const clear = () => { if (jobsRef.current.get(key)?.promise === promise) jobsRef.current.delete(key); };
    promise.then(clear, clear);
    return promise;
  }, [canvasSource, getCurrentRevision, revision]);
  const getBlob = useCallback((format, quality) => getExport(format, quality).then((result) => result.blob), [getExport]);

  const trackJob = useCallback((job) => {
    const generation = generationRef.current;
    busyCountRef.current += 1; setIsExportBusy(true);
    return job.finally(() => {
      if (generation !== generationRef.current) return;
      busyCountRef.current -= 1;
      setIsExportBusy(busyCountRef.current > 0);
    });
  }, []);

  const updateOutputSizes = useCallback(() => trackJob((async () => {
    const generation = generationRef.current;
    try {
      const png = await getExport('image/png', 1);
      if (generation !== generationRef.current || png.revision !== getCurrentRevision() || jpegQuality !== qualityRef.current) return;
      await getExport('image/jpeg', jpegQuality / 100);
    } catch (error) {
      if (error.name !== 'AbortError' && !automaticSizeUpdates) toast({ title: 'Could not calculate sizes', description: error.message, status: 'error' });
    }
  })()), [automaticSizeUpdates, getCurrentRevision, getExport, jpegQuality, toast, trackJob]);

  useEffect(() => {
    if (automaticSizeUpdates) updateOutputSizes();
  }, [automaticSizeUpdates, updateOutputSizes]);

  const handleCopyToPNG = useCallback((notify = toast) => {
    // Call write during the click. Safari accepts a promised Blob but does not
    // preserve activation across an awaited disk read or render.
    return trackJob(copyImageBlob(getBlob('image/png', 1), notify));
  }, [getBlob, toast, trackJob]);
  const handleCopyToJPG = useCallback(() => handleCopyToPNG(), [handleCopyToPNG]);

  const download = useCallback((format, quality) => trackJob((async () => {
    try {
      const blob = await getBlob(format, quality);
      return downloadImageBlob(blob, format, `${downloadPrefix}-image`, toast);
    } catch (error) {
      if (error.name !== 'AbortError') toast({ title: 'Download failed', description: error.message, status: 'error' });
      return false;
    }
  })()), [downloadPrefix, getBlob, toast, trackJob]);
  const handleDownloadPNG = useCallback(() => download('image/png', 1), [download]);
  const handleDownloadJPEG = useCallback(() => download('image/jpeg', jpegQuality / 100), [download, jpegQuality]);

  const resetExportState = useCallback(() => {
    generationRef.current += 1; jobsRef.current.clear(); busyCountRef.current = 0;
    sizeRevisionsRef.current = { png: null, jpg: null };
    setIsExportBusy(false); setOutputSizes({ png: null, jpg: null }); setJpegQuality(90);
  }, []);
  const handleQualityChange = useCallback((quality) => setJpegQuality(quality), []);

  // UI Components
  const ExportControls = () => (
    <VStack w="100%" spacing={4} align="stretch">
      <QualitySlider
        initialValue={jpegQuality}
        onQualityChange={handleQualityChange}
      />

      <Box>
        <HStack justify="space-between" mb={2}>
          <Text fontSize="xs" fontWeight="semibold" color="text.muted">Output sizes</Text>
          {!automaticSizeUpdates && <Button size="xs" variant="subtle" onClick={updateOutputSizes} isLoading={isExportBusy}>Calculate sizes</Button>}
        </HStack>
        <VStack spacing={1} align="stretch" fontSize="sm">
          <HStack justify="space-between">
            <Text color="text.muted">PNG:</Text>
            <Text>{formatSizeDisplay(outputSizes.png)}</Text>
          </HStack>
          <HStack justify="space-between">
            <Text color="text.muted">JPG:</Text>
            <Text>{formatSizeDisplay(outputSizes.jpg)}</Text>
          </HStack>
        </VStack>
      </Box>

      <VStack w="100%" spacing={2} align="stretch">
        <HStack w="100%" spacing={2}>
          <Button
            variant="accent"
            onClick={() => handleCopyToPNG()}
            isDisabled={isExportBusy}
            flex={1}
          >
            Copy as PNG
          </Button>
          <Tooltip
            label="Browsers only support PNG format for clipboard operations"
            placement="top"
            hasArrow
          >
            {/* Disabled buttons do not receive hover events, so the wrapper shows the tooltip. */}
            <Box flex={1} cursor="not-allowed">
              <Button
                variant="subtle"
                onClick={handleCopyToJPG}
                w="100%"
                pointerEvents="none"
                isDisabled={true}
              >
                Copy as JPEG
              </Button>
            </Box>
          </Tooltip>
        </HStack>

        <HStack w="100%" spacing={2}>
          <Button
            variant="subtle"
            onClick={handleDownloadPNG}
            isDisabled={isExportBusy}
            flex={1}
          >
            Download PNG
          </Button>
          <Button
            variant="subtle"
            onClick={handleDownloadJPEG}
            isDisabled={isExportBusy}
            flex={1}
          >
            Download JPEG
          </Button>
        </HStack>
      </VStack>
    </VStack>
  );

  return {
    // State
    outputSizes,
    jpegQuality,
    setJpegQuality,
    isExportBusy,
    
    // Functions
    updateOutputSizes,
    resetExportState,
    handleCopyToPNG,
    handleCopyToJPG,
    handleDownloadPNG,
    handleDownloadJPEG,
    
    // UI Components
    ExportControls,
  };
}; 
