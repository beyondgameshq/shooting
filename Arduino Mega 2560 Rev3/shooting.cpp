#include <Arduino.h>

//----------------------------------------------------------------------------------------
// Shooting Game Controller - Arduino Mega 2560 Rev3
// 5 targets, each with 2 sensors (inner/outer) + 1 LED
//----------------------------------------------------------------------------------------

//----------------------------------------------------------------------------------------
// Global variables
//----------------------------------------------------------------------------------------
bool startGame = false;
int currentTarget = -1;
int lastTargetHit = -1;
int score = 0;

const int INNER_POINTS = 1;
const int OUTER_POINTS = 1;
const unsigned long COOLDOWN_MS = 200;
const unsigned long FLASH_ON_MS = 150;
const unsigned long FLASH_OFF_MS = 150;
const unsigned long DEBOUNCE_MS = 5;

// Door control
#define DOOR_PIN 21
bool doorOpen = false;
unsigned long doorOpenTime = 0;
#define DOOR_OPEN_MS 3000UL

//----------------------------------------------------------------------------------------
// Pin configuration (5 targets)
//----------------------------------------------------------------------------------------
const int ledPins[5] = {24, 27, 30, 33, 36};
const int innerPins[5] = {22, 25, 28, 31, 34};
const int outerPins[5] = {23, 26, 29, 32, 35};

//----------------------------------------------------------------------------------------
// Random order system
//----------------------------------------------------------------------------------------
int randomOrder[5];
int orderIndex = 0;

void generateRandomOrder() {
  static int lastRoundLastTarget = -1;

  for (int i = 0; i < 5; i++)
    randomOrder[i] = i;

  // Shuffle (Fisher–Yates)
  for (int i = 4; i > 0; i--) {
    int j = random(0, i + 1);
    int temp = randomOrder[i];
    randomOrder[i] = randomOrder[j];
    randomOrder[j] = temp;
  }

  // Avoid repeating the same first target as previous last
  if (lastRoundLastTarget != -1 && randomOrder[0] == lastRoundLastTarget) {
    int swapIndex = random(1, 5);
    int temp = randomOrder[0];
    randomOrder[0] = randomOrder[swapIndex];
    randomOrder[swapIndex] = temp;
  }

  lastRoundLastTarget = randomOrder[4];
  orderIndex = 0;
}

//----------------------------------------------------------------------------------------
// LED helpers
//----------------------------------------------------------------------------------------
void turnOnTarget(int targetIndex) { digitalWrite(ledPins[targetIndex], LOW); }
void turnOffTarget(int targetIndex) {
  digitalWrite(ledPins[targetIndex], HIGH);
}

void turnOnAllTargets() {
  for (int i = 0; i < 5; i++)
    turnOnTarget(i);
}

void turnOffAllTargets() {
  for (int i = 0; i < 5; i++)
    digitalWrite(ledPins[i], HIGH);
}

void flashLED(uint8_t ledPin, uint8_t times) {
  for (uint8_t i = 0; i < times; i++) {
    digitalWrite(ledPin, LOW);
    delay(FLASH_ON_MS);
    digitalWrite(ledPin, HIGH);
    delay(FLASH_OFF_MS);
  }
}

//----------------------------------------------------------------------------------------
// Input helpers
//----------------------------------------------------------------------------------------
bool isPressed(uint8_t pin) {
  if (digitalRead(pin) == LOW) {
    delay(DEBOUNCE_MS);
    if (digitalRead(pin) == LOW) {
      while (digitalRead(pin) == LOW)
        delay(5);
      return true;
    }
  }
  return false;
}

//----------------------------------------------------------------------------------------
// Target selection
//----------------------------------------------------------------------------------------
void pickNextTarget() {
  turnOffAllTargets();
  if (orderIndex >= 5)
    generateRandomOrder();
  currentTarget = randomOrder[orderIndex++];
  turnOnTarget(currentTarget);
  Serial.print("Next target: ");
  Serial.println(currentTarget + 1);
}

//----------------------------------------------------------------------------------------
// Game logic
//----------------------------------------------------------------------------------------
void checkSensors() {
  if (currentTarget < 0 || currentTarget >= 5)
    return;

  bool innerHit = isPressed(innerPins[currentTarget]);
  bool outerHit = isPressed(outerPins[currentTarget]);

  if (innerHit) {
    score += INNER_POINTS;
    Serial.println("(+" + String(INNER_POINTS) + ")");
    Serial.print("Score: ");
    Serial.println(score);
    flashLED(ledPins[currentTarget], 3);
    delay(COOLDOWN_MS);
    pickNextTarget();
  } else if (outerHit) {
    score += OUTER_POINTS;
    Serial.println("(+" + String(OUTER_POINTS) + ")");
    Serial.print("Score: ");
    Serial.println(score);
    flashLED(ledPins[currentTarget], 3);
    delay(COOLDOWN_MS);
    pickNextTarget();
  }
}

//----------------------------------------------------------------------------------------
// Game start/stop
//----------------------------------------------------------------------------------------
void startGameFunction() {
  if (startGame) {
    stopGameFunction();
  }
  startGame = true;
  score = 0;
  lastTargetHit = -1;
  currentTarget = -1;
  generateRandomOrder();
  turnOffAllTargets();
  pickNextTarget();
  Serial.println("Game started");
}

void stopGameFunction() {
  startGame = false;
  turnOffAllTargets();
  Serial.println("Game ended.");
}

//----------------------------------------------------------------------------------------
// Door Control
//----------------------------------------------------------------------------------------
void openDoorFor10Sec() {
  // Assume: LOW = open, HIGH = closed
  digitalWrite(DOOR_PIN, HIGH); // OPEN
  doorOpen = true;
  doorOpenTime = millis();

  Serial.println("Door opened for 10 seconds");
}

//----------------------------------------------------------------------------------------
// Help command
//----------------------------------------------------------------------------------------
void help() {
  Serial.println("-------------------------------");
  Serial.println("Available commands:");
  Serial.println("startGame - Start the shooting game");
  Serial.println("stopGame - Stop the shooting game");
  Serial.println("turnOnAllTargets - Turn on all LEDs");
  Serial.println("turnOffAllTargets - Turn off all LEDs");
  Serial.println("flash <target 1-5> <times> - Flash a specific LED");
  Serial.println(" OPENDOOR   - Open door for 10 seconds");
  Serial.println("-------------------------------");
}

//----------------------------------------------------------------------------------------
// Serial handler
//----------------------------------------------------------------------------------------
void handleSerial() {
  if (!Serial.available())
    return;

  String input = Serial.readStringUntil('\n');
  input.trim();
  if (input.length() == 0)
    return;

  // --------------------------------------------------------
  if (input.equalsIgnoreCase("help"))
    help();
  // --------------------------------------------------------
  else if (input.equalsIgnoreCase("startGame"))
    startGameFunction();
  // --------------------------------------------------------
  else if (input.equalsIgnoreCase("stopGame"))
    stopGameFunction();
  // --------------------------------------------------------
  else if (input.equalsIgnoreCase("turnOnAllTargets")) {
    turnOnAllTargets();
    Serial.println("All targets ON.");
    // --------------------------------------------------------
  } else if (input.equalsIgnoreCase("turnOffAllTargets")) {
    turnOffAllTargets();
    Serial.println("All targets OFF.");
    // --------------------------------------------------------
  } else if (input.startsWith("flash")) {
    int target, times;
    int parsed = sscanf(input.c_str(), "flash %d %d", &target, &times);
    if (parsed == 2 && target >= 1 && target <= 5 && times > 0) {
      flashLED(ledPins[target - 1], times);
      Serial.print("Flashed target ");
      Serial.print(target);
      Serial.print(" ");
      Serial.print(times);
      Serial.println(" times.");
    } else {
      Serial.println("Usage: flash <target 1-5> <times>");
    }
    // --------------------------------------------------------
  } else if (input.equalsIgnoreCase("OPENDOOR")) {
    openDoorFor10Sec();
    // --------------------------------------------------------
  } else {
    Serial.println("Invalid command. Type 'help'.");
  }
}

//----------------------------------------------------------------------------------------
// Setup
//----------------------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  randomSeed(analogRead(A0));
  for (int i = 0; i < 5; i++) {
    pinMode(ledPins[i], OUTPUT);
    pinMode(innerPins[i], INPUT_PULLUP);
    pinMode(outerPins[i], INPUT_PULLUP);
    digitalWrite(ledPins[i], HIGH);
  }

  pinMode(DOOR_PIN, OUTPUT);
  digitalWrite(DOOR_PIN, LOW);

  Serial.println("Shooting Game Ready.");
  Serial.println("Type 'help' to see available commands.");
  generateRandomOrder();
}
//----------------------------------------------------------------------------------------
// Main loop
//----------------------------------------------------------------------------------------
void loop() {
  handleSerial();
  if (startGame)
    checkSensors();

  // Auto close door
  if (doorOpen && millis() - doorOpenTime >= DOOR_OPEN_MS) {
    digitalWrite(DOOR_PIN, LOW); // CLOSE
    doorOpen = false;
    Serial.println("Door closed");
  }
}