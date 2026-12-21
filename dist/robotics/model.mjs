export const stepUs = 10_000;
const dt = stepUs / 1e6;
const radius = .032, track = .13, tickAngle = 2 * Math.PI / 48;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const faultNames = ['none', 'weak-battery', 'left-sensor-open'];
export function lineController({leftSensor, rightSensor}) {
  const turn = .17 * (leftSensor - rightSensor);
  return {left: .42 - turn, right: .42 + turn};
}
export function createSimulation({fault = 'none', controller = lineController, surface = 'smooth', payload = 'light'} = {}) {
  if (!faultNames.includes(fault)) throw new RangeError('unknown fault');
  if (!['smooth','carpet'].includes(surface) || !['light','heavy'].includes(payload)) {
    throw new RangeError('unknown surface or payload');
  }
  const drag = surface === 'carpet' ? .007 : .003;
  const inertia = payload === 'heavy' ? .0016 : .0008;
  let x = -.42, y = .025, heading = 0, timeUs = 0;
  let leftSpeed = 0, rightSpeed = 0, leftAngle = 0, rightAngle = 0;
  const sensor = offset => {
    const sensorY = y + .09 * Math.sin(heading) + offset * Math.cos(heading);
    return Math.exp(-((sensorY / .034) ** 2));
  };
  let frame = {timeUs,x,y,heading,voltage:6,leftCurrent:0,rightCurrent:0,leftTicks:0,rightTicks:0,leftSensor:fault === 'left-sensor-open' ? 0 : sensor(.028),rightSensor:sensor(-.028),leftDuty:0,rightDuty:0};
  return {
    snapshot: () => ({...frame}),
    step() {
      const commanded = controller({...frame});
      const duty = key => {
        if (!Number.isFinite(commanded?.[key])) throw new TypeError('controller duty must be finite');
        return clamp(commanded[key], -1, 1);
      };
      const leftDuty = duty('left'), rightDuty = duty('right');
      // Averaged PWM, resistive motor model and Thevenin battery. No switching transients.
      const resistance = fault === 'weak-battery' ? 5 : .25;
      const motorR = 3.2, k = .08;
      const voltage = clamp((6 + resistance * k / motorR * (leftDuty * leftSpeed + rightDuty * rightSpeed))
        / (1 + resistance / motorR * (leftDuty ** 2 + rightDuty ** 2)), 0, 6);
      const leftCurrent = (leftDuty * voltage - k * leftSpeed) / motorR;
      const rightCurrent = (rightDuty * voltage - k * rightSpeed) / motorR;
      leftSpeed += dt * (k * leftCurrent - drag * leftSpeed) / inertia;
      rightSpeed += dt * (k * rightCurrent - drag * rightSpeed) / inertia;
      const advance = radius * (leftSpeed + rightSpeed) * dt / 2;
      const turn = radius * (rightSpeed - leftSpeed) * dt / track;
      x += advance * Math.cos(heading + turn / 2);
      y += advance * Math.sin(heading + turn / 2);
      heading += turn;
      leftAngle += dt * leftSpeed;
      rightAngle += dt * rightSpeed;
      timeUs += stepUs;
      frame = {timeUs,x,y,heading,voltage,leftCurrent,rightCurrent,leftTicks:Math.trunc(leftAngle/tickAngle),rightTicks:Math.trunc(rightAngle/tickAngle),
        leftSensor:fault === 'left-sensor-open' ? 0 : sensor(.028), rightSensor:sensor(-.028),leftDuty,rightDuty};
      return {...frame};
    },
  };
}

export function runScenario({steps = 300, ...options} = {}) {
  if (!Number.isSafeInteger(steps) || steps < 1 || steps > 10000) throw new RangeError('steps must be 1–10000');
  const sim = createSimulation(options);
  const frames = Array.from({length:steps}, () => sim.step());
  const channels = {
    voltage:['battery','voltage','V'], leftCurrent:['motor.left','current','A'], rightCurrent:['motor.right','current','A'],
    x:['chassis','x','m'], y:['chassis','y','m'], heading:['chassis','heading','rad'],
    leftTicks:['encoder.left','position','count'], rightTicks:['encoder.right','position','count'],
    leftSensor:['sensor.left','reflection','1'], rightSensor:['sensor.right','reflection','1'],
    leftDuty:['motor.left','duty','1'], rightDuty:['motor.right','duty','1'],
  };
  const traces = frames.flatMap(frame => Object.entries(channels).map(([field,[source,quantity,unit]]) => ({
    timeUs:frame.timeUs,source,quantity,unit,value:frame[field],
  })));
  return {frames,traces};
}
