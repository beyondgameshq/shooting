// preload.js
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  startGame: () => ipcRenderer.send("start-game"),
  stopGame: () => ipcRenderer.send("stop-game"),
  on: (channel, callback) => ipcRenderer.on(channel, callback),
});
