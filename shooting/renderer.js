// renderer.js
const { ipcRenderer } = require("electron");

document.addEventListener("DOMContentLoaded", () => {
  const hitsDisplay = document.getElementById("hits");
  let totalHits = 0;
  let hitsInterval;

  document.getElementById("startButton").addEventListener("click", () => {
    ipcRenderer.send("start-game"); // Notify main process to start the game
    startUpdatingHits();
  });

  document.getElementById("stopButton").addEventListener("click", () => {
    ipcRenderer.send("stop-game"); // Notify main process to stop the game
    stopUpdatingHits();
  });

  // Simulate updating the hits count (this can be replaced with actual logic)
  function startUpdatingHits() {
    updateHits(); // Update immediately
    hitsInterval = setInterval(updateHits, 1000); // Update every second
  }

  function stopUpdatingHits() {
    clearInterval(hitsInterval);
  }

  function updateHits() {
    totalHits += 1; // Simulating the hits
    hitsDisplay.innerText = totalHits;
  }
});
