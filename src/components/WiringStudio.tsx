import React, { useState } from 'react';
import {
  BridgeConfig,
  NRF24_HEADER_PINS,
  NRF52840_SUPERMINI_PINS,
  S3_ZERO_PADS,
  S3ZeroPad,
} from '../data/s3ZeroHardware';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Cpu,
  Info,
  Radio,
  RotateCcw,
  ShieldAlert,
  Usb,
} from 'lucide-react';

interface WiringStudioProps {
  config: BridgeConfig;
  onChangeConfig: (updater: (prev: BridgeConfig) => BridgeConfig) => void;
}

export const WiringStudio: React.FC<WiringStudioProps> = ({
  config,
  onChangeConfig,
}) => {
  const [hoveredNet, setHoveredNet] = useState<number | null>(null);
  const [pinnedNet, setPinnedNet] = useState<number | null>(null);

  const activeNet = hoveredNet ?? pinnedNet;
  const togglePinNet = (net: number) =>
    setPinnedNet((prev) => (prev === net ? null : net));

  const isNrf52SingleChip = config.topology === 'nrf52840_single_chip';
  const isNrf24Multi = config.topology === 'nrf24_multi_device';
  const isNrf24 = config.topology === 'nrf24_rf_emulator' || isNrf24Multi;
  const isUsbCOtg = config.topology === 'usbc_native_otg';

  const assignablePads = S3_ZERO_PADS.filter((p) => p.canAssignUsbData && p.gpio !== null);
  const leftPads = S3_ZERO_PADS.filter((p) => p.side === 'left').sort((a, b) => a.index - b.index);
  const rightPads = S3_ZERO_PADS.filter((p) => p.side === 'right').sort((a, b) => a.index - b.index);
  const frontBottomPads = S3_ZERO_PADS.filter((p) => p.side === 'front_bottom').sort(
    (a, b) => a.index - b.index
  );

  const nrf52LeftPins = NRF52840_SUPERMINI_PINS.filter((p) => p.side === 'left').sort(
    (a, b) => a.index - b.index
  );
  const nrf52RightPins = NRF52840_SUPERMINI_PINS.filter((p) => p.side === 'right').sort(
    (a, b) => a.index - b.index
  );

  const activeSignalGpios: number[] = isNrf24
    ? [
        config.nrfCeGpio,
        config.nrfCsnGpio,
        config.nrfSckGpio,
        config.nrfMosiGpio,
        config.nrfMisoGpio,
        config.nrfIrqGpio,
      ]
    : [];

  const duplicateGpios = activeSignalGpios.filter(
    (gpio, idx) => activeSignalGpios.indexOf(gpio) !== idx
  );
  const hasPinConflict = duplicateGpios.length > 0;

  const strappingPadsUsed = activeSignalGpios
    .map((gpio) => S3_ZERO_PADS.find((p) => p.gpio === gpio))
    .filter((p): p is S3ZeroPad => Boolean(p && p.isStrapping));

  const getPadCoords = (pad: S3ZeroPad): { x: number; y: number } => {
    if (pad.side === 'left') return { x: 400, y: 122 + pad.index * 30 };
    if (pad.side === 'right') return { x: 640, y: 122 + pad.index * 30 };
    if (pad.side === 'front_bottom') return { x: 595, y: 318 + pad.index * 24 };
    return { x: 520, y: 82 };
  };

  const getPadCoordsById = (id: string): { x: number; y: number; side: S3ZeroPad['side'] } => {
    const pad = S3_ZERO_PADS.find((p) => p.id === id);
    if (!pad) return { x: 520, y: 82, side: 'internal' };
    return { ...getPadCoords(pad), side: pad.side };
  };

  const getNrfPinCoords = (pinNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): { x: number; y: number } => {
    const pin = NRF24_HEADER_PINS.find((p) => p.pinNumber === pinNumber)!;
    return {
      x: pin.col === 0 ? 190 : 224,
      y: 166 + pin.row * 34,
    };
  };

  const getMatchedNrfPin = (pad: S3ZeroPad) => {
    if (!isNrf24) return undefined;
    return NRF24_HEADER_PINS.find((p) => p.targetPadId(config) === pad.id);
  };

  const getPadFillColor = (pad: S3ZeroPad): string => {
    const matchedNrf = getMatchedNrfPin(pad);
    if (matchedNrf) return matchedNrf.hexColor;
    return '#334155';
  };

  const getPadStrokeColor = (pad: S3ZeroPad): string => {
    const matchedNrf = getMatchedNrfPin(pad);
    if (matchedNrf && matchedNrf.pinNumber === 1) return '#cbd5e1';
    if (matchedNrf) return '#090d16';
    return '#1e293b';
  };

  const isDefaultNrfPins =
    config.nrfCeGpio === 9 &&
    config.nrfCsnGpio === 10 &&
    config.nrfSckGpio === 12 &&
    config.nrfMosiGpio === 11 &&
    config.nrfMisoGpio === 13 &&
    config.nrfIrqGpio === 8;

  return (
    <section id="step-2-wiring" className="scroll-mt-20 space-y-6">
      {/* Section Header */}
      <div className="pb-4 border-b border-slate-800">
        <div className="text-xs font-mono text-cyan-400">Step 2</div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-100 mt-1">
          Wiring Diagram
        </h2>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          {isNrf52SingleChip
            ? 'Zero external radio modules and zero soldering required. The SuperMini nRF52840 receives Logitech Unifying 2.4 GHz directly and broadcasts Bluetooth 5.0 HID from one board.'
            : isNrf24
            ? 'Connect your 8-pin NRF24L01+ transceiver to the ESP32-S3-Zero edge pads using standard colour-coded wiring (Red = +3.3V, Black = 0V/GND, unique colours for every SPI signal).'
            : 'Zero soldering required. Connect your Logitech Unifying USB-A receiver and a 5V power supply to a powered USB-C OTG Y-splitter plugged into the ESP32-S3-Zero.'}
        </p>
      </div>

      {/* Mode-Specific Hardware Callout */}
      {isNrf52SingleChip && (
        <div className="p-4 rounded-xl bg-emerald-950/35 border border-emerald-700/60 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-sm text-emerald-100 leading-relaxed">
            <span className="font-semibold text-emerald-300">
              Single-Chip Build — Zero Soldering Required:
            </span>{' '}
            The <strong className="text-white">SuperMini nRF52840</strong> (Pro Micro / nice!nano V2
            footprint) runs both Logitech Unifying ESB and Bluetooth 5.0 HID on its internal Nordic
            2.4 GHz radio. Plug into any USB-C power source, or optionally solder a 3.7V LiPo battery
            to <code className="font-mono text-emerald-200">B+</code> /{' '}
            <code className="font-mono text-emerald-200">B-</code>.
          </div>
        </div>
      )}

      {isNrf24 && (
        <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-700/70 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-100 leading-relaxed">
            <span className="font-semibold text-amber-300">
              3.3V Voltage &amp; Decoupling Rule for NRF24L01+:
            </span>{' '}
            Connect <strong className="text-white">Pin 2 VCC (Red)</strong> exclusively to the{' '}
            <code className="font-mono text-amber-200 font-semibold">3V3</code> pad—
            <strong className="text-red-300">never connect it to 5V</strong>. Solder a{' '}
            <code className="font-mono text-amber-200 font-semibold">10 µF – 47 µF</code> capacitor
            directly across Pin 2 (<code className="font-mono">VCC / +ve</code>) and the square Pin 1 (
            <code className="font-mono">GND / −ve</code>, Black wire).
          </div>
        </div>
      )}

      {isUsbCOtg && (
        <div className="p-4 rounded-xl bg-emerald-950/35 border border-emerald-700/60 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-sm text-emerald-100 leading-relaxed">
            <span className="font-semibold text-emerald-300">
              Powered USB-C OTG Y-Splitter (100% Wireless to Your Bluetooth Device):
            </span>{' '}
            The ESP32-S3-Zero has one USB-C port wired to its hardware{' '}
            <strong className="text-white">12 Mbps Full-Speed USB OTG</strong> peripheral (
            <code className="font-mono text-emerald-200">GPIO 19 / 20</code>) and no internal 5V
            boost converter. The Y-splitter lets a 5V wall charger or power bank power both the
            S3-Zero and the Logitech Unifying dongle simultaneously with zero soldering—nothing plugs
            into your tablet, phone, or computer.
          </div>
        </div>
      )}

      {hasPinConflict && (
        <div className="p-4 rounded-xl bg-red-950/50 border border-red-800/80 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="text-sm text-red-200">
            <span className="font-semibold text-red-100">Pin Assignment Conflict:</span> Multiple
            signals are assigned to{' '}
            <code className="font-mono">
              GPIO {Array.from(new Set(duplicateGpios)).join(', GPIO ')}
            </code>
            . Assign each wire to a unique edge pad.
          </div>
        </div>
      )}

      {strappingPadsUsed.length > 0 && (
        <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-800/70 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-200">
            <span className="font-semibold text-amber-100">Strapping Pin Caution:</span>{' '}
            {strappingPadsUsed.map((p) => p.strappingWarning).join(' ')}
          </div>
        </div>
      )}

      {/* Main 2-Column Diagram + Reference Panel */}
      {isNrf52SingleChip ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left 7 Cols: SuperMini nRF52840 Diagram */}
          <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="text-xs font-semibold text-slate-200">
                SuperMini nRF52840 Single-Chip Architecture
              </div>
              <div className="text-xs font-mono text-slate-400">
                {config.nrf52PowerSource === 'usb_c_only'
                  ? 'USB-C Power · 0 Solder Joints'
                  : '3.7V LiPo Battery on B+ / B-'}
              </div>
            </div>

            <div className="relative w-full bg-slate-950 border border-slate-800/80 rounded-lg overflow-hidden">
              <svg
                viewBox="0 0 740 460"
                className="w-full h-auto select-none"
                role="img"
                aria-label="Single-Chip SuperMini nRF52840 Logitech Unifying to Bluetooth LE Bridge Diagram"
              >
                <defs>
                  <pattern id="nrf52Grid" width="20" height="20" patternUnits="userSpaceOnUse">
                    <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="0.6" />
                  </pattern>
                </defs>
                <rect width="740" height="460" fill="url(#nrf52Grid)" />

                {/* Left RF: Logitech Unifying Device -> nRF52840 */}
                <g>
                  <rect
                    x="22"
                    y="148"
                    width="172"
                    height="140"
                    rx="10"
                    fill="#0f172a"
                    stroke="#f59e0b"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                  <text
                    x="108"
                    y="176"
                    textAnchor="middle"
                    fill="#fbbf24"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    Logitech Unifying
                  </text>
                  <text
                    x="108"
                    y="196"
                    textAnchor="middle"
                    fill="#cbd5e1"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    2.4 GHz Unifying ESB
                  </text>
                  <text
                    x="108"
                    y="214"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    2 Mbps GFSK · Ch 5–74
                  </text>
                  <text
                    x="108"
                    y="236"
                    textAnchor="middle"
                    fill="#fde68a"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    0xD3 AES-128 Keyboard
                  </text>
                  <text
                    x="108"
                    y="252"
                    textAnchor="middle"
                    fill="#fde68a"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    0xC2 Trackpad + 0xC3 Media
                  </text>
                  <text
                    x="108"
                    y="274"
                    textAnchor="middle"
                    fill="#10b981"
                    fontSize="8.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    NO USB DONGLE NEEDED
                  </text>

                  <path
                    d="M 196 218 L 266 218"
                    stroke="#f59e0b"
                    strokeWidth="2.5"
                    strokeDasharray="5 3"
                  />
                  <polygon points="268,218 258,212 258,224" fill="#f59e0b" />
                  <text
                    x="231"
                    y="208"
                    textAnchor="middle"
                    fill="#fbbf24"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Direct RF
                  </text>
                </g>

                {/* Right RF: nRF52840 BLE 5.0 -> Any Bluetooth Host */}
                <g>
                  <path
                    d="M 472 218 L 542 218"
                    stroke="#06b6d4"
                    strokeWidth="2.5"
                    strokeDasharray="5 3"
                  />
                  <polygon points="544,218 534,212 534,224" fill="#06b6d4" />
                  <text
                    x="507"
                    y="208"
                    textAnchor="middle"
                    fill="#38bdf8"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    BLE 5.0 HID
                  </text>

                  <rect
                    x="546"
                    y="148"
                    width="172"
                    height="140"
                    rx="10"
                    fill="#0f172a"
                    stroke="#06b6d4"
                    strokeWidth="1.5"
                  />
                  <text
                    x="632"
                    y="176"
                    textAnchor="middle"
                    fill="#38bdf8"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    Any Bluetooth Device
                  </text>
                  <text
                    x="632"
                    y="196"
                    textAnchor="middle"
                    fill="#cbd5e1"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Android · iOS · Win · Mac
                  </text>
                  <text
                    x="632"
                    y="216"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Composite UUID 0x1812
                  </text>
                  <text
                    x="632"
                    y="236"
                    textAnchor="middle"
                    fill="#bae6fd"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Report 0x01 · 6KRO Kbd
                  </text>
                  <text
                    x="632"
                    y="252"
                    textAnchor="middle"
                    fill="#bae6fd"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Report 0x02 · Trackpad
                  </text>
                  <text
                    x="632"
                    y="268"
                    textAnchor="middle"
                    fill="#bae6fd"
                    fontSize="8.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Report 0x03 · Media Keys
                  </text>
                </g>

                {/* CENTER: SuperMini nRF52840 Board */}
                <g>
                  <rect
                    x="332"
                    y="18"
                    width="76"
                    height="46"
                    rx="6"
                    fill="#cbd5e1"
                    stroke="#64748b"
                    strokeWidth="2"
                  />
                  <text
                    x="370"
                    y="44"
                    textAnchor="middle"
                    fill="#0f172a"
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    USB-C
                  </text>

                  <rect
                    x="278"
                    y="52"
                    width="184"
                    height="368"
                    rx="10"
                    fill="#0f172a"
                    stroke="#38bdf8"
                    strokeWidth="2"
                  />

                  {/* B+ / B- LiPo Pads (Red +V, Black 0V) */}
                  <g>
                    <rect
                      x="324"
                      y="72"
                      width="36"
                      height="20"
                      rx="3"
                      fill={config.nrf52PowerSource === 'lipo_battery_3v7' ? '#ef4444' : '#334155'}
                      stroke="#090d16"
                    />
                    <text
                      x="342"
                      y="85"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      B+
                    </text>

                    <rect
                      x="380"
                      y="72"
                      width="36"
                      height="20"
                      rx="3"
                      fill={config.nrf52PowerSource === 'lipo_battery_3v7' ? '#111827' : '#334155'}
                      stroke={config.nrf52PowerSource === 'lipo_battery_3v7' ? '#cbd5e1' : '#090d16'}
                    />
                    <text
                      x="398"
                      y="85"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      B-
                    </text>
                  </g>

                  {/* Onboard Status LED */}
                  <circle cx="370" cy="112" r="6" fill="#38bdf8" stroke="#bae6fd" strokeWidth="1.5" />
                  <text
                    x="370"
                    y="129"
                    textAnchor="middle"
                    fill="#7dd3fc"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    LED0 (P0.15)
                  </text>

                  {/* Center Nordic nRF52840 QFN */}
                  <rect
                    x="322"
                    y="150"
                    width="96"
                    height="120"
                    rx="6"
                    fill="#18181b"
                    stroke="#64748b"
                    strokeWidth="2"
                  />
                  <text
                    x="370"
                    y="174"
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    nRF52840
                  </text>
                  <text
                    x="370"
                    y="190"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Cortex-M4F 64MHz
                  </text>
                  <rect x="330" y="200" width="80" height="22" rx="3" fill="#78350f" />
                  <text
                    x="370"
                    y="214"
                    textAnchor="middle"
                    fill="#fde68a"
                    fontSize="7.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    ESB RX + NRF_ECB
                  </text>
                  <rect x="330" y="228" width="80" height="22" rx="3" fill="#0e7490" />
                  <text
                    x="370"
                    y="242"
                    textAnchor="middle"
                    fill="#cffafe"
                    fontSize="7.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    MPSL → BLE 5.0
                  </text>
                  <text
                    x="370"
                    y="263"
                    textAnchor="middle"
                    fill="#10b981"
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    1MB Flash · 256KB RAM
                  </text>

                  {/* Bottom Integrated 2.4GHz Ceramic Antenna */}
                  <rect
                    x="332"
                    y="376"
                    width="76"
                    height="24"
                    rx="3"
                    fill="#0284c7"
                    stroke="#7dd3fc"
                    strokeWidth="1.2"
                  />
                  <text
                    x="370"
                    y="391"
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    2.4GHz ANT
                  </text>
                  <text
                    x="370"
                    y="412"
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Single Shared ESB + BLE Antenna
                  </text>

                  {/* Left 12 Castellated Pins */}
                  {nrf52LeftPins.map((pin) => {
                    const py = 74 + pin.index * 28;
                    const isPairPin = pin.id === config.nrf52PairTriggerPin;
                    return (
                      <g key={pin.id}>
                        <circle
                          cx="282"
                          cy={py}
                          r="6.5"
                          fill={
                            isPairPin
                              ? '#f97316'
                              : pin.category === 'ground'
                              ? '#111827'
                              : '#334155'
                          }
                          stroke={pin.category === 'ground' ? '#cbd5e1' : '#090d16'}
                          strokeWidth="1.5"
                        />
                        <text
                          x="294"
                          y={py + 3}
                          fill="#e2e8f0"
                          fontSize="8.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pin.label}
                        </text>
                      </g>
                    );
                  })}

                  {/* Right 12 Castellated Pins */}
                  {nrf52RightPins.map((pin) => {
                    const py = 74 + pin.index * 28;
                    return (
                      <g key={pin.id}>
                        <circle
                          cx="458"
                          cy={py}
                          r="6.5"
                          fill={
                            pin.category === 'power'
                              ? '#ef4444'
                              : pin.category === 'reset'
                              ? '#a855f7'
                              : pin.category === 'ground'
                              ? '#111827'
                              : '#334155'
                          }
                          stroke={pin.category === 'ground' ? '#cbd5e1' : '#090d16'}
                          strokeWidth="1.5"
                        />
                        <text
                          x="446"
                          y={py + 3}
                          textAnchor="end"
                          fill="#e2e8f0"
                          fontSize="8.5"
                          fontWeight="600"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pin.label}
                        </text>
                      </g>
                    );
                  })}
                </g>

                <text
                  x="370"
                  y="445"
                  textAnchor="middle"
                  fill="#cbd5e1"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {config.nrf52PowerSource === 'usb_c_only'
                    ? 'Power: Plug into any USB-C charger or power bank · Total Solder Joints: 0'
                    : 'Power: 3.7V LiPo on B+ (Red) / B- (Black) · Onboard USB-C charger · ~40h runtime'}
                </text>
              </svg>
            </div>
          </div>

          {/* Right 5 Cols: Zero-Wiring Setup Notes */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4 h-full">
              <div>
                <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Radio className="w-4 h-4 text-cyan-400" />
                  Zero-External-Module Hardware Setup
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  No NRF24L01+, no Logitech USB dongle, and no SPI wiring required
                </p>
              </div>

              <div className="space-y-3 text-xs">
                <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-start gap-2.5">
                  <Usb className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-100">
                      1. Single Board Required (~£3–£4)
                    </div>
                    <p className="text-slate-400 mt-1 leading-relaxed">
                      Use a <strong className="text-slate-200">SuperMini nRF52840</strong> (also
                      sold as <code className="font-mono text-slate-200">Pro Micro nRF52840</code> or{' '}
                      <code className="font-mono text-slate-200">nice!nano V2</code>). Plug a USB-C
                      cable in for power and UF2 drag-and-drop flashing.
                    </p>
                  </div>
                </div>

                <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-start gap-2.5">
                  <BatteryCharging className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-100">
                      2. Ultra-Low Power (~12 mA) + Optional LiPo Battery
                    </div>
                    <p className="text-slate-400 mt-1 leading-relaxed">
                      Run directly off USB-C with zero soldering, or solder a 3.7V LiPo battery
                      (<strong className="text-red-400">Red</strong> to{' '}
                      <code className="font-mono text-slate-200">B+</code>,{' '}
                      <strong className="text-slate-200">Black</strong> to{' '}
                      <code className="font-mono text-slate-200">B-</code>) for a standalone
                      wireless bridge. You can toggle the power option in Step 3 below.
                    </p>
                  </div>
                </div>

                <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-100">
                      3. Automatic First-Boot Pairing
                    </div>
                    <p className="text-slate-400 mt-1 leading-relaxed">
                      On first boot with empty flash, the board enters Logitech Unifying pairing
                      mode automatically. To re-pair a different keyboard later, briefly short{' '}
                      <code className="font-mono text-orange-300">{config.nrf52PairTriggerPin}</code>{' '}
                      (highlighted orange) to <code className="font-mono text-slate-200">GND</code>{' '}
                      for 2 seconds.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ESP32-S3-ZERO VIEWS (NRF24L01+ OR USB-C OTG Y-SPLITTER) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-200">
                  {isNrf24Multi
                    ? 'ESP32-S3-Zero + NRF24L01+ Multi-Device Wiring Diagram'
                    : isNrf24
                    ? 'ESP32-S3-Zero + NRF24L01+ Wiring Diagram'
                    : 'ESP32-S3-Zero + Powered USB-C OTG Y-Splitter Diagram'}
                </span>
                <span aria-hidden="true">·</span>
                <span>Hover or tap wires to highlight</span>
              </div>
              {pinnedNet !== null ? (
                <button
                  type="button"
                  onClick={() => setPinnedNet(null)}
                  className="text-xs font-mono text-cyan-300 hover:text-cyan-200 underline underline-offset-2 cursor-pointer"
                >
                  Clear highlight
                </button>
              ) : isNrf24 ? (
                <div className="text-xs font-mono text-slate-400">
                  Red = +3.3V · Black = 0V/GND
                </div>
              ) : null}
            </div>

            <div className="relative w-full bg-slate-950 border border-slate-800/80 rounded-lg overflow-hidden">
              <svg
                viewBox="0 0 740 480"
                className="w-full h-auto select-none"
                role="img"
                aria-label="ESP32-S3-Zero Hardware Wiring Diagram"
              >
                <defs>
                  <pattern id="pcbGrid" width="20" height="20" patternUnits="userSpaceOnUse">
                    <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="0.6" />
                  </pattern>
                </defs>
                <rect
                  width="740"
                  height="480"
                  fill="url(#pcbGrid)"
                  onClick={() => setPinnedNet(null)}
                />

                {/* Top USB-C Label */}
                <g>
                  <rect
                    x="480"
                    y="6"
                    width="80"
                    height="34"
                    rx="5"
                    fill="#1e293b"
                    stroke="#475569"
                    strokeWidth="1.5"
                  />
                  <text
                    x="520"
                    y="20"
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="600"
                  >
                    {isUsbCOtg ? 'USB-C OTG PORT' : 'USB-C 5V POWER'}
                  </text>
                  <text
                    x="520"
                    y="32"
                    textAnchor="middle"
                    fill="#38bdf8"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {isNrf24 ? 'LDO → 3.3V RAIL' : 'GPIO 19/20 D-/D+'}
                  </text>
                </g>

                {isNrf24 ? (
                  <g>
                    <text
                      x="24"
                      y="104"
                      fill="#e2e8f0"
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      NRF24L01+ Module (Top Component View)
                    </text>
                    <text
                      x="24"
                      y="119"
                      fill="#94a3b8"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      Antenna Left · Crystal Top · Square Pad = Pin 1 GND
                    </text>

                    <rect
                      x="24"
                      y="130"
                      width="224"
                      height="174"
                      rx="6"
                      fill="#0f172a"
                      stroke="#475569"
                      strokeWidth="2"
                    />
                    {/* PCB Antenna Trace */}
                    <path
                      d="M 74 282 L 74 148 L 36 148 L 36 168 L 62 168 L 62 188 L 36 188 L 36 208 L 62 208 L 62 228 L 36 228 L 36 248 L 62 248 L 62 268 L 42 268"
                      fill="none"
                      stroke="#d97706"
                      strokeWidth="4.5"
                    />
                    {/* 16 MHz Crystal */}
                    <rect
                      x="100"
                      y="140"
                      width="72"
                      height="24"
                      rx="10"
                      fill="#cbd5e1"
                      stroke="#64748b"
                      strokeWidth="1.5"
                    />
                    <text
                      x="136"
                      y="155"
                      textAnchor="middle"
                      fill="#1e293b"
                      fontSize="8.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      16.000 MHz
                    </text>
                    {/* nRF24L01+ QFN IC */}
                    <rect
                      x="108"
                      y="188"
                      width="54"
                      height="54"
                      rx="3"
                      fill="#1e293b"
                      stroke="#64748b"
                      strokeWidth="1.5"
                    />
                    <text
                      x="135"
                      y="214"
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="8"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      nRF24L01+
                    </text>
                    {/* 2x4 Header Shroud */}
                    <rect
                      x="174"
                      y="148"
                      width="66"
                      height="140"
                      rx="4"
                      fill="#020617"
                      stroke="#334155"
                      strokeWidth="1.2"
                    />

                    {/* 10 µF Decoupling Capacitor across Pin 2 (+ Red) and Pin 1 (- Black) */}
                    {config.nrfUseDecouplingCap && (
                      <g>
                        <path
                          d="M 190 268 L 190 300 L 224 300 L 224 268"
                          fill="none"
                          stroke="#fbbf24"
                          strokeWidth="1.6"
                          strokeDasharray="3 2"
                        />
                        <rect
                          x="194"
                          y="292"
                          width="26"
                          height="16"
                          rx="3"
                          fill="#78350f"
                          stroke="#f59e0b"
                          strokeWidth="1.2"
                        />
                        <rect
                          x="216"
                          y="292"
                          width="4"
                          height="16"
                          rx="1.5"
                          fill="#e2e8f0"
                        />
                        <text
                          x="205"
                          y="303"
                          textAnchor="middle"
                          fill="#fef3c7"
                          fontSize="6.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          10µF
                        </text>
                        <text
                          x="184"
                          y="304"
                          textAnchor="end"
                          fill="#f87171"
                          fontSize="9.5"
                          fontWeight="800"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          +
                        </text>
                        <text
                          x="231"
                          y="304"
                          textAnchor="start"
                          fill="#f8fafc"
                          fontSize="10"
                          fontWeight="800"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          −
                        </text>
                      </g>
                    )}

                    {/* 8 Color-Coded Header Pins */}
                    {NRF24_HEADER_PINS.map((pin) => {
                      const pos = getNrfPinCoords(pin.pinNumber);
                      const isActive = activeNet === pin.pinNumber;
                      const isBlackPin = pin.pinNumber === 1;
                      return (
                        <g
                          key={pin.pinNumber}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                          onMouseLeave={() => setHoveredNet(null)}
                          onClick={() => togglePinNet(pin.pinNumber)}
                        >
                          {pin.isSquarePad ? (
                            <rect
                              x={pos.x - 9}
                              y={pos.y - 9}
                              width="18"
                              height="18"
                              rx="2"
                              fill={isActive ? '#ffffff' : pin.hexColor}
                              stroke={isBlackPin ? '#cbd5e1' : '#090d16'}
                              strokeWidth="1.8"
                            />
                          ) : (
                            <circle
                              cx={pos.x}
                              cy={pos.y}
                              r={isActive ? '9.5' : '8'}
                              fill={isActive ? '#ffffff' : pin.hexColor}
                              stroke="#090d16"
                              strokeWidth="2"
                            />
                          )}
                          <text
                            x={pos.x}
                            y={pos.y + 3}
                            textAnchor="middle"
                            fill={isBlackPin && !isActive ? '#f8fafc' : '#090d16'}
                            fontSize="8"
                            fontWeight="800"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {pin.pinNumber}
                          </text>
                        </g>
                      );
                    })}

                    {/* Pin Map Legend Box */}
                    <g transform="translate(24, 326)">
                      <rect x="0" y="0" width="224" height="118" rx="6" fill="#0f172a" stroke="#1e293b" />
                      <text
                        x="10"
                        y="17"
                        fill="#cbd5e1"
                        fontSize="9"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        2×4 Header Colour Key (Top View)
                      </text>
                      {NRF24_HEADER_PINS.map((pin) => {
                        const lx = pin.col === 0 ? 10 : 118;
                        const ly = 37 + pin.row * 20;
                        const isActive = activeNet === pin.pinNumber;
                        const isBlackPin = pin.pinNumber === 1;
                        return (
                          <g
                            key={pin.pinNumber}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                            onMouseLeave={() => setHoveredNet(null)}
                            onClick={() => togglePinNet(pin.pinNumber)}
                          >
                            <circle
                              cx={lx + 4}
                              cy={ly - 3}
                              r="4"
                              fill={pin.hexColor}
                              stroke={isBlackPin ? '#cbd5e1' : 'none'}
                              strokeWidth={isBlackPin ? '1.2' : '0'}
                            />
                            <text
                              x={lx + 13}
                              y={ly}
                              fill={isActive ? '#ffffff' : '#94a3b8'}
                              fontSize="8.5"
                              fontWeight={isActive ? '700' : '500'}
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {pin.pinNumber}:{pin.name}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  </g>
                ) : (
                  /* USB-C OTG Powered Y-Splitter Diagram */
                  <g>
                    <text
                      x="20"
                      y="32"
                      fill="#e2e8f0"
                      fontSize="11.5"
                      fontWeight="700"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      Powered USB-C OTG Y-Splitter (Zero Soldering)
                    </text>
                    <text
                      x="20"
                      y="47"
                      fill="#94a3b8"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      12 Mbps Full-Speed Host · Shared 5V VBUS · Wireless BLE Output
                    </text>

                    {/* Top-Left: Logitech Unifying USB-A Dongle */}
                    <g
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredNet(2)}
                      onMouseLeave={() => setHoveredNet(null)}
                      onClick={() => togglePinNet(2)}
                    >
                      <rect
                        x="20"
                        y="92"
                        width="96"
                        height="76"
                        rx="8"
                        fill="#1e293b"
                        stroke={activeNet === 2 ? '#10b981' : '#475569'}
                        strokeWidth={activeNet === 2 ? '2.5' : '1.8'}
                      />
                      <text
                        x="68"
                        y="118"
                        textAnchor="middle"
                        fill="#fb923c"
                        fontSize="11"
                        fontWeight="800"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        LOGI
                      </text>
                      <text
                        x="68"
                        y="134"
                        textAnchor="middle"
                        fill="#f1f5f9"
                        fontSize="9"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Unifying
                      </text>
                      <text
                        x="68"
                        y="150"
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="7.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        046D:C52B
                      </text>
                      <rect
                        x="116"
                        y="108"
                        width="30"
                        height="44"
                        rx="2"
                        fill="#cbd5e1"
                        stroke="#64748b"
                        strokeWidth="1.5"
                      />
                      <rect x="124" y="116" width="8" height="8" rx="1" fill="#334155" />
                      <rect x="124" y="136" width="8" height="8" rx="1" fill="#334155" />
                      <rect
                        x="146"
                        y="102"
                        width="32"
                        height="56"
                        rx="5"
                        fill="#0f172a"
                        stroke={activeNet === 2 ? '#10b981' : '#334155'}
                        strokeWidth="1.8"
                      />
                      <text
                        x="162"
                        y="128"
                        textAnchor="middle"
                        fill="#10b981"
                        fontSize="7"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        USB-A
                      </text>
                      <text
                        x="162"
                        y="139"
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="6.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        HOST
                      </text>
                      <text
                        x="20"
                        y="183"
                        fill="#cbd5e1"
                        fontSize="8.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        USB-A Female OTG Branch
                      </text>
                      <text
                        x="20"
                        y="196"
                        fill="#10b981"
                        fontSize="8"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        12 Mbps Full-Speed + 5V Out
                      </text>
                    </g>

                    {/* Bottom-Left: 5V Wall Charger / Power Bank */}
                    <g
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredNet(3)}
                      onMouseLeave={() => setHoveredNet(null)}
                      onClick={() => togglePinNet(3)}
                    >
                      <rect
                        x="20"
                        y="272"
                        width="126"
                        height="74"
                        rx="8"
                        fill="#1e1b2e"
                        stroke={activeNet === 3 ? '#ef4444' : '#7f1d1d'}
                        strokeWidth={activeNet === 3 ? '2.5' : '1.8'}
                      />
                      <text
                        x="83"
                        y="297"
                        textAnchor="middle"
                        fill="#fca5a5"
                        fontSize="10"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        5V USB Power Supply
                      </text>
                      <text
                        x="83"
                        y="314"
                        textAnchor="middle"
                        fill="#e2e8f0"
                        fontSize="8.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Wall Charger / Power Bank
                      </text>
                      <text
                        x="83"
                        y="331"
                        textAnchor="middle"
                        fill="#f87171"
                        fontSize="8"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        5V ≥ 1A (Standalone)
                      </text>
                      <rect
                        x="146"
                        y="291"
                        width="32"
                        height="36"
                        rx="5"
                        fill="#0f172a"
                        stroke={activeNet === 3 ? '#ef4444' : '#7f1d1d'}
                        strokeWidth="1.8"
                      />
                      <text
                        x="162"
                        y="307"
                        textAnchor="middle"
                        fill="#f87171"
                        fontSize="7"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        5V IN
                      </text>
                      <text
                        x="162"
                        y="318"
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="6.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        PWR
                      </text>
                      <text
                        x="20"
                        y="361"
                        fill="#cbd5e1"
                        fontSize="8.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Power-In Branch (USB-C / A)
                      </text>
                      <text
                        x="20"
                        y="374"
                        fill="#f87171"
                        fontSize="8"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Feeds S3-Zero + Dongle 5V
                      </text>
                    </g>

                    {/* Center-Left: Y-Splitter Hub */}
                    <g>
                      <rect
                        x="224"
                        y="174"
                        width="114"
                        height="96"
                        rx="10"
                        fill="#0f172a"
                        stroke={activeNet !== null ? '#38bdf8' : '#475569'}
                        strokeWidth="2"
                      />
                      <text
                        x="281"
                        y="196"
                        textAnchor="middle"
                        fill="#38bdf8"
                        fontSize="9.5"
                        fontWeight="800"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        USB-C OTG
                      </text>
                      <text
                        x="281"
                        y="210"
                        textAnchor="middle"
                        fill="#f8fafc"
                        fontSize="9.5"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Y-SPLITTER
                      </text>
                      <line x1="236" y1="219" x2="326" y2="219" stroke="#1e293b" strokeWidth="1" />
                      <text
                        x="281"
                        y="233"
                        textAnchor="middle"
                        fill="#10b981"
                        fontSize="7.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        D−/D+ → GPIO 19/20
                      </text>
                      <text
                        x="281"
                        y="246"
                        textAnchor="middle"
                        fill="#f87171"
                        fontSize="7.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        5V VBUS → Shared Rail
                      </text>
                      <text
                        x="281"
                        y="259"
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="7.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        GND → Common Ref
                      </text>
                    </g>

                    {/* Bottom Wireless Signal Path Callout */}
                    <g transform="translate(20, 404)">
                      <rect
                        x="0"
                        y="0"
                        width="354"
                        height="58"
                        rx="8"
                        fill="#020617"
                        stroke="#0369a1"
                        strokeWidth="1.2"
                        strokeDasharray="4 3"
                      />
                      <text
                        x="177"
                        y="20"
                        textAnchor="middle"
                        fill="#38bdf8"
                        fontSize="8.5"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        SIGNAL PATH (100% WIRELESS TO HOST)
                      </text>
                      <text
                        x="177"
                        y="36"
                        textAnchor="middle"
                        fill="#e2e8f0"
                        fontSize="8"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        Unifying (RF) → Dongle → Y-Splitter → S3-Zero
                      </text>
                      <text
                        x="177"
                        y="50"
                        textAnchor="middle"
                        fill="#10b981"
                        fontSize="8"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        → BLE 5.0 HID → Any Bluetooth Device
                      </text>
                    </g>
                  </g>
                )}

                {/* ESP32-S3-Zero Front PCB */}
                <g>
                  <rect
                    x="400"
                    y="74"
                    width="240"
                    height="346"
                    rx="10"
                    fill="#0c4a6e"
                    stroke="#0284c7"
                    strokeWidth="2"
                  />
                  <rect
                    x="418"
                    y="84"
                    width="204"
                    height="288"
                    rx="4"
                    fill="#082f49"
                    stroke="#0369a1"
                    strokeWidth="1"
                  />
                  <rect
                    x="476"
                    y="42"
                    width="88"
                    height="64"
                    rx="6"
                    fill="#cbd5e1"
                    stroke="#64748b"
                    strokeWidth="2"
                  />
                  <text
                    x="520"
                    y="76"
                    textAnchor="middle"
                    fill="#0f172a"
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    USB-C
                  </text>

                  {/* Center ESP32-S3FH4R2 Rotated QFN Chip */}
                  <g transform="translate(515, 255) rotate(-38)">
                    <rect
                      x="-52"
                      y="-52"
                      width="104"
                      height="104"
                      rx="4"
                      fill="#18181b"
                      stroke="#52525b"
                      strokeWidth="2"
                    />
                    <text
                      x="0"
                      y="-6"
                      textAnchor="middle"
                      fill="#e4e4e7"
                      fontSize="10"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      ESP32-S3
                    </text>
                    <text
                      x="0"
                      y="10"
                      textAnchor="middle"
                      fill="#a1a1aa"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      FH4R2
                    </text>
                  </g>
                  {/* Bottom Ceramic 2.4GHz Antenna */}
                  <rect
                    x="452"
                    y="388"
                    width="76"
                    height="24"
                    rx="2"
                    fill="#dc2626"
                    stroke="#fca5a5"
                    strokeWidth="1.2"
                  />

                  {/* Bottom Front Pads */}
                  {frontBottomPads.map((pad) => {
                    const coords = getPadCoords(pad);
                    return (
                      <g key={pad.id}>
                        <circle
                          cx={coords.x}
                          cy={coords.y}
                          r="8.5"
                          fill={getPadFillColor(pad)}
                          stroke={getPadStrokeColor(pad)}
                          strokeWidth="1.8"
                        />
                        <text
                          x={coords.x - 14}
                          y={coords.y + 3.5}
                          textAnchor="end"
                          fill="#e0f2fe"
                          fontSize="9.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pad.label}
                        </text>
                      </g>
                    );
                  })}

                  {/* Left Edge Pads */}
                  {leftPads.map((pad) => {
                    const coords = getPadCoords(pad);
                    return (
                      <g key={pad.id}>
                        <rect
                          x={coords.x - 10}
                          y={coords.y - 9}
                          width="24"
                          height="18"
                          rx="4"
                          fill={getPadFillColor(pad)}
                          stroke={getPadStrokeColor(pad)}
                          strokeWidth="1.6"
                        />
                        <text
                          x={coords.x + 19}
                          y={coords.y + 3.5}
                          fill="#f8fafc"
                          fontSize="10"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pad.label}
                        </text>
                      </g>
                    );
                  })}

                  {/* Right Edge Pads */}
                  {rightPads.map((pad) => {
                    const coords = getPadCoords(pad);
                    return (
                      <g key={pad.id}>
                        <rect
                          x={coords.x - 14}
                          y={coords.y - 9}
                          width="24"
                          height="18"
                          rx="4"
                          fill={getPadFillColor(pad)}
                          stroke={getPadStrokeColor(pad)}
                          strokeWidth="1.6"
                        />
                        <text
                          x={coords.x - 19}
                          y={coords.y + 3.5}
                          textAnchor="end"
                          fill="#f8fafc"
                          fontSize="10"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pad.label}
                        </text>
                      </g>
                    );
                  })}
                </g>

                {/* Routed Wires */}
                {isNrf24 ? (
                  <g>
                    {NRF24_HEADER_PINS.map((pin) => {
                      const start = getNrfPinCoords(pin.pinNumber);
                      const target = getPadCoordsById(pin.targetPadId(config));
                      const isHighlighted = activeNet === pin.pinNumber;
                      const dimmed = activeNet !== null && !isHighlighted;
                      const isBlackWire = pin.pinNumber === 1;

                      let pathD = '';
                      if (target.side === 'left') {
                        pathD = `M ${start.x} ${start.y} C 310 ${start.y}, 310 ${target.y}, ${
                          target.x - 10
                        } ${target.y}`;
                      } else {
                        const busY = 434 + (pin.pinNumber - 3) * 7.5;
                        const busRightX = 674 + (pin.pinNumber - 3) * 9.5;
                        const exitX = 272 + (pin.pinNumber - 3) * 14;
                        pathD = `M ${start.x} ${start.y} L ${exitX} ${start.y} L ${exitX} ${busY} L ${busRightX} ${busY} L ${busRightX} ${target.y} L ${
                          target.x + 10
                        } ${target.y}`;
                      }

                      if (isBlackWire) {
                        return (
                          <g
                            key={pin.pinNumber}
                            onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                            onMouseLeave={() => setHoveredNet(null)}
                            onClick={() => togglePinNet(pin.pinNumber)}
                            className="cursor-pointer transition-all"
                          >
                            {/* Subtle light outer outline so Black GND wire reads cleanly on dark canvas */}
                            <path
                              d={pathD}
                              fill="none"
                              stroke="#94a3b8"
                              strokeWidth={isHighlighted ? '6.5' : '4.2'}
                              strokeOpacity={dimmed ? '0.2' : '0.85'}
                              strokeLinejoin="round"
                            />
                            <path
                              d={pathD}
                              fill="none"
                              stroke="#090d16"
                              strokeWidth={isHighlighted ? '4' : '2.2'}
                              strokeOpacity={dimmed ? '0.35' : '1'}
                              strokeLinejoin="round"
                            />
                          </g>
                        );
                      }

                      return (
                        <path
                          key={pin.pinNumber}
                          d={pathD}
                          fill="none"
                          stroke={pin.hexColor}
                          strokeWidth={isHighlighted ? '4' : '2.3'}
                          strokeOpacity={dimmed ? '0.2' : '0.94'}
                          strokeLinejoin="round"
                          onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                          onMouseLeave={() => setHoveredNet(null)}
                          onClick={() => togglePinNet(pin.pinNumber)}
                          className="cursor-pointer transition-all"
                        />
                      );
                    })}
                  </g>
                ) : (
                  <g>
                    {/* Net 2: USB-A Female OTG Branch -> Y-Splitter */}
                    <path
                      d="M 178 130 C 204 130, 200 202, 224 202"
                      fill="none"
                      stroke="#10b981"
                      strokeWidth={activeNet === 2 ? '5' : '3.2'}
                      strokeOpacity={activeNet !== null && activeNet !== 2 ? '0.28' : '0.95'}
                      onMouseEnter={() => setHoveredNet(2)}
                      onMouseLeave={() => setHoveredNet(null)}
                      onClick={() => togglePinNet(2)}
                      className="cursor-pointer transition-all"
                    />
                    {/* Net 3: 5V Power-In Branch -> Y-Splitter */}
                    <path
                      d="M 178 309 C 204 309, 200 242, 224 242"
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth={activeNet === 3 ? '5' : '3.2'}
                      strokeOpacity={activeNet !== null && activeNet !== 3 ? '0.28' : '0.95'}
                      onMouseEnter={() => setHoveredNet(3)}
                      onMouseLeave={() => setHoveredNet(null)}
                      onClick={() => togglePinNet(3)}
                      className="cursor-pointer transition-all"
                    />
                    {/* Net 1: Y-Splitter USB-C Male -> S3-Zero Top USB-C Port */}
                    <g
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredNet(1)}
                      onMouseLeave={() => setHoveredNet(null)}
                      onClick={() => togglePinNet(1)}
                    >
                      <path
                        d="M 338 222 C 372 222, 344 58, 446 58"
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth={activeNet === 1 ? '5.5' : '3.6'}
                        strokeOpacity={activeNet !== null && activeNet !== 1 ? '0.28' : '0.95'}
                        className="transition-all"
                      />
                      <rect
                        x="446"
                        y="48"
                        width="30"
                        height="20"
                        rx="3"
                        fill={activeNet === 1 ? '#0284c7' : '#1e293b'}
                        stroke="#38bdf8"
                        strokeWidth={activeNet === 1 ? '2.2' : '1.6'}
                      />
                      <text
                        x="461"
                        y="61"
                        textAnchor="middle"
                        fill="#f8fafc"
                        fontSize="7"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        OTG
                      </text>
                      <text
                        x="386"
                        y="46"
                        textAnchor="middle"
                        fill={activeNet === 1 ? '#7dd3fc' : '#38bdf8'}
                        fontSize="8"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        USB-C Male (5V + D−/D+)
                      </text>
                    </g>
                  </g>
                )}
              </svg>
            </div>
          </div>

          {/* Right 5 Cols: Netlist & Hardware Reference */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-100">
                    {isNrf24
                      ? 'NRF24L01+ 8-Wire Colour Netlist'
                      : 'Powered USB-C OTG Y-Splitter Connections'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isNrf24
                      ? 'Hover or tap any row to trace its wire on the diagram'
                      : 'Hover or tap any branch to highlight its path on the diagram'}
                  </p>
                </div>

                {isNrf24 && !isDefaultNrfPins && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        nrfIrqGpio: 8,
                        nrfCeGpio: 9,
                        nrfCsnGpio: 10,
                        nrfMosiGpio: 11,
                        nrfSckGpio: 12,
                        nrfMisoGpio: 13,
                      }))
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-cyan-300 bg-slate-950 border border-slate-800 rounded-md whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Pins
                  </button>
                )}
              </div>

              {isNrf24 && (
                <div className="grid grid-cols-3 gap-2">
                  {NRF24_HEADER_PINS.filter((p) => p.configKey).map((pin) => {
                    const key = pin.configKey!;
                    return (
                      <div key={pin.pinNumber}>
                        <label className="block text-[11px] font-mono text-slate-300 mb-1">
                          Pin {pin.pinNumber}: {pin.name}
                        </label>
                        <select
                          value={config[key]}
                          onChange={(e) =>
                            onChangeConfig((prev) => ({
                              ...prev,
                              [key]: Number(e.target.value),
                            }))
                          }
                          className="w-full px-2 py-1.5 text-xs font-mono bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                        >
                          {assignablePads.map((pad) => (
                            <option key={pad.id} value={pad.gpio!}>
                              GPIO {pad.gpio}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg overflow-hidden bg-slate-950 max-h-[320px] overflow-y-auto">
                {isNrf24
                  ? NRF24_HEADER_PINS.map((pin) => {
                      const isActive = activeNet === pin.pinNumber;
                      const isBlackWire = pin.pinNumber === 1;
                      return (
                        <div
                          key={pin.pinNumber}
                          onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                          onMouseLeave={() => setHoveredNet(null)}
                          onClick={() => togglePinNet(pin.pinNumber)}
                          className={`p-3 sm:p-2.5 cursor-pointer transition-colors ${
                            isActive ? 'bg-slate-800/80' : 'hover:bg-slate-900/70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-mono">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-2.5 h-2.5 shrink-0 ${
                                  pin.isSquarePad ? 'rounded-none' : 'rounded-full'
                                } ${isBlackWire ? 'border border-slate-400' : ''}`}
                                style={{ backgroundColor: pin.hexColor }}
                              />
                              <span className="font-semibold text-slate-100">
                                Pin {pin.pinNumber}: {pin.name}
                              </span>
                              <span aria-hidden="true" className="text-slate-600">
                                ·
                              </span>
                              <span className="text-slate-300">{pin.wireColorName}</span>
                            </div>
                            <span className="text-cyan-300 font-semibold">
                              → {pin.targetLabel(config)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                            {pin.electricalNote(config)}
                          </p>
                        </div>
                      );
                    })
                  : [
                      {
                        net: 1,
                        color: '#38bdf8',
                        branch: 'USB-C Male Host Plug',
                        target: 'S3-Zero USB-C Port (GPIO 19/20)',
                        note: 'Plugs directly into the ESP32-S3-Zero USB-C port—delivers 5V power into the board while carrying 12 Mbps Full-Speed USB Host D−/D+ lines.',
                      },
                      {
                        net: 2,
                        color: '#10b981',
                        branch: 'USB-A Female OTG Port',
                        target: 'Logitech Unifying Dongle (046D:C52B)',
                        note: 'Plug your Logitech Unifying receiver straight in with zero soldering. Receives 5V power from the Y-splitter and speaks native 12 Mbps Full-Speed USB.',
                      },
                      {
                        net: 3,
                        color: '#ef4444',
                        branch: 'USB Power-In Branch',
                        target: '5V Wall Charger / Power Bank (≥ 1A)',
                        note: 'Injects 5V into the shared VBUS rail for both the S3-Zero and the Logitech dongle. Output to your Bluetooth device remains 100% wireless.',
                      },
                    ].map((item) => {
                      const isActive = activeNet === item.net;
                      return (
                        <div
                          key={item.net}
                          onMouseEnter={() => setHoveredNet(item.net)}
                          onMouseLeave={() => setHoveredNet(null)}
                          onClick={() => togglePinNet(item.net)}
                          className={`p-3 cursor-pointer transition-colors ${
                            isActive ? 'bg-slate-800/80' : 'hover:bg-slate-900/70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-mono">
                            <div className="flex items-center gap-2">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: item.color }}
                              />
                              <span className="font-semibold text-slate-100">
                                {item.branch}
                              </span>
                            </div>
                            <span className="text-cyan-300 font-semibold text-right">
                              → {item.target}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                            {item.note}
                          </p>
                        </div>
                      );
                    })}
              </div>
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-cyan-400" />
                  Hardware Reference
                </div>
                <span className="text-xs font-mono text-slate-400">
                  {isNrf24 ? 'ESP32-S3-Zero + NRF24L01+' : 'ESP32-S3-Zero + USB-C OTG Y-Splitter'}
                </span>
              </div>

              <div className={`grid gap-2.5 ${isNrf24 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {isNrf24 && (
                  <div className="rounded-lg overflow-hidden border border-slate-800 bg-slate-950 p-1.5 space-y-1">
                    <img
                      src={`${import.meta.env.BASE_URL}assets/aistudio/Screenshot_20261211-002144_8c9ab9e2.png`}
                      alt="NRF24L01+ 2.4GHz Wireless Transceiver Module"
                      referrerPolicy="no-referrer"
                      className="w-full h-32 object-cover object-center rounded"
                    />
                    <div className="text-[11px] font-mono text-center text-slate-400">
                      NRF24L01+ (Square Pad = Pin 1 GND)
                    </div>
                  </div>
                )}
                <div className="rounded-lg overflow-hidden border border-slate-800 bg-slate-950 p-1.5 space-y-1">
                  <img
                    src={`${import.meta.env.BASE_URL}assets/aistudio/image_d3230a56.png`}
                    alt="ESP32-S3-Zero Pinout Reference"
                    referrerPolicy="no-referrer"
                    className="w-full h-32 object-contain rounded"
                  />
                  <div className="text-[11px] font-mono text-center text-slate-400">
                    ESP32-S3-Zero (ESP32-S3FH4R2)
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 text-xs text-slate-400">
                <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <span>
                  {isNrf24
                    ? 'Keep the NRF24L01+ PCB antenna 25–30 mm away from the ESP32-S3-Zero bottom red ceramic antenna to prevent 2.4 GHz interference.'
                    : 'Flash the ESP32-S3-Zero directly on your PC first, then plug it into the Y-splitter with a 5V charger and the Logitech Unifying dongle.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Multi-Device Pairing & B Button Hold Guide (Only on 4th Model) */}
      {isNrf24Multi && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Multi-Device Pairing &amp; Onboard B Button Controls
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Same 8 wires — hardware 6-pipe MultiCeiver listens to up to 5 paired Logitech
                Unifying devices simultaneously on one shared channel
              </p>
            </div>
            <div className="text-xs font-mono text-cyan-400 tabular-nums">
              Pipe 1 (:00 Wake) · Pipe 0 (:01) · Pipes 2–5 (:02–:05)
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                <span className="font-bold text-fuchsia-300 tabular-nums">Hold B · 2 Seconds</span>
                <span className="text-slate-400">Magenta LED</span>
              </div>
              <div className="text-sm font-semibold text-slate-100">Add Another Device</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Hold onboard <code className="font-mono text-slate-200">B (GPIO 0)</code> until the
                RGB LED turns solid Magenta at <span className="font-mono tabular-nums">2s</span>,
                then release. Switch your new Logitech Unifying mouse or keyboard{' '}
                <strong className="text-slate-200">OFF → ON</strong> within 60s to add it to the
                next open slot (Slots 1–5) while keeping all existing devices paired.
              </p>
            </div>

            <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                <span className="font-bold text-red-300 tabular-nums">Hold B · 10 Seconds</span>
                <span className="text-slate-400">Red / Amber Flash</span>
              </div>
              <div className="text-sm font-semibold text-slate-100">Forget All Devices</div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Keep holding onboard <code className="font-mono text-slate-200">B (GPIO 0)</code>{' '}
                for a full <span className="font-mono tabular-nums">10s</span> until the RGB LED
                flashes Red/Amber. Wipes all 5 Unifying device slots and AES-128 keys from NVS
                flash and opens fresh pairing for Device 1.
              </p>
            </div>

            <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                <span className="font-bold text-emerald-300 tabular-nums">Slots 1–5 · Live</span>
                <span className="text-slate-400">Green / Cyan LED</span>
              </div>
              <div className="text-sm font-semibold text-slate-100">
                Simultaneous Keyboard + 5-Btn Mouse
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Any combination of Unifying keyboards, trackpads, 5-button mice (Left, Right,
                Middle, Back, Forward + wheel), or numpads work at the exact same time—merging click
                and modifier states across slots over one Bluetooth 5.0 connection.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
