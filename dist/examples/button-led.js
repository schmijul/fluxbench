import { catalog } from '../data.js';

// Binary virtual logic only; the simulator does not model LED current.
export const BUTTON_LED_SKETCH = `const int buttonPin = 2;
const int ledPin = 13;

void setup() {
  pinMode(buttonPin, INPUT);
  pinMode(ledPin, OUTPUT);
}

void loop() {
  digitalWrite(ledPin, digitalRead(buttonPin));
  delay(20);
}`;

export function createButtonLedExample() {
  return {
    name: 'Button and LED',
    parts: [
      { id: 'button-led-uno', type: 'arduino', x: 230, y: 180, props: { ...catalog.arduino.props } },
      { id: 'button-led-button', type: 'button', x: 490, y: 90, props: { ...catalog.button.props } },
      { id: 'button-led-led', type: 'led', x: 590, y: 240, props: { ...catalog.led.props } },
    ],
    wires: [
      { from: ['button-led-button', 'OUT'], to: ['button-led-uno', 'D2'], color: '#b44187' },
      { from: ['button-led-uno', 'D13'], to: ['button-led-led', 'A'], color: '#a65b12' },
      { from: ['button-led-uno', 'GND'], to: ['button-led-led', 'K'], color: '#465569' },
    ],
    scripts: { 'button-led-uno': BUTTON_LED_SKETCH }, selected: null, code: '',
  };
}
