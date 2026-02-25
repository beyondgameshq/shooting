// ----------------------
//CONFIGURATION BLOCK
// ----------------------

// Import required modules
const axios = require("axios");
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const { SerialPort } = require("serialport");
const { ReadlineParser } = require("@serialport/parser-readline");
const express = require("express");
const PORT = 8081;
const serverApp = express();

//  Server Configuration
const SERVER_IP = "192.168.110.37";
const SERVER_PORT = "1337";
const WALL_ID = "12";
const POST_PATH = "/442/football/mobile/api/v1/updatescoreresult.php";

//set up global variables
let mainWindow;
let score = 0;
let countdown = 5; // Set initial countdown to 5 seconds
let gameInterval, countdownInterval;
let gameActive = false;
let serialLogs = [];
let gameTimer;

// ----------------------
// SERIAL LOGGING FUNCTION
// ----------------------
// Helper: log to console, store, and broadcast to windows
function logSerial(message) {
  // print normally to console
  console.log(message);

  // store in buffer
  serialLogs.push(message);
  if (serialLogs.length > 200) serialLogs.shift();

  // broadcast to renderer
  if (mainWindow) {
    mainWindow.webContents.send("serial-log", message);
  }
}

// ----------------------
//  SEND LIVE SCORE TO SERVER
// ----------------------
async function sendToServer(score) {
  const payload = {
    wall_id: WALL_ID,
    total_score: score, //  live hit
  };

  const url = `http://${SERVER_IP}:${SERVER_PORT}${POST_PATH}`;

  try {
    const res = await axios.post(url, payload, {
      headers: { "Content-Type": "application/json" },
      timeout: 3000,
    });

    console.log(`Sent score=${score} → ${res.status} ${res.statusText}`);
  } catch (err) {
    console.error(
      `Failed score=${score}:`,
      err.response?.status || err.message,
    );
  }
}
// ----------------------
// Function to handle page transitions with fade effect
// ----------------------
async function fadeTransition(nextFile, delay = 300) {
  if (!mainWindow) return;
  try {
    // Fade out the current page
    mainWindow.webContents.executeJavaScript(
      'document.body.style.transition="opacity 0.3s"; document.body.style.opacity="0";',
    );

    // Wait for the fade to finish
    await new Promise((r) => setTimeout(r, delay));

    // Load next page
    await mainWindow.loadFile(path.join(__dirname, nextFile));

    // Fade in new page
    mainWindow.webContents.executeJavaScript(
      'document.body.style.transition="opacity 0.3s"; document.body.style.opacity="1";',
    );
  } catch (err) {
    logSerial("Transition error:", err);
  }
}
// ----------------------
// SERIAL COMMUNICATION SETUP
// ----------------------
// Set up the Arduino serial communication
let port;
let parser;

// Auto-detect Arduino / Mega port
async function connectSerial() {
  try {
    const ports = await SerialPort.list();

    if (!ports.length) {
      logSerial("No serial devices found. Retrying...");
      setTimeout(connectSerial, 5000);
      return;
    }

    // Prefer Linux USB devices first
    const arduinoPort =
      ports.find((p) => p.path.includes("ttyACM")) ||
      ports.find((p) => p.path.includes("ttyUSB")) ||
      ports.find((p) => p.manufacturer?.toLowerCase().includes("arduino")) ||
      ports[0];

    if (!arduinoPort) {
      logSerial("Arduino not found. Retrying...");
      setTimeout(connectSerial, 5000);
      return;
    }

    logSerial(`Connecting to ${arduinoPort.path}`);

    port = new SerialPort({
      path: arduinoPort.path,
      baudRate: 115200,
    });

    parser = port.pipe(new ReadlineParser({ delimiter: "\n" }));

    port.on("open", () => {
      logSerial("Serial connected.");
    });

    port.on("close", () => {
      logSerial("Serial disconnected.");
      setTimeout(connectSerial, 5000);
    });

    port.on("error", (err) => {
      logSerial("Serial error: " + err.message);
    });

    parser.on("data", handleSerialData);
  } catch (err) {
    logSerial("Serial connection error: " + err.message);
    setTimeout(connectSerial, 5000);
  }
}
// ----------------------
// SERIAL DATA HANDLER
// ----------------------
// Handle serial data (hits)
function handleSerialData(raw) {
  const text = raw.trim();

  // Debug: show everything coming from Arduino
  logSerial(" From Arduino: " + text);

  // Ignore irrelevant messages
  if (text.length === 0) return;
  if (text.toLowerCase().includes("game started")) return;
  if (text.toLowerCase().startsWith("score")) return;

  // Check for hit messages
  if (text.includes("(+2)")) {
    score += 2;
    sendToServer(2);
  } else if (text.includes("(+1)")) {
    score += 1;
    sendToServer(1);
  }

  // Update UI with the new score
  if (mainWindow) {
    mainWindow.webContents.send("update-score", score);
  }
}

connectSerial();
// ----------------------
// SEND TO ARDUINO MEGA
// ----------------------
// Function to send data to Arduino Mega
function sendToMega(data) {
  if (port && port.isOpen) {
    port.write(`${data}\n`, (err) => {
      if (err) logSerial("Error sending data to Mega:", err);
    });
  }
}
// ----------------------
// ELECTRON WINDOW SETUP
// ----------------------
// Create the home window
function createMainWindow() {
  if (mainWindow) return; // If the main window already exists, do nothing

  mainWindow = new BrowserWindow({
    fullscreen: true,
    kiosk: true,
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "public/index.html"));

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}
// Create the serial monitor window
function createSerialMonitor() {
  const monitorWin = new BrowserWindow({
    width: 900,
    height: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
  });

  monitorWin.loadFile(path.join(__dirname, "public/serialMonitor.html"));

  // When the window is ready, dump existing buffer then new logs will stream via IPC
  monitorWin.webContents.on("did-finish-load", () => {
    serialLogs.forEach((msg) => {
      monitorWin.webContents.send("serial-log", msg);
    });
  });
}

// Start the countdown
async function startCountdown(mode = "default") {
  if (!port || !port.isOpen) {
    logSerial("Cannot start game  Arduino not connected.");
    return;
  }

  gameActive = true;
  countdown = 5; // Reset countdown to 5 seconds

  // Show the countdown page with a smooth fade
  await fadeTransition("public/countdown.html");

  countdownInterval = setInterval(() => {
    countdown--;
    if (mainWindow) {
      mainWindow.webContents.send("update-countdown", countdown);
    }

    // If countdown finishes, stop the interval and start the game
    if (countdown <= 0) {
      clearInterval(countdownInterval);
      startGame(); // Start the game
    }
  }, 1000);
}
// ----------------------
//GAME CONTROL
// ----------------------

// Start the game
async function startGame() {
  gameActive = true;
  score = 0;
  countdown = 300;

  sendToMega("startGame");
  await fadeTransition("public/gameStart.html");

  gameInterval = setInterval(() => {
    if (mainWindow) {
      mainWindow.webContents.send("update-score", score);
    }
  }, 100);
}
// Reset game state
function resetGame() {
  score = 0;
  countdown = 120;
  gameActive = false;

  // Clear active intervals
  clearInterval(countdownInterval);
  clearInterval(gameInterval);
}
// Stop the game
function stopGame() {
  gameActive = false;
  sendToMega("stopGame");

  clearInterval(countdownInterval);
  clearInterval(gameInterval);

  if (mainWindow) {
    mainWindow.webContents.send("game-over", score);

    setTimeout(() => {
      fadeTransition("public/gameOver.html").then(() => {
        mainWindow.webContents.send("final-score", score);
        resetGame();
      });
    }, 1000);

    setTimeout(() => {
      fadeTransition("public/index.html");
    }, 8000);
  }
}
// Stop game due to connection error
function stopGameConectionErr() {
  gameActive = false;
  sendToMega("stopGame");
  resetGame();
  setTimeout(() => {
    fadeTransition("public/index.html");
  }, 2000);
}

// ----------------------
// EXPRESS SERVER SETUP
// ----------------------
// Express server to handle game requests
serverApp.use(express.json());

// Handle start game request
serverApp.get("/startShooting", (req, res) => {
  if (!gameActive) {
    startGame();
    res.status(200).send({ message: "Game started" });
  } else {
    res.status(400).send({ message: "Game already in progress" });
  }
});

// Handle stop game request
serverApp.get("/stopShooting", (req, res) => {
  if (gameActive) {
    stopGame();
    res.status(200).send({ message: "Game stopped" });
  } else {
    res.status(400).send({ message: "Game already stopped" });
  }
});

// door control endpoint
serverApp.post("/zeroconf/switch", (req, res) => {
  if (!port || !port.isOpen) {
    return res.status(500).json({ error: "serial_not_ready" });
  }

  sendToMega("OPENDOOR");

  res.json({ status: "door_open_command_sent" });
});

// Start Express server
serverApp.listen(PORT, () => {
  logSerial(`Server is running on http://localhost:${PORT}`);
});

// ----------------------
// ELECTRON APP SETUP
// ----------------------
// Start the Electron app
app.whenReady().then(() => {
  setTimeout(() => {
    createMainWindow();
  }, 1000); // Delay main window creation by 5 seconds

  const { globalShortcut } = require("electron");

  // Ctrl+Shift+L opens the Serial Monitor window
  globalShortcut.register("Control+Shift+L", () => {
    createSerialMonitor();
  });
});

// Handle window events
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (mainWindow === null) {
    createMainWindow();
  }
});

// Handle game start and stop events from renderer process
ipcMain.on("stop-game", () => {
  stopGame(); // Stop the game
});

// Handle request for log history
ipcMain.on("request-log-history", (event) => {
  event.sender.send("log-history", serialLogs);
});

// Global error handler
process.on("uncaughtException", (error) => {
  logSerial("Unhandled Exception:", error);
});

process.on("unhandledRejection", (reason) => {
  logSerial("Unhandled Rejection:", reason);
});
