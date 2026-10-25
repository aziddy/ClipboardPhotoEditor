import React from 'react';
import ReactDOM from 'react-dom/client';
import { ChakraProvider } from '@chakra-ui/react';
import App from './App';
import theme, { colorModeManager } from './theme';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <ChakraProvider theme={theme} colorModeManager={colorModeManager}>
      <App />
    </ChakraProvider>
  </React.StrictMode>
); 
