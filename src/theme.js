import { createLocalStorageManager, extendTheme } from '@chakra-ui/react';

// The previous light-only interface stored "light" under Chakra's default key
// for every visitor. A new key lets returning visitors start in dark mode too.
// public/index.html reads the same key before React loads.
export const COLOR_MODE_STORAGE_KEY = 'clipboard-photo-editor-color-mode';
export const colorModeManager = createLocalStorageManager(COLOR_MODE_STORAGE_KEY);

// Interface colors switch with the color mode. Use these tokens instead of raw
// gray.* values so every panel follows the dark and light interfaces.
const colors = {
  'app.bg': { default: '#f3f3f3', _dark: '#1e1e1e' },
  'chrome.bar': { default: '#ebebeb', _dark: '#252525' },
  'panel.bg': { default: '#f7f7f7', _dark: '#2b2b2b' },
  'panel.header': { default: '#efefef', _dark: '#262626' },
  'panel.border': { default: '#d6d6d6', _dark: '#3a3a3a' },
  'panel.raised': { default: '#ffffff', _dark: '#333333' },
  'field.bg': { default: '#ffffff', _dark: '#1f1f1f' },
  'field.border': { default: '#cfcfcf', _dark: '#454545' },
  'field.borderHover': { default: '#b4b4b4', _dark: '#5a5a5a' },
  'canvas.bg': { default: '#cfcfcf', _dark: '#191919' },
  'surface.hover': { default: 'rgba(0, 0, 0, 0.06)', _dark: 'rgba(255, 255, 255, 0.07)' },
  'surface.selected': { default: 'rgba(38, 128, 235, 0.16)', _dark: 'rgba(55, 142, 240, 0.22)' },
  'surface.grouped': { default: 'rgba(38, 128, 235, 0.07)', _dark: 'rgba(55, 142, 240, 0.1)' },
  'text.primary': { default: '#1f1f1f', _dark: '#e8e8e8' },
  'text.muted': { default: '#5c5c5c', _dark: '#a0a0a0' },
  'text.subtle': { default: '#7d7d7d', _dark: '#7a7a7a' },
  'text.danger': { default: '#c9252d', _dark: '#ff7b7b' },
  'accent.default': { default: '#2680eb', _dark: '#378ef0' },
  'accent.hover': { default: '#1473e6', _dark: '#4b9cf5' },
  'accent.active': { default: '#0d66d0', _dark: '#2680eb' },
  'tooltip.bg': { default: '#2c2c2c', _dark: '#404040' },
  'tooltip.fg': { default: '#ffffff', _dark: '#f2f2f2' },
  'scrollbar.thumb': { default: '#bdbdbd', _dark: '#4a4a4a' },
  'chakra-body-bg': { default: '#f3f3f3', _dark: '#1e1e1e' },
  'chakra-body-text': { default: '#1f1f1f', _dark: '#e8e8e8' },
  'chakra-border-color': { default: '#d6d6d6', _dark: '#3a3a3a' },
  'chakra-placeholder-color': { default: '#8a8a8a', _dark: '#6f6f6f' },
};

const field = {
  bg: 'field.bg',
  borderRadius: 'md',
  border: '1px solid',
  borderColor: 'field.border',
  _hover: { bg: 'field.bg', borderColor: 'field.borderHover' },
  _readOnly: { bg: 'field.bg' },
  _focusVisible: { bg: 'field.bg', borderColor: 'accent.default', boxShadow: '0 0 0 1px var(--chakra-colors-accent-default)' },
  _disabled: { opacity: 0.45, cursor: 'not-allowed' },
};

const theme = extendTheme({
  config: { initialColorMode: 'dark', useSystemColorMode: false },
  semanticTokens: { colors },
  styles: {
    global: {
      'html, body, #root': { minHeight: '100%' },
      body: {
        bg: 'app.bg',
        color: 'text.primary',
        WebkitFontSmoothing: 'antialiased',
        MozOsxFontSmoothing: 'grayscale',
      },
      '*': { scrollbarWidth: 'thin', scrollbarColor: 'var(--chakra-colors-scrollbar-thumb) transparent' },
      '::-webkit-scrollbar': { width: '10px', height: '10px' },
      '::-webkit-scrollbar-track': { bg: 'transparent' },
      '::-webkit-scrollbar-thumb': {
        bg: 'scrollbar.thumb',
        borderRadius: 'full',
        border: '2px solid transparent',
        backgroundClip: 'content-box',
      },
    },
  },
  components: {
    Button: {
      baseStyle: { fontWeight: 'medium', borderRadius: 'md' },
      defaultProps: { size: 'sm' },
      variants: {
        accent: {
          bg: 'accent.default',
          color: 'white',
          _hover: { bg: 'accent.hover', _disabled: { bg: 'accent.default' } },
          _active: { bg: 'accent.active' },
        },
        subtle: {
          bg: 'surface.hover',
          color: 'text.primary',
          border: '1px solid',
          borderColor: 'panel.border',
          _hover: { bg: 'surface.selected', _disabled: { bg: 'surface.hover' } },
          _active: { bg: 'surface.selected' },
        },
      },
    },
    Input: {
      defaultProps: { size: 'sm', variant: 'filled' },
      variants: { filled: { field } },
    },
    Select: {
      defaultProps: { size: 'sm', variant: 'filled' },
      variants: { filled: { field, icon: { color: 'text.muted' } } },
    },
    Textarea: {
      defaultProps: { size: 'sm', variant: 'filled' },
      variants: { filled: field },
    },
    Slider: {
      defaultProps: { size: 'sm' },
      baseStyle: {
        track: { bg: 'field.border', _dark: { bg: 'field.border' } },
        filledTrack: { bg: 'accent.default', _dark: { bg: 'accent.default' } },
        thumb: { boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.35)', _focusVisible: { boxShadow: '0 0 0 3px var(--chakra-colors-surface-selected)' } },
      },
    },
    Checkbox: {
      defaultProps: { size: 'sm' },
      baseStyle: {
        control: {
          borderColor: 'field.borderHover',
          _checked: {
            bg: 'accent.default',
            borderColor: 'accent.default',
            color: 'white',
            _hover: { bg: 'accent.hover', borderColor: 'accent.hover' },
          },
          _dark: {
            _checked: { bg: 'accent.default', borderColor: 'accent.default', color: 'white' },
          },
        },
        label: { fontSize: 'sm' },
      },
    },
    Progress: {
      baseStyle: {
        track: { bg: 'field.border' },
        filledTrack: { bg: 'accent.default' },
      },
    },
    Tooltip: {
      baseStyle: {
        '--tooltip-bg': 'colors.tooltip.bg',
        '--tooltip-fg': 'colors.tooltip.fg',
        _dark: { '--tooltip-bg': 'colors.tooltip.bg', '--tooltip-fg': 'colors.tooltip.fg' },
        fontSize: 'xs',
        fontWeight: 'medium',
        borderRadius: 'md',
        px: 2,
        py: 1,
      },
    },
    Menu: {
      baseStyle: {
        list: {
          '--menu-bg': 'colors.panel.raised',
          _dark: { '--menu-bg': 'colors.panel.raised', '--menu-shadow': 'shadows.dark-lg' },
          borderColor: 'panel.border',
          minW: '220px',
          py: 1,
          fontSize: 'sm',
        },
        item: {
          px: 3,
          py: 1.5,
          fontSize: 'sm',
          _focus: {
            '--menu-bg': 'colors.accent.default',
            color: 'white',
            _dark: { '--menu-bg': 'colors.accent.default' },
          },
          _active: {
            '--menu-bg': 'colors.accent.active',
            color: 'white',
            _dark: { '--menu-bg': 'colors.accent.active' },
          },
        },
        command: { opacity: 0.65, fontSize: 'xs' },
        divider: { borderColor: 'panel.border', my: 1 },
      },
    },
  },
});

export default theme;
