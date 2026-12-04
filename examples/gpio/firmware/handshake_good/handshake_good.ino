const uint8_t requestPin = 2;
const uint8_t acknowledgePin = 7;

void setup() {
  pinMode(requestPin, INPUT);
  pinMode(acknowledgePin, OUTPUT);
  digitalWrite(acknowledgePin, LOW);
}

void loop() {
  digitalWrite(acknowledgePin, digitalRead(requestPin) == HIGH ? HIGH : LOW);
}
