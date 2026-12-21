void setup() {
  pinMode(5, OUTPUT);
  pinMode(6, OUTPUT);
}

void loop() {
  const int left = analogRead(A0);
  const int right = analogRead(A1);
  // Sensor readings are 10-bit; turn amplitude is limited to ±0.17 duty.
  const int turn = (44L * (left - right)) / 1023;
  analogWrite(5, 107 - turn);
  analogWrite(6, 107 + turn);
  delay(2);
}
