const {registerHooks} = require('node:module');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

// Keep the room protocol and IPC under test, including when loaded from an ASAR.
// The synthetic relay owns the transport, so no OS DNS or TLS dial is needed.
module.exports = function useInProcessRoomRelay(base) {
 const roomUrl = pathToFileURL(path.join(base, 'services/room.mjs')).href;
 const original = JSON.stringify(roomUrl + '?smoke-original');
 registerHooks({load(url, context, nextLoad) {
  if (url !== roomUrl) return nextLoad(url, context);
  return {format: 'module', shortCircuit: true, source: `
   export * from ${original};
   import {createRoomService as create} from ${original};
   export function createRoomService({webSocketFactory = url => new globalThis.WebSocket(url), ...options} = {}) {
    return create({...options, webSocketFactory});
   }`};
 }});
};
