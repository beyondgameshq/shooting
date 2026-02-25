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
const SERVER_IP = "192.168.110.37"; // change when server IP changes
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
// LED ANIMATION CONTROL (SIMPLE)
// ----------------------
// Work hours: 12:00 PM -> 1:00 AM (cross midnight)
const OPEN_START_MIN = 12 * 60; // 12:00
const OPEN_END_MIN = 1 * 60; // 01:00
const LED_ANIM_DELAY_MS = 35 * 1000;

let ledAnimIsOn = false; // what we believe is currently on
let ledAnimStartTimer = null; // scheduled start after 35s
let ledWatcherInterval = null; // periodic checker

function nowMinutesLocal() {
  const d = new Date(); // PC local time
  return d.getHours() * 60 + d.getMinutes();
}

function isWithinOpenHours() {
  const m = nowMinutesLocal();
  // 12:00 -> 23:59 OR 00:00 -> 00:59
  return m >= OPEN_START_MIN || m < OPEN_END_MIN;
}

function cancelLedAnimStartTimer() {
  if (ledAnimStartTimer) {
    clearTimeout(ledAnimStartTimer);
    ledAnimStartTimer = null;
  }
}

function sendToMega(data) {
  if (port && port.isOpen) {
    port.write(`${data}\n`, (err) => {
      if (err) logSerial("Error sending data to Mega:", err);
    });
  }
}

function ledAnimOff(reason = "") {
  cancelLedAnimStartTimer();
  if (!ledAnimIsOn) return; // no spam
  ledAnimIsOn = false;
  logSerial(`[LED] OFF ${reason ? `(${reason})` : ""}`);
  sendToMega("LEDANIM OFF");
}

function ledAnimOn(reason = "") {
  cancelLedAnimStartTimer();
  if (ledAnimIsOn) return; // no spam
  ledAnimIsOn = true;
  logSerial(`[LED] ON ${reason ? `(${reason})` : ""}`);
  sendToMega("LEDANIM ON");
}

function ensureLedAnimState(reason = "") {
  // If serial not ready, do nothing (can't control Arduino)
  if (!port || !port.isOpen) return;

  // Hard rules:
  // 1) If game active -> always OFF
  if (gameActive) {
    ledAnimOff(`gameActive ${reason}`);
    return;
  }

  // 2) If outside work hours -> always OFF
  if (!isWithinOpenHours()) {
    ledAnimOff(`outside_hours ${reason}`);
    return;
  }

  // Inside work hours + not gameActive:
  // Start animation only after 35s delay
  if (ledAnimIsOn) return; // already ON

  // If timer already scheduled, leave it
  if (ledAnimStartTimer) return;

  logSerial(
    `[LED] scheduling ON in ${LED_ANIM_DELAY_MS / 1000}s ${reason ? `(${reason})` : ""}`,
  );

  ledAnimStartTimer = setTimeout(() => {
    ledAnimStartTimer = null;

    // re-check conditions at the moment of starting
    if (!port || !port.isOpen) return;
    if (gameActive) return;
    if (!isWithinOpenHours()) return;

    ledAnimOn("delay_done");
  }, LED_ANIM_DELAY_MS);
}

function startLedWatcher() {
  if (ledWatcherInterval) return;
  // check every 5 seconds (lightweight)
  ledWatcherInterval = setInterval(() => ensureLedAnimState("watcher"), 5000);
  ensureLedAnimState("watcher_start");
}

// ----------------------
// SERIAL LOGGING FUNCTION
// ----------------------
// Helper: log to console, store, and broadcast to windows
function logSerial(message) {
  console.log(message);

  serialLogs.push(message);
  if (serialLogs.length > 200) serialLogs.shift();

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
    total_score: score,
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
    mainWindow.webContents.executeJavaScript(
      'document.body.style.transition="opacity 0.3s"; document.body.style.opacity="0";',
    );

    await new Promise((r) => setTimeout(r, delay));

    await mainWindow.loadFile(path.join(__dirname, nextFile));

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
let port;
let parser;

// Auto-detect Arduino / Mega port
async function connectSerial() {
  try {
    const ports = await SerialPort.list();

    const arduinoPort = ports.find(
      (p) =>
        p.manufacturer?.toLowerCase().includes("arduino") ||
        p.path.toLowerCase().includes("usb") ||
        p.path.toLowerCase().includes("com"),
    );

    const chosenPort = arduinoPort ? arduinoPort.path : ports[0]?.path;

    if (!chosenPort) {
      logSerial("No Arduino found. Retrying in 5s...");
      setTimeout(connectSerial, 5000);
      return;
    }

    logSerial(`Auto-detected serial port: ${chosenPort}`);

    port = new SerialPort({ path: chosenPort, baudRate: 115200 });
    parser = port.pipe(new ReadlineParser({ delimiter: "\n" }));

    port.on("open", () => {
      logSerial("Serial port opened successfully.");

      // On connect: force OFF first (safe), then apply rules
      ledAnimIsOn = false;
      cancelLedAnimStartTimer();
      sendToMega("LEDANIM OFF");

      startLedWatcher();
      ensureLedAnimState("serial_open");
    });

    port.on("error", (err) => logSerial("Serial port error:", err));

    port.on("close", () => {
      logSerial("Serial port disconnected. Retrying in 5s...");

      cancelLedAnimStartTimer();
      ledAnimIsOn = false;

      if (gameActive) {
        logSerial("Game stopped due to serial disconnection.");
      }

      setTimeout(connectSerial, 5000);
    });

    parser.on("data", handleSerialData);
  } catch (err) {
    logSerial("Serial connection error:", err);
    setTimeout(connectSerial, 5000);
  }
}

// ----------------------
// SERIAL DATA HANDLER
// ----------------------
function handleSerialData(raw) {
  const text = raw.trim();

  logSerial(" From Arduino: " + text);

  if (text.length === 0) return;
  if (text.toLowerCase().includes("game started")) return;
  if (text.toLowerCase().startsWith("score")) return;

  if (text.includes("(+2)")) {
    score += 2;
    sendToServer(2);
  } else if (text.includes("(+1)")) {
    score += 1;
    sendToServer(1);
  }

  if (mainWindow) {
    mainWindow.webContents.send("update-score", score);
  }
}

connectSerial();

// ----------------------
// ELECTRON WINDOW SETUP
// ----------------------
function createMainWindow() {
  if (mainWindow) return;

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

  monitorWin.webContents.on("did-finish-load", () => {
    serialLogs.forEach((msg) => monitorWin.webContents.send("serial-log", msg));
  });
}

// ----------------------
// GAME CONTROL
// ----------------------

// Start the game (API calls this)
async function startGame() {
  if (!port || !port.isOpen) {
    logSerial("Cannot start game - Arduino not connected.");
    return;
  }

  // IMPORTANT: stop animation immediately when game starts
  gameActive = true;
  ledAnimOff("startGame");

  score = 0;
  countdown = 300;

  sendToMega("startGame");
  await fadeTransition("public/gameStart.html");

  clearInterval(gameInterval);
  gameInterval = setInterval(() => {
    if (mainWindow) {
      mainWindow.webContents.send("update-score", score);
    }
  }, 100);
}

function resetGame() {
  score = 0;
  countdown = 120;
  gameActive = false;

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

        // After game end -> schedule animation after 35s (only if inside work hours)
        ensureLedAnimState("game_end");
      });
    }, 1000);

    setTimeout(() => {
      fadeTransition("public/index.html").then(() => {
        ensureLedAnimState("back_home");
      });
    }, 8000);
  } else {
    // even if no window, still schedule
    ensureLedAnimState("game_end_no_window");
  }
}

function stopGameConectionErr() {
  gameActive = false;
  sendToMega("stopGame");
  resetGame();
  setTimeout(() => {
    fadeTransition("public/index.html");
    ensureLedAnimState("conn_err");
  }, 2000);
}

// ----------------------
// EXPRESS SERVER SETUP
// ----------------------
serverApp.use(express.json());

// Start game endpoint
serverApp.get("/startShooting", (req, res) => {
  if (!gameActive) {
    // API start: OFF animation then start game
    ledAnimOff("API startShooting");
    startGame();
    res.status(200).send({ message: "Game started" });
  } else {
    res.status(400).send({ message: "Game already in progress" });
  }
});

// Stop game endpoint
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
app.whenReady().then(() => {
  setTimeout(() => {
    createMainWindow();
  }, 1000);

  const { globalShortcut } = require("electron");

  globalShortcut.register("Control+Shift+L", () => {
    createSerialMonitor();
  });
});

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

// Renderer stop
ipcMain.on("stop-game", () => {
  stopGame();
});

// Log history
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
