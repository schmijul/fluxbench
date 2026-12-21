void setup() {
  analogWrite(5, 128);
}

void loop() {
  analogRead(A0);
  delayMicroseconds(173);
}
