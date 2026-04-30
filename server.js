import { serve } from '@hono/node-server';
import { networkInterfaces } from 'os';
import app from './index.js';

const port = process.env.PORT || 3000;

console.log(`QwenTube Eclipse Addon starting on port ${port}...`);

serve({
  fetch: app.fetch,
  port: port,
  hostname: '0.0.0.0'
}, (info) => {
  console.log(`Server running at http://localhost:${info.port}`);
  console.log('For testing on iPhone/iPad, use your Mac IP: http://' + getLocalIP() + ':' + info.port);
});

function getLocalIP() {
  const interfaces = networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}
