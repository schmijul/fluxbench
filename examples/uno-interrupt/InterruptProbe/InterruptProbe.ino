// Uno R3: D2 rising edges toggle the LED output, even while loop() waits.
constexpr uint8_t inputPin = 2;
constexpr uint8_t outputPin = 13;
volatile bool lit = false;

void onPulse() {
  lit = !lit;
  digitalWrite(outputPin, lit ? HIGH : LOW);
}

void setup() {
  pinMode(inputPin, INPUT);
  pinMode(outputPin, OUTPUT);
  attachInterrupt(digitalPinToInterrupt(inputPin), onPulse, RISING);
}

void loop() {
  delay(100); // All four input pulses fit inside a single wait.
}
