import { catalog } from '../data.js';

// The LED is a binary virtual indicator, not an electrical current model.
export const BLINK_SKETCH = `const int ledPin = 13;

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  digitalWrite(ledPin, HIGH);
  delay(1000);
  digitalWrite(ledPin, LOW);
  delay(1000);
}`;

/** A fresh example with the ground connection intentionally left for the learner. */
export function createBlinkExample() {
  return {
    name: 'Arduino Blink',
    parts: [
      { id: 'blink-uno', type: 'arduino', x: 230, y: 180, props: { ...catalog.arduino.props } },
      { id: 'blink-led', type: 'led', x: 590, y: 180, props: { ...catalog.led.props } },
    ],
    wires: [
      { from: ['blink-uno', 'D13'], to: ['blink-led', 'A'], color: '#f5c451' },
    ],
    scripts: { 'blink-uno': BLINK_SKETCH },
    selected: null,
    code: '',
  };
}
