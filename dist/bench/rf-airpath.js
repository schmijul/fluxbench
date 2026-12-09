export const airPathDefaults = Object.freeze({
  txXM: 0, txYM: 0, rxXM: 10, rxYM: 0,
  txAzimuthDeg: 0, rxAzimuthDeg: 180,
  txGainDbi: 2, rxGainDbi: 2,
  txBeamwidthDeg: 360, rxBeamwidthDeg: 360,
  txFrontBackDb: 25, rxFrontBackDb: 25,
});

const speedOfLightMPerS = 299_792_458;
const pathConstant = Math.log10(4 * Math.PI / speedOfLightMPerS);

function effectiveGain(gainDbi, azimuthDeg, bearingDeg, beamwidthDeg, frontBackDb) {
  if (beamwidthDeg === 360) return gainDbi;
  const offAxisDeg = Math.abs((bearingDeg - (azimuthDeg % 360) + 540) % 360 - 180);
  return gainDbi - Math.min(frontBackDb, 12 * (offAxisDeg / beamwidthDeg) ** 2);
}

/**
 * Idealized azimuth-only link budget at one carrier. +X is 0° and +Y is 90°.
 * The RX pattern faces back toward TX; both use a bounded parabola with
 * -3 dB at half the full beamwidth. 360° means horizontal omni.
 * The modeled coordinates are meters, never Workbench canvas pixels.
 */
export function calculateAirPath(props, frequencyHz, inputDbm) {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
    return { error: "the upstream transmit carrier must be a positive finite frequency in Hz." };
  }
  if (!Number.isFinite(inputDbm)) return { error: "the input power must be finite." };
  if (!Object.keys(airPathDefaults).every(key => Number.isFinite(props[key]))) {
    return { error: "antenna coordinates, azimuths, gains, beamwidths and front/back limits must be finite numbers." };
  }
  const {
    txXM, txYM, rxXM, rxYM, txAzimuthDeg, rxAzimuthDeg,
    txGainDbi, rxGainDbi, txBeamwidthDeg, rxBeamwidthDeg, txFrontBackDb, rxFrontBackDb,
  } = props;
  if ([txBeamwidthDeg, rxBeamwidthDeg].some(width => width <= 0 || width > 360)) {
    return { error: "antenna beamwidths must be greater than 0° and at most 360°." };
  }
  if (txFrontBackDb < 0 || rxFrontBackDb < 0) {
    return { error: "antenna front/back limits cannot be negative." };
  }

  const dx = rxXM - txXM;
  const dy = rxYM - txYM;
  const distanceM = Math.hypot(dx, dy);
  if (!Number.isFinite(distanceM) || distanceM <= 0) {
    return { error: "TX and RX antennas must have a positive finite separation in meters." };
  }
  // Friis free-space loss: 20 log10(4π d f / c). Use separate logarithms so
  // large or small finite distances and frequencies cannot overflow a product.
  const freeSpaceLossDb = 20 * (pathConstant + Math.log10(distanceM) + Math.log10(frequencyHz));
  // This is a far-field model. In particular do not report propagation gain
  // when d < λ/(4π); actual far-field separation also depends on antenna size.
  if (freeSpaceLossDb < 0) {
    return { error: "antenna separation is too small for this free-space model at the transmit carrier." };
  }
  const txBearing = Math.atan2(dy, dx) * 180 / Math.PI;
  const txGain = effectiveGain(txGainDbi, txAzimuthDeg, txBearing, txBeamwidthDeg, txFrontBackDb);
  const rxGain = effectiveGain(rxGainDbi, rxAzimuthDeg, txBearing + 180, rxBeamwidthDeg, rxFrontBackDb);
  const outputDbm = inputDbm + txGain + rxGain - freeSpaceLossDb;
  if (![txGain, rxGain, outputDbm].every(Number.isFinite)) {
    return { error: "the resulting gains or output power are outside the numeric range." };
  }
  return {
    distanceM, frequencyHz, txGainDbi: txGain, rxGainDbi: rxGain,
    freeSpaceLossDb, inputDbm, outputDbm,
  };
}
