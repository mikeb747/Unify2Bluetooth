import React, { useState } from 'react';
import {
  BridgeConfig,
  NRF24_HEADER_PINS,
  NRF52840_SUPERMINI_PINS,
  S3_ZERO_PADS,
  S3ZeroPad,
  USB_UNIFYING_CONTACTS,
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
  const [pcbSide, setPcbSide] = useState<'front' | 'back'>('front');
  const [dongleView, setDongleView] = useState<'exposed_pcb' | 'front_plug'>('exposed_pcb');
  const [hoveredNet, setHoveredNet] = useState<number | null>(null);
  const [selectedPadId, setSelectedPadId] = useState<string>('GPIO12');
  const [selectedNrf52PadId, setSelectedNrf52PadId] = useState<string>('P0.17');

  const isNrf52SingleChip = config.topology === 'nrf52840_single_chip';
  const isNrf24 = config.topology === 'nrf24_rf_emulator';
  const isStandaloneS3 = config.topology === 's3_standalone_ble_test';

  const assignablePads = S3_ZERO_PADS.filter((p) => p.canAssignUsbData && p.gpio !== null);
  const leftPads = S3_ZERO_PADS.filter((p) => p.side === 'left').sort((a, b) => a.index - b.index);
  const rightPads = S3_ZERO_PADS.filter((p) => p.side === 'right').sort((a, b) => a.index - b.index);
  const frontBottomPads = S3_ZERO_PADS.filter((p) => p.side === 'front_bottom').sort(
    (a, b) => a.index - b.index
  );
  const backInnerPads = S3_ZERO_PADS.filter((p) => p.side === 'back_inner').sort(
    (a, b) => a.index - b.index
  );

  const nrf52LeftPins = NRF52840_SUPERMINI_PINS.filter((p) => p.side === 'left').sort(
    (a, b) => a.index - b.index
  );
  const nrf52RightPins = NRF52840_SUPERMINI_PINS.filter((p) => p.side === 'right').sort(
    (a, b) => a.index - b.index
  );

  const selectedPad =
    S3_ZERO_PADS.find((p) => p.id === selectedPadId) || S3_ZERO_PADS[3];
  const selectedNrf52Pad =
    NRF52840_SUPERMINI_PINS.find((p) => p.id === selectedNrf52PadId) ||
    NRF52840_SUPERMINI_PINS[4];

  const activeSignalGpios: number[] = isNrf24
    ? [
        config.nrfCeGpio,
        config.nrfCsnGpio,
        config.nrfSckGpio,
        config.nrfMosiGpio,
        config.nrfMisoGpio,
        config.nrfIrqGpio,
      ]
    : config.topology === 'edge_pads_soft_host'
    ? [config.dMinusGpio, config.dPlusGpio]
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

  const dongleContactY: Record<1 | 2 | 3 | 4, number> =
    dongleView === 'exposed_pcb'
      ? { 1: 162, 2: 196, 3: 230, 4: 264 }
      : { 4: 162, 3: 196, 2: 230, 1: 264 };

  const getNrfPinCoords = (pinNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8): { x: number; y: number } => {
    const pin = NRF24_HEADER_PINS.find((p) => p.pinNumber === pinNumber)!;
    return {
      x: pin.col === 0 ? 190 : 224,
      y: 166 + pin.row * 34,
    };
  };

  const getPadFillColor = (pad: S3ZeroPad): string => {
    const isSelected = selectedPadId === pad.id;
    if (isStandaloneS3) {
      return isSelected ? '#38bdf8' : '#eab308';
    }
    if (isNrf24) {
      const matchedNrf = NRF24_HEADER_PINS.find((p) => p.targetPadId(config) === pad.id);
      if (matchedNrf) return matchedNrf.hexColor;
      return isSelected ? '#38bdf8' : '#eab308';
    } else {
      if (pad.id === '5V') return '#ef4444';
      if (pad.id === 'GND') return '#64748b';
      if (config.topology === 'edge_pads_soft_host' && config.dMinusGpio === pad.gpio) return '#f8fafc';
      if (config.topology === 'edge_pads_soft_host' && config.dPlusGpio === pad.gpio) return '#10b981';
      return isSelected ? '#38bdf8' : '#eab308';
    }
  };

  const pad5VCoords = getPadCoords(S3_ZERO_PADS[0]);
  const padGndCoords = getPadCoords(S3_ZERO_PADS[1]);
  const dMinusPad = S3_ZERO_PADS.find((p) => p.gpio === config.dMinusGpio);
  const dPlusPad = S3_ZERO_PADS.find((p) => p.gpio === config.dPlusGpio);
  const dMinusCoords =
    config.topology === 'edge_pads_soft_host' && dMinusPad
      ? getPadCoords(dMinusPad)
      : { x: 508, y: 74 };
  const dPlusCoords =
    config.topology === 'edge_pads_soft_host' && dPlusPad
      ? getPadCoords(dPlusPad)
      : { x: 532, y: 74 };

  const isDefaultNrfPins =
    config.nrfCeGpio === 9 &&
    config.nrfCsnGpio === 10 &&
    config.nrfSckGpio === 12 &&
    config.nrfMosiGpio === 11 &&
    config.nrfMisoGpio === 13 &&
    config.nrfIrqGpio === 8;

  return (
    <section id="wiring-studio" className="scroll-mt-20 space-y-6">
      {/* Section Header & 4-Model Selector */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="text-xs font-mono text-cyan-400">
            02. Interactive Hardware Architecture &amp; Wiring Studio
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100 mt-1">
            {isNrf52SingleChip
              ? 'Single-Chip SuperMini nRF52840 (No NRF24L01+ · No Dongle)'
              : isStandaloneS3
              ? 'Bare ESP32-S3-Zero Only (Zero-Wiring BLE 5.0 Test & Serial Relay)'
              : isNrf24
              ? 'ESP32-S3-Zero + DKJNA NRF24L01+ 2.4 GHz Wiring Studio'
              : 'ESP32-S3-Zero + Direct-Wired Logitech USB-A Dongle Studio'}
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            {isNrf52SingleChip
              ? 'Zero external radio modules and zero soldering required. The Nordic nRF52840 natively speaks both Logitech Unifying ESB and BLE 5.0 HID on one single chip via MPSL radio timeslots.'
              : isStandaloneS3
              ? 'Flash your bare ESP32-S3-Zero via USB-C right now with zero wires to verify BLE 5.0 Composite HID pairing with your Xiaomi Pad 7—then attach your NRF24L01+ or Logitech USB dongle to receive wireless K400 Plus input.'
              : isNrf24
              ? 'Wire your DKJNA 8-pin NRF24L01+ transceiver directly to the ESP32-S3-Zero hardware FSPI pads (GPIO 8–13) and 3V3 / GND rail—no Logitech USB dongle needed.'
              : "Plug your 5V USB-C power cable into the ESP32-S3-Zero's USB-C port and wire the 4 contacts of the Logitech USB Type-A Unifying Receiver directly to the board's pads."}
          </p>
        </div>

        {/* 5-Way Architecture Model Switcher */}
        <div className="inline-flex flex-wrap items-center p-1 bg-slate-900 border border-slate-800 rounded-lg gap-1">
          <button
            type="button"
            onClick={() =>
              onChangeConfig((prev) => ({
                ...prev,
                topology: 's3_standalone_ble_test',
              }))
            }
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              isStandaloneS3
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            S3-Zero Only (BLE Test)
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeConfig((prev) => ({
                ...prev,
                topology: 'nrf24_rf_emulator',
              }))
            }
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              isNrf24
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            S3-Zero + NRF24L01+
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeConfig((prev) => ({
                ...prev,
                topology: 'edge_pads_soft_host',
              }))
            }
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              config.topology === 'edge_pads_soft_host'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            S3-Zero + USB-A Dongle
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeConfig((prev) => ({
                ...prev,
                topology: 'usbc_native_otg',
              }))
            }
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              config.topology === 'usbc_native_otg'
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            S3-Zero USB-C OTG
          </button>
          <button
            type="button"
            onClick={() =>
              onChangeConfig((prev) => ({
                ...prev,
                topology: 'nrf52840_single_chip',
              }))
            }
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              isNrf52SingleChip
                ? 'bg-cyan-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Single-Chip nRF52840
          </button>
        </div>
      </div>

      {/* Mode-Specific Hardware Callout */}
      {isStandaloneS3 && (
        <div className="p-4 rounded-xl bg-amber-950/35 border border-amber-700/70 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-100 leading-relaxed">
            <span className="font-semibold text-amber-300">
              Hard Silicon Limit — Why Bare ESP32-S3-Zero Alone Cannot Receive K400 Plus Wireless RF:
            </span>{' '}
            The <strong className="text-white">ESP32-S3FH4R2</strong> internal 2.4 GHz radio only
            supports Wi-Fi and Bluetooth LE—it has no hardware support for Logitech&apos;s proprietary
            2 Mbps Nordic Enhanced ShockBurst (ESB) radio protocol. Use this{' '}
            <strong className="text-cyan-300">Standalone BLE Test</strong> mode today (0 wires) to
            verify flashing, the <code className="font-mono text-amber-200">GPIO 21</code> RGB LED,
            and live BLE Keyboard/Mouse/Media control on your Xiaomi Pad 7 via the{' '}
            <code className="font-mono text-amber-200">B</code> button or Serial Monitor—then attach
            your <strong className="text-white">NRF24L01+</strong> or{' '}
            <strong className="text-white">Logitech Unifying USB dongle</strong> to bridge the K400
            Plus wirelessly.
          </div>
        </div>
      )}
      {isNrf52SingleChip && (
        <div className="p-4 rounded-xl bg-emerald-950/35 border border-emerald-700/60 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-sm text-emerald-100 leading-relaxed">
            <span className="font-semibold text-emerald-300">
              Why Only a Nordic nRF52840 Works Without an NRF24L01+ OR a Logitech Dongle:
            </span>{' '}
            Logitech Unifying uses Nordic Semiconductor&apos;s proprietary 2 Mbps Enhanced ShockBurst
            (ESB) physical radio layer, which ESP32 silicon cannot demodulate without an external
            NRF24L01+ or USB dongle. A ~$3 <strong className="text-white">SuperMini nRF52840</strong>{' '}
            (Pro Micro / nice!nano V2 clone) has both <strong className="text-white">native ESB</strong>{' '}
            and <strong className="text-white">BLE 5.0</strong> built into one chip, plus an onboard
            LiPo charger and drag-and-drop UF2 bootloader—requiring{' '}
            <strong className="text-emerald-300">zero solder joints</strong>.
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
            Connect <strong className="text-white">NRF24 Pin 2 (VCC)</strong> exclusively to the{' '}
            <code className="font-mono text-amber-200 font-semibold">3V3</code> pad—
            <strong className="text-red-300">never connect it to 5V</strong>. Solder a{' '}
            <code className="font-mono text-amber-200 font-semibold">10 µF – 47 µF</code> capacitor
            directly across Pin 2 (<code className="font-mono">VCC / +ve</code>) and the square Pin 1 (
            <code className="font-mono">GND / −ve</code>, shorter leg / striped side).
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
            . Assign each wire to a unique castellated pad.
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

      {/* Main 2-Column Interactive Studio */}
      {isNrf52SingleChip ? (
        /* SINGLE-CHIP nRF52840 ZERO-MODULE VIEW */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left 7 Cols: Interactive SuperMini nRF52840 SVG + Internal MPSL Radio Architecture */}
          <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-200">
                  SuperMini nRF52840 Zero-Wire Architecture
                </span>
                <span aria-hidden="true">·</span>
                <span>Click any pin to inspect</span>
              </div>

              <div className="inline-flex items-center p-0.5 bg-slate-950 border border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      nrf52PowerSource: 'usb_c_only',
                    }))
                  }
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    config.nrf52PowerSource === 'usb_c_only'
                      ? 'bg-slate-800 text-cyan-300 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  USB-C Power (0 Solder)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      nrf52PowerSource: 'lipo_battery_3v7',
                    }))
                  }
                  className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    config.nrf52PowerSource === 'lipo_battery_3v7'
                      ? 'bg-slate-800 text-cyan-300 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  3.7V LiPo Battery (B+ / B-)
                </button>
              </div>
            </div>

            <div className="relative w-full bg-slate-950 border border-slate-800/80 rounded-lg overflow-hidden">
              <svg
                viewBox="0 0 740 460"
                className="w-full h-auto select-none"
                role="img"
                aria-label="Single-Chip SuperMini nRF52840 Zero-Module Logitech Unifying to Xiaomi Pad 7 BLE Architecture"
              >
                <defs>
                  <pattern id="nrf52Grid" width="20" height="20" patternUnits="userSpaceOnUse">
                    <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="0.6" />
                  </pattern>
                </defs>
                <rect width="740" height="460" fill="url(#nrf52Grid)" />

                {/* Left RF Wave: Logitech K400 Plus -> nRF52840 Native ESB */}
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
                    Logitech K400 Plus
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

                  {/* Animated-style Wireless Arrow into nRF52840 */}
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

                {/* Right RF Wave: nRF52840 BLE 5.0 -> Xiaomi Pad 7 */}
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
                    Xiaomi Pad 7
                  </text>
                  <text
                    x="632"
                    y="196"
                    textAnchor="middle"
                    fill="#cbd5e1"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    HyperOS / Android BLE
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

                {/* CENTER: Single-Chip SuperMini nRF52840 Board Footprint */}
                <g>
                  {/* Top USB-C Power / UF2 Flashing Port */}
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

                  {/* Deep Midnight Black/Blue PCB Body (Pro Micro Footprint) */}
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

                  {/* B+ / B- Onboard LiPo Charger Pads Below USB-C */}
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
                      fill={config.nrf52PowerSource === 'lipo_battery_3v7' ? '#64748b' : '#334155'}
                      stroke="#090d16"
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

                  {/* Onboard Status LED (P0.15) */}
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

                  {/* Center Nordic nRF52840 QFN Chip with MPSL Timeslot Engine */}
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
                    const isSelected = selectedNrf52PadId === pin.id;
                    const isPairPin = pin.id === config.nrf52PairTriggerPin;
                    return (
                      <g
                        key={pin.id}
                        onClick={() => setSelectedNrf52PadId(pin.id)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx="282"
                          cy={py}
                          r="7"
                          fill={
                            isPairPin
                              ? '#f59e0b'
                              : pin.category === 'ground'
                              ? '#64748b'
                              : isSelected
                              ? '#38bdf8'
                              : '#eab308'
                          }
                          stroke={isSelected ? '#ffffff' : '#090d16'}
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
                    const isSelected = selectedNrf52PadId === pin.id;
                    return (
                      <g
                        key={pin.id}
                        onClick={() => setSelectedNrf52PadId(pin.id)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx="458"
                          cy={py}
                          r="7"
                          fill={
                            pin.category === 'power'
                              ? '#ef4444'
                              : pin.category === 'reset'
                              ? '#ec4899'
                              : pin.category === 'ground'
                              ? '#64748b'
                              : isSelected
                              ? '#38bdf8'
                              : '#eab308'
                          }
                          stroke={isSelected ? '#ffffff' : '#090d16'}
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

                {/* Bottom Power Mode Banner Inside SVG */}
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
                    : 'Power: Optional 3.7V LiPo on B+ / B- (Onboard charger recharges via USB-C · ~40 hrs runtime)'}
                </text>
              </svg>
            </div>

            {/* Selected nRF52840 Pad Inspector */}
            <div className="mt-4 p-3.5 bg-slate-950 border border-slate-800 rounded-lg">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="font-mono font-semibold text-cyan-400">
                  Selected Pin: {selectedNrf52Pad.pinCode}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedNrf52Pad.side} header</span>
              </div>
              <div className="text-sm text-slate-200 mt-0.5">{selectedNrf52Pad.functions}</div>
            </div>
          </div>

          {/* Right 5 Cols: Zero-Wiring Setup Checklist + 3-Model Hardware Comparison Matrix */}
          <div className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Radio className="w-4 h-4 text-cyan-400" />
                  Zero-External-Module Hardware Setup
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  No NRF24L01+, no Logitech USB dongle, and no SPI wiring required
                </p>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg flex items-start gap-2.5">
                  <Usb className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-100">
                      1. Single Board Required (~£3–£4)
                    </div>
                    <p className="text-slate-400 mt-0.5 leading-relaxed">
                      Order a <strong className="text-slate-200">SuperMini nRF52840</strong> (also
                      sold as <code className="font-mono text-slate-200">Pro Micro nRF52840</code> or{' '}
                      <code className="font-mono text-slate-200">nice!nano V2</code> clone). Plug a
                      USB-C cable in for power and UF2 drag-and-drop flashing.
                    </p>
                  </div>
                </div>

                <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg flex items-start gap-2.5">
                  <BatteryCharging className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-slate-100">
                      2. Ultra-Low Power (~12 mA) + Optional LiPo Battery
                    </div>
                    <p className="text-slate-400 mt-0.5 leading-relaxed">
                      Unlike ESP32 (~70–90 mA), the nRF52840 draws ~12 mA active. You can either run
                      off USB-C with zero soldering or solder a tiny 500 mAh 3.7V LiPo to{' '}
                      <code className="font-mono text-slate-200">B+</code> and{' '}
                      <code className="font-mono text-slate-200">B-</code> for a standalone wireless
                      pocket dongle.
                    </p>
                  </div>
                </div>
              </div>

              {/* Optional Re-Pair Pin Selector */}
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">
                    Optional Re-Pair Trigger Pin (Short to GND 2s)
                  </span>
                  <select
                    value={config.nrf52PairTriggerPin}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        nrf52PairTriggerPin: e.target.value as BridgeConfig['nrf52PairTriggerPin'],
                      }))
                    }
                    className="px-2 py-1 text-xs font-mono bg-slate-900 border border-slate-700 rounded text-cyan-300"
                  >
                    <option value="P0.17">P0.17 (Default)</option>
                    <option value="P0.06">P0.06 (TX Pad)</option>
                    <option value="P0.20">P0.20</option>
                  </select>
                </div>
                <p className="text-[11px] text-slate-400">
                  On first boot with empty flash, the board automatically enters K400 Plus pairing
                  mode—no external button needed unless you later pair a different keyboard.
                </p>
              </div>
            </div>

            {/* Direct Side-by-Side Comparison of All 3 Physical Hardware Models */}
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-200">
                All Hardware Models Compared (No NRF24L01+ vs With NRF24L01+)
              </div>
              <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden bg-slate-950 text-[11px]">
                <div className="p-2.5 flex items-center justify-between gap-2 bg-cyan-950/30">
                  <div>
                    <div className="font-semibold text-cyan-300">
                      Model A · SuperMini nRF52840 (Active)
                    </div>
                    <div className="text-slate-400">
                      No NRF24L01+ · No Logitech Dongle · 0 Solder Joints · Zephyr/NCS UF2
                    </div>
                  </div>
                  <span className="font-mono text-emerald-400 shrink-0">~£3.50</span>
                </div>
                <div className="p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-200">
                      Model B · ESP32-S3-Zero + USB-A Dongle
                    </div>
                    <div className="text-slate-400">
                      No NRF24L01+ · Uses Logitech Dongle · 4 Wires · Arduino IDE
                    </div>
                  </div>
                  <span className="font-mono text-slate-300 shrink-0">~£8 + Dongle</span>
                </div>
                <div className="p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-200">
                      Model C · ESP32-S3-Zero + DKJNA NRF24L01+
                    </div>
                    <div className="text-slate-400">
                      No Logitech Dongle · 8 Wires + 10µF Cap · Arduino IDE RF24
                    </div>
                  </div>
                  <span className="font-mono text-slate-300 shrink-0">~£10.50</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ESP32-S3-ZERO VIEWS (NRF24L01+ OR USB-A DONGLE) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="font-semibold text-slate-200">Interactive PCB Vector View</span>
                <span aria-hidden="true">·</span>
                <span>Click any pad to inspect</span>
                <span aria-hidden="true">·</span>
                <span>Hover wires to trace</span>
              </div>

              <div className="flex items-center gap-2">
                {!isNrf24 && !isStandaloneS3 && (
                  <div className="inline-flex items-center p-0.5 bg-slate-950 border border-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setDongleView('exposed_pcb')}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        dongleView === 'exposed_pcb'
                          ? 'bg-slate-800 text-cyan-300 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Dongle Top-Down
                    </button>
                    <button
                      type="button"
                      onClick={() => setDongleView('front_plug')}
                      className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        dongleView === 'front_plug'
                          ? 'bg-slate-800 text-cyan-300 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Dongle Inverted
                    </button>
                  </div>
                )}

                <div className="inline-flex items-center p-0.5 bg-slate-950 border border-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPcbSide('front')}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      pcbSide === 'front'
                        ? 'bg-slate-800 text-cyan-300 font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Front PCB (1–16)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPcbSide('back')}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      pcbSide === 'back'
                        ? 'bg-slate-800 text-cyan-300 font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Back PCB (17–45)
                  </button>
                </div>
              </div>
            </div>

            <div className="relative w-full bg-slate-950 border border-slate-800/80 rounded-lg overflow-hidden">
              <svg
                viewBox="0 0 740 480"
                className="w-full h-auto select-none"
                role="img"
                aria-label="ESP32-S3-Zero Interactive Hardware Wiring Diagram"
              >
                <defs>
                  <pattern id="pcbGrid" width="20" height="20" patternUnits="userSpaceOnUse">
                    <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" strokeWidth="0.6" />
                  </pattern>
                </defs>
                <rect width="740" height="480" fill="url(#pcbGrid)" />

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
                    {config.topology === 'usbc_native_otg'
                      ? 'USB-C OTG PORT'
                      : isStandaloneS3
                      ? 'USB-C TO PC'
                      : 'USB-C 5V POWER'}
                  </text>
                  <text
                    x="520"
                    y="32"
                    textAnchor="middle"
                    fill="#38bdf8"
                    fontSize="8"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {isStandaloneS3
                      ? 'FLASH + SERIAL RELAY'
                      : isNrf24
                      ? 'LDO → 3.3V RAIL'
                      : config.topology === 'edge_pads_soft_host'
                      ? 'FEEDS +5V PAD'
                      : 'GPIO 19/20 D-/D+'}
                  </text>
                </g>

                {isStandaloneS3 ? (
                  <g transform="translate(26, 118)">
                    <rect
                      x="0"
                      y="0"
                      width="284"
                      height="250"
                      rx="10"
                      fill="#0f172a"
                      stroke="#0284c7"
                      strokeWidth="1.5"
                      strokeDasharray="5 4"
                    />
                    <text
                      x="142"
                      y="30"
                      textAnchor="middle"
                      fill="#38bdf8"
                      fontSize="11.5"
                      fontWeight="700"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      Zero External Wiring Mode
                    </text>
                    <text
                      x="142"
                      y="50"
                      textAnchor="middle"
                      fill="#94a3b8"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      Plug USB-C into PC → Flash .ino
                    </text>
                    <rect x="18" y="68" width="248" height="72" rx="6" fill="#020617" stroke="#1e293b" />
                    <text
                      x="30"
                      y="88"
                      fill="#10b981"
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      WORKS TODAY (0 WIRES):
                    </text>
                    <text
                      x="30"
                      y="105"
                      fill="#cbd5e1"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      • BLE 5.0 Pair to Xiaomi Pad 7
                    </text>
                    <text
                      x="30"
                      y="120"
                      fill="#cbd5e1"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      • Tap &apos;B&apos; button → Cursor + Vol Up
                    </text>
                    <text
                      x="30"
                      y="134"
                      fill="#cbd5e1"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      • PC Serial Monitor → Type / !move
                    </text>

                    <rect x="18" y="152" width="248" height="82" rx="6" fill="#451a03" fillOpacity="0.45" stroke="#b45309" />
                    <text
                      x="30"
                      y="172"
                      fill="#fbbf24"
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      FOR WIRELESS K400 PLUS RF:
                    </text>
                    <text
                      x="30"
                      y="189"
                      fill="#fde68a"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      ESP32-S3 cannot decode Nordic ESB
                    </text>
                    <text
                      x="30"
                      y="204"
                      fill="#fde68a"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      natively. Next step: wire your
                    </text>
                    <text
                      x="30"
                      y="219"
                      fill="#fde68a"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      NRF24L01+ or Unifying USB dongle.
                    </text>

                    <path
                      d="M 284 125 L 382 125"
                      stroke="#38bdf8"
                      strokeWidth="2"
                      strokeDasharray="4 3"
                    />
                    <polygon points="386,125 376,119 376,131" fill="#38bdf8" />
                    <text
                      x="335"
                      y="115"
                      textAnchor="middle"
                      fill="#7dd3fc"
                      fontSize="8"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      BLE 5.0 HID
                    </text>
                  </g>
                ) : isNrf24 ? (
                  <g>
                    <text
                      x="24"
                      y="104"
                      fill="#e2e8f0"
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      DKJNA NRF24L01+ Module (Top Component View)
                    </text>
                    <text
                      x="24"
                      y="119"
                      fill="#94a3b8"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      Antenna Left · Crystal Top · Bottom-Right Square = Pin 1 GND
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
                    <path
                      d="M 74 282 L 74 148 L 36 148 L 36 168 L 62 168 L 62 188 L 36 188 L 36 208 L 62 208 L 62 228 L 36 228 L 36 248 L 62 248 L 62 268 L 42 268"
                      fill="none"
                      stroke="#d97706"
                      strokeWidth="4.5"
                    />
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
                          fill="#fdba74"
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

                    {NRF24_HEADER_PINS.map((pin) => {
                      const pos = getNrfPinCoords(pin.pinNumber);
                      const isActive = hoveredNet === pin.pinNumber;
                      return (
                        <g
                          key={pin.pinNumber}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                          onMouseLeave={() => setHoveredNet(null)}
                        >
                          {pin.isSquarePad ? (
                            <rect
                              x={pos.x - 9}
                              y={pos.y - 9}
                              width="18"
                              height="18"
                              rx="2"
                              fill={isActive ? '#ffffff' : pin.hexColor}
                              stroke="#090d16"
                              strokeWidth="2"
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
                            fill="#090d16"
                            fontSize="8"
                            fontWeight="800"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {pin.pinNumber}
                          </text>
                        </g>
                      );
                    })}

                    <g transform="translate(24, 326)">
                      <rect x="0" y="0" width="224" height="112" rx="6" fill="#0f172a" stroke="#1e293b" />
                      <text
                        x="10"
                        y="17"
                        fill="#cbd5e1"
                        fontSize="9"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        2×4 Header Pin Map (Looking at Top)
                      </text>
                      {NRF24_HEADER_PINS.map((pin) => {
                        const lx = pin.col === 0 ? 10 : 118;
                        const ly = 36 + pin.row * 19;
                        const isActive = hoveredNet === pin.pinNumber;
                        return (
                          <g
                            key={pin.pinNumber}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                            onMouseLeave={() => setHoveredNet(null)}
                          >
                            <circle cx={lx + 4} cy={ly - 3} r="3.5" fill={pin.hexColor} />
                            <text
                              x={lx + 12}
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
                  <g transform="translate(26, 105)">
                    <text
                      x="0"
                      y="-16"
                      fill="#e2e8f0"
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      Logitech Unifying USB-A Receiver
                    </text>
                    <text
                      x="0"
                      y="-3"
                      fill="#94a3b8"
                      fontSize="9.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {dongleView === 'exposed_pcb'
                        ? 'Contacts Facing UP (Pin 1 at Top)'
                        : 'Inverted View (Pin 4 at Top)'}
                    </text>
                    <rect
                      x="0"
                      y="18"
                      width="74"
                      height="150"
                      rx="10"
                      fill="#1e293b"
                      stroke="#475569"
                      strokeWidth="2"
                    />
                    <text
                      x="37"
                      y="93"
                      textAnchor="middle"
                      fill="#fb923c"
                      fontSize="10"
                      fontWeight="700"
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      LOGI
                    </text>
                    <rect
                      x="74"
                      y="28"
                      width="118"
                      height="130"
                      rx="4"
                      fill="#0f172a"
                      stroke="#64748b"
                      strokeWidth="1.8"
                    />
                    {USB_UNIFYING_CONTACTS.map((contact) => {
                      const cy = dongleContactY[contact.pinNumber] - 105;
                      const isHighlighted = hoveredNet === contact.pinNumber;
                      return (
                        <g
                          key={contact.pinNumber}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredNet(contact.pinNumber)}
                          onMouseLeave={() => setHoveredNet(null)}
                        >
                          <rect
                            x="84"
                            y={cy - 11}
                            width="102"
                            height="22"
                            rx="3"
                            fill={isHighlighted ? '#fef08a' : '#eab308'}
                            fillOpacity={isHighlighted ? '0.95' : '0.82'}
                            stroke={isHighlighted ? '#ffffff' : '#ca8a04'}
                            strokeWidth={isHighlighted ? '2' : '1'}
                          />
                          <text
                            x="91"
                            y={cy + 3.5}
                            fill="#090d16"
                            fontSize="9.5"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            Pin {contact.pinNumber}: {contact.signal}
                          </text>
                          <circle
                            cx="186"
                            cy={cy}
                            r="4.5"
                            fill={contact.hexColor}
                            stroke="#090d16"
                            strokeWidth="1.5"
                          />
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* ESP32-S3-Zero PCB */}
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

                  {pcbSide === 'front' ? (
                    <>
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
                      {frontBottomPads.map((pad) => {
                        const coords = getPadCoords(pad);
                        const isSelected = selectedPadId === pad.id;
                        return (
                          <g
                            key={pad.id}
                            onClick={() => setSelectedPadId(pad.id)}
                            className="cursor-pointer"
                          >
                            <circle
                              cx={coords.x}
                              cy={coords.y}
                              r="8.5"
                              fill={getPadFillColor(pad)}
                              stroke={isSelected ? '#ffffff' : '#090d16'}
                              strokeWidth="2"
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
                    </>
                  ) : (
                    <>
                      <text
                        x="520"
                        y="398"
                        textAnchor="middle"
                        fill="#f8fafc"
                        fontSize="14"
                        fontWeight="700"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        ESP32-S3-Zero
                      </text>
                      {backInnerPads.map((pad, idx) => {
                        const py = 160 + idx * 26;
                        return (
                          <g
                            key={pad.id}
                            onClick={() => setSelectedPadId(pad.id)}
                            className="cursor-pointer"
                          >
                            <circle cx={452} cy={py} r="8" fill="#eab308" stroke="#090d16" />
                            <text
                              x={466}
                              y={py + 3.5}
                              fill={pad.isStrapping ? '#fbbf24' : '#f1f5f9'}
                              fontSize="10"
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {pad.label}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  )}

                  {leftPads.map((pad) => {
                    const coords = getPadCoords(pad);
                    const isSelected = selectedPadId === pad.id;
                    return (
                      <g
                        key={pad.id}
                        onClick={() => setSelectedPadId(pad.id)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={coords.x - 10}
                          y={coords.y - 9}
                          width="24"
                          height="18"
                          rx="4"
                          fill={getPadFillColor(pad)}
                          stroke={isSelected ? '#ffffff' : '#090d16'}
                          strokeWidth={isSelected ? '2' : '1.5'}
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

                  {rightPads.map((pad) => {
                    const coords = getPadCoords(pad);
                    const isSelected = selectedPadId === pad.id;
                    return (
                      <g
                        key={pad.id}
                        onClick={() => setSelectedPadId(pad.id)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={coords.x - 14}
                          y={coords.y - 9}
                          width="24"
                          height="18"
                          rx="4"
                          fill={getPadFillColor(pad)}
                          stroke={isSelected ? '#ffffff' : '#090d16'}
                          strokeWidth={isSelected ? '2' : '1.5'}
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

                {isStandaloneS3 ? null : isNrf24 ? (
                  <g>
                    {NRF24_HEADER_PINS.map((pin) => {
                      const start = getNrfPinCoords(pin.pinNumber);
                      const target = getPadCoordsById(pin.targetPadId(config));
                      const isHighlighted = hoveredNet === pin.pinNumber;
                      const dimmed = hoveredNet !== null && !isHighlighted;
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
                      return (
                        <path
                          key={pin.pinNumber}
                          d={pathD}
                          fill="none"
                          stroke={pin.hexColor}
                          strokeWidth={isHighlighted ? '4' : '2.2'}
                          strokeOpacity={dimmed ? '0.22' : '0.92'}
                          strokeLinejoin="round"
                          onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                          onMouseLeave={() => setHoveredNet(null)}
                          className="cursor-pointer transition-all"
                        />
                      );
                    })}
                  </g>
                ) : (
                  <g>
                    <path
                      d={`M 212 ${dongleContactY[1]} C 300 ${dongleContactY[1]}, 300 ${pad5VCoords.y}, ${
                        pad5VCoords.x - 10
                      } ${pad5VCoords.y}`}
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth={hoveredNet === 1 ? '4.5' : '2.8'}
                      onMouseEnter={() => setHoveredNet(1)}
                      onMouseLeave={() => setHoveredNet(null)}
                      className="cursor-pointer"
                    />
                    <path
                      d={`M 212 ${dongleContactY[4]} C 290 ${dongleContactY[4]}, 290 ${padGndCoords.y}, ${
                        padGndCoords.x - 10
                      } ${padGndCoords.y}`}
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth={hoveredNet === 4 ? '4.5' : '2.8'}
                      onMouseEnter={() => setHoveredNet(4)}
                      onMouseLeave={() => setHoveredNet(null)}
                      className="cursor-pointer"
                    />
                    <path
                      d={`M 212 ${dongleContactY[2]} C 315 ${dongleContactY[2]}, 315 ${dMinusCoords.y}, ${
                        dMinusCoords.x - 10
                      } ${dMinusCoords.y}`}
                      fill="none"
                      stroke="#f8fafc"
                      strokeWidth={hoveredNet === 2 ? '4.5' : '2.8'}
                      onMouseEnter={() => setHoveredNet(2)}
                      onMouseLeave={() => setHoveredNet(null)}
                      className="cursor-pointer"
                    />
                    <path
                      d={`M 212 ${dongleContactY[3]} C 330 ${dongleContactY[3]}, 330 ${dPlusCoords.y}, ${
                        dPlusCoords.x - 10
                      } ${dPlusCoords.y}`}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth={hoveredNet === 3 ? '4.5' : '2.8'}
                      onMouseEnter={() => setHoveredNet(3)}
                      onMouseLeave={() => setHoveredNet(null)}
                      className="cursor-pointer"
                    />
                  </g>
                )}
              </svg>
            </div>

            <div className="mt-4 p-3.5 bg-slate-950 border border-slate-800 rounded-lg">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="font-mono font-semibold text-cyan-400">
                  Selected Pad: {selectedPad.id}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedPad.side.replace('_', ' ')} edge</span>
              </div>
              <div className="text-sm text-slate-200 mt-0.5">{selectedPad.functions}</div>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between gap-6">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-100">
                    {isStandaloneS3
                      ? 'Standalone Bare-Board Bench Test Controls'
                      : isNrf24
                      ? 'NRF24L01+ 8-Wire SPI Netlist'
                      : '4-Wire USB Type-A Solder Netlist'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isStandaloneS3
                      ? 'Zero soldering required—verify BLE HID on Xiaomi Pad 7 first'
                      : 'Hover any row to trace its wire on the PCB diagram'}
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
                    Reset FSPI
                  </button>
                )}
              </div>

              {isStandaloneS3 ? (
                <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg overflow-hidden bg-slate-950 text-xs">
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-cyan-300">Onboard B Button (GPIO 0)</span>
                      <span className="text-slate-400">Built-in</span>
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      Short-press once paired to Xiaomi Pad 7 to wiggle the mouse cursor (+35 / -35 px) and fire an Android Volume Up report.
                    </p>
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-emerald-300">Onboard RGB LED (GPIO 21)</span>
                      <span className="text-slate-400">WS2812</span>
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      Blue = Advertising BLE 5.0 · Green = Paired &amp; Connected to Xiaomi Pad 7 · Cyan Flash = Sending HID report.
                    </p>
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-slate-100">USB-C Serial Relay (115200)</span>
                      <span className="text-slate-400">USB CDC</span>
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      Type any text in Arduino Serial Monitor to type on the Xiaomi Pad 7, or send <code className="font-mono text-cyan-300">!volup</code>, <code className="font-mono text-cyan-300">!home</code>, <code className="font-mono text-cyan-300">!back</code>, <code className="font-mono text-cyan-300">!click</code>, or <code className="font-mono text-cyan-300">!move 40 -20</code>.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {isNrf24 ? (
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
                  ) : (
                    config.topology === 'edge_pads_soft_host' && (
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-xs font-medium text-slate-300 mb-1">
                            USB Pin 2: D- (White)
                          </label>
                          <select
                            value={config.dMinusGpio}
                            onChange={(e) =>
                              onChangeConfig((prev) => ({
                                ...prev,
                                dMinusGpio: Number(e.target.value),
                              }))
                            }
                            className="w-full px-3 py-2 text-xs font-mono bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                          >
                            {assignablePads.map((pad) => (
                              <option key={pad.id} value={pad.gpio!}>
                                Pad GPIO {pad.gpio}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-300 mb-1">
                            USB Pin 3: D+ (Green)
                          </label>
                          <select
                            value={config.dPlusGpio}
                            onChange={(e) =>
                              onChangeConfig((prev) => ({
                                ...prev,
                                dPlusGpio: Number(e.target.value),
                              }))
                            }
                            className="w-full px-3 py-2 text-xs font-mono bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
                          >
                            {assignablePads.map((pad) => (
                              <option key={pad.id} value={pad.gpio!}>
                                Pad GPIO {pad.gpio}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )
                  )}

                  <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg overflow-hidden bg-slate-950 max-h-[300px] overflow-y-auto">
                    {isNrf24
                      ? NRF24_HEADER_PINS.map((pin) => {
                          const isActive = hoveredNet === pin.pinNumber;
                          return (
                            <div
                              key={pin.pinNumber}
                              onMouseEnter={() => setHoveredNet(pin.pinNumber)}
                              onMouseLeave={() => setHoveredNet(null)}
                              className={`p-2.5 cursor-pointer ${
                                isActive ? 'bg-slate-800/80' : 'hover:bg-slate-900/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`w-2.5 h-2.5 shrink-0 ${
                                      pin.isSquarePad ? 'rounded-none' : 'rounded-full'
                                    }`}
                                    style={{ backgroundColor: pin.hexColor }}
                                  />
                                  <span className="font-semibold text-slate-100">
                                    Pin {pin.pinNumber}: {pin.name}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-600">
                                    ·
                                  </span>
                                  <span className="text-slate-400">{pin.wireColorName}</span>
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
                      : USB_UNIFYING_CONTACTS.map((contact) => {
                          const isActive = hoveredNet === contact.pinNumber;
                          return (
                            <div
                              key={contact.pinNumber}
                              onMouseEnter={() => setHoveredNet(contact.pinNumber)}
                              onMouseLeave={() => setHoveredNet(null)}
                              className={`p-3 cursor-pointer ${
                                isActive ? 'bg-slate-800/80' : 'hover:bg-slate-900/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                                <div className="flex items-center gap-2">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: contact.hexColor }}
                                  />
                                  <span className="font-semibold text-slate-100">
                                    Pin {contact.pinNumber}: {contact.signal}
                                  </span>
                                </div>
                                <span className="text-cyan-300 font-semibold">
                                  → {contact.targetPadLabel(config)}
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                                {contact.electricalNote(config)}
                              </p>
                            </div>
                          );
                        })}
                  </div>
                </>
              )}
            </div>

            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-cyan-400" />
                  Your Purchased Hardware Reference
                </div>
                <span className="text-xs font-mono text-slate-400">
                  {isNrf24 ? 'ESP32-S3-Zero + NRF24L01+' : 'ESP32-S3-Zero Only'}
                </span>
              </div>

              <div className={`grid gap-2.5 ${isNrf24 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {isNrf24 && (
                  <div className="rounded-lg overflow-hidden border border-slate-800 bg-slate-950 p-1.5 space-y-1">
                    <img
                      src={`${import.meta.env.BASE_URL}assets/aistudio/Screenshot_20261211-002144_8c9ab9e2.png`}
                      alt="DKJNA NRF24L01+ 2.4GHz Wireless Transceiver Module"
                      referrerPolicy="no-referrer"
                      className="w-full h-32 object-cover object-center rounded"
                    />
                    <div className="text-[11px] font-mono text-center text-slate-400">
                      NRF24L01+ (Square Pad = GND)
                    </div>
                  </div>
                )}
                <div className="rounded-lg overflow-hidden border border-slate-800 bg-slate-950 p-1.5 space-y-1">
                  <img
                    src={`${import.meta.env.BASE_URL}assets/aistudio/image_d3230a56.png`}
                    alt="diybits ESP32-S3-Zero ESP32-S3FH4R2 Front and Back Pinout Reference"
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
                  {isStandaloneS3
                    ? 'Ready to flash over USB-C right now with zero wires. When ready to receive wireless K400 Plus packets, wire your NRF24L01+ or Logitech USB dongle.'
                    : isNrf24
                    ? 'Keep the NRF24L01+ antenna 25–30 mm away from the ESP32-S3-Zero bottom red ceramic antenna.'
                    : 'Grouping all 4 wires on the top-left edge keeps the bottom ceramic BLE antenna clear.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
