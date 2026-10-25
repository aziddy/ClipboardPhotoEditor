import React from 'react';
import {
  Box,
  Button,
  Collapse,
  Flex,
  HStack,
  IconButton,
  Menu,
  MenuButton,
  MenuDivider,
  MenuItem,
  MenuList,
  Portal,
  Text,
  Tooltip,
} from '@chakra-ui/react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';

export const checkerboard = (size) => ({
  bg: '#ffffff',
  backgroundImage: 'linear-gradient(45deg, #cccccc 25%, transparent 25%), linear-gradient(-45deg, #cccccc 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cccccc 75%), linear-gradient(-45deg, transparent 75%, #cccccc 75%)',
  backgroundSize: `${size}px ${size}px`,
  backgroundPosition: `0 0, 0 ${size / 2}px, ${size / 2}px -${size / 2}px, -${size / 2}px 0px`,
});

export const ToolButton = ({
  icon: Icon, label, shortcutKeys = [], isActive = false, onClick, isDisabled = false, isTooltipOpen = false, placement = 'right',
}) => (
  <Tooltip
    label={shortcutKeys.length ? `${label} (${shortcutKeys.join(' / ')})` : label}
    placement={placement}
    hasArrow
    openDelay={250}
    isOpen={isTooltipOpen || undefined}
  >
    <IconButton
      aria-label={label}
      aria-keyshortcuts={shortcutKeys.join(' ') || undefined}
      aria-pressed={isActive}
      icon={<Icon size={18} strokeWidth={isActive ? 2.25 : 1.75} />}
      onClick={onClick}
      isDisabled={isDisabled}
      variant="ghost"
      w="36px"
      h="36px"
      minW="36px"
      flexShrink={0}
      color={isActive ? 'accent.default' : 'text.muted'}
      bg={isActive ? 'surface.selected' : 'transparent'}
      _hover={{ bg: isActive ? 'surface.selected' : 'surface.hover', color: isActive ? 'accent.default' : 'text.primary' }}
      _active={{ bg: 'surface.selected' }}
    />
  </Tooltip>
);

// A small icon button for bars and panel footers.
export const ChromeIconButton = ({ icon: Icon, label, tooltip, tooltipPlacement = 'top', iconSize = 16, ...props }) => (
  <Tooltip label={tooltip || label} placement={tooltipPlacement} hasArrow openDelay={250}>
    <IconButton
      aria-label={label}
      icon={<Icon size={iconSize} />}
      variant="ghost"
      size="xs"
      w="28px"
      h="28px"
      minW="28px"
      color="text.muted"
      _hover={{ bg: 'surface.hover', color: 'text.primary' }}
      {...props}
    />
  </Tooltip>
);

export const Panel = ({ title, meta, actions, isOpen, onToggle, footer, children }) => (
  <Box as="section" aria-label={title} bg="panel.bg" borderBottom="1px solid" borderColor="panel.border">
    <Flex align="center" h="34px" pl={1} pr={2} gap={1} bg="panel.header" borderBottom="1px solid" borderColor={isOpen ? 'panel.border' : 'transparent'}>
      <Button
        variant="unstyled"
        onClick={onToggle}
        aria-expanded={isOpen}
        display="flex"
        alignItems="center"
        justifyContent="flex-start"
        gap={1.5}
        flex={1}
        minW={0}
        h="full"
        px={1}
        fontSize="11px"
        fontWeight="semibold"
        letterSpacing="0.06em"
        textTransform="uppercase"
        color="text.primary"
      >
        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <Text as="span" noOfLines={1}>{title}</Text>
        {meta && (
          <Text as="span" color="text.subtle" fontWeight="normal" letterSpacing="normal" textTransform="none" noOfLines={1}>
            {meta}
          </Text>
        )}
      </Button>
      {actions}
    </Flex>
    <Collapse in={isOpen} animateOpacity>
      <Box p={3}>{children}</Box>
      {footer && (
        <HStack spacing={0.5} justify="flex-end" px={2} py={1} borderTop="1px solid" borderColor="panel.border">
          {footer}
        </HStack>
      )}
    </Collapse>
  </Box>
);

export const OptionsDivider = () => (
  <Box w="1px" alignSelf="stretch" my={2} bg="panel.border" flexShrink={0} />
);

export const OptionsLabel = ({ children, ...props }) => (
  <Text fontSize="xs" color="text.muted" whiteSpace="nowrap" {...props}>{children}</Text>
);

export const ColorSwatchInput = ({ size = '24px', isDisabled = false, ...props }) => (
  <Box
    as="input"
    type="color"
    disabled={isDisabled}
    w={size}
    h={size}
    p={0}
    flexShrink={0}
    border="1px solid"
    borderColor="field.border"
    borderRadius="md"
    bg="field.bg"
    cursor="pointer"
    sx={{
      appearance: 'none',
      WebkitAppearance: 'none',
      '&::-webkit-color-swatch-wrapper': { padding: '2px' },
      '&::-webkit-color-swatch': { border: 'none', borderRadius: '3px' },
      '&::-moz-color-swatch': { border: 'none', borderRadius: '3px' },
      '&:disabled': { opacity: 0.4, cursor: 'not-allowed' },
      '&:focus-visible': { outline: '2px solid', outlineColor: 'accent.default', outlineOffset: '1px' },
    }}
    {...props}
  />
);

// Menus mount their items only while open, so closed menus add no buttons or
// text to the editor.
export const MenuBar = ({ menus }) => (
  <HStack as="nav" aria-label="Main menu" spacing={0} flexShrink={0}>
    {menus.map((menu) => (
      <Menu key={menu.label} isLazy placement="bottom-start" gutter={2}>
        <MenuButton
          as={Button}
          variant="ghost"
          size="xs"
          h="28px"
          px={2}
          fontSize="13px"
          fontWeight="normal"
          color="text.primary"
          _hover={{ bg: 'surface.hover' }}
          _expanded={{ bg: 'surface.selected' }}
        >
          {menu.label}
        </MenuButton>
        <Portal>
          <MenuList>
            {menu.items.map((item, index) => (item.divider ? <MenuDivider key={`divider-${index}`} /> : (
              <MenuItem
                key={item.label}
                onClick={item.onClick}
                isDisabled={item.isDisabled}
                command={item.command}
                icon={item.isChecked === undefined ? undefined : <Check size={14} style={{ opacity: item.isChecked ? 1 : 0 }} />}
                data-editor-reset={item.isReset ? 'true' : undefined}
              >
                {item.label}
              </MenuItem>
            )))}
          </MenuList>
        </Portal>
      </Menu>
    ))}
  </HStack>
);
