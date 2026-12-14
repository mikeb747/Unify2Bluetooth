import React, { useState } from 'react';
import {
  BridgeConfig,
  K400_TEST_EVENTS,
  K400TestEvent,
  UNIFYING_PAIRING_STEPS,
} from '../data/s3ZeroHardware';
import { KeyRound, Keyboard, MousePointer, Radio, Sliders } from 'lucide-react';

interface K400HidLabProps {
  config: BridgeConfig;
  onChangeConfig: (updater: (prev: BridgeConfig) => BridgeConfig) => void;
}

export const K400HidLab: React.FC<K400HidLabProps> = ({
  config,
  onChangeConfig,
}) => {
  const [activeEvent, setActiveEvent] = useState<K400TestEvent>(K400_TEST_EVENTS[0]);
  const [activePairStep, setActivePairStep] = useState<number>(1);
  const [liveDelta, setLiveDelta] = useState<{ dx: number; dy: number; wheel: number; buttons: number }>({
    dx: 24,
    dy: -12,
    wheel: 0,
    buttons: 0,
  });
  const [isTrackpadActive, setIsTrackpadActive] = useState(false);

  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24 = config.topology === 'nrf24_rf_emulator';
  const isDirectRf = isNrf52 || isNrf24;

  const toHexByte = (n: number) => {
    const clamped = Math.max(-127, Math.min(127, Math.round(n)));
    const unsigned = clamped < 0 ? 256 + clamped : clamped;
    return unsigned.toString(16).toUpperCase().padStart(2, '0');
  };

  const scaledDx = Math.max(-127, Math.min(127, Math.round(liveDelta.dx * config.trackpadSpeedMultiplier)));
  const scaledDy = Math.max(-127, Math.min(127, Math.round(liveDelta.dy * config.trackpadSpeedMultiplier)));
  const scaledWheel = Math.max(
    -127,
    Math.min(
      127,
      Math.round(liveDelta.wheel * config.scrollMultiplier * (config.invertScroll ? -1 : 1))
    )
  );

  const handleTrackpadMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width - 0.5) * 64;
    const relY = ((e.clientY - rect.top) / rect.height - 0.5) * 64;
    setIsTrackpadActive(true);
    setLiveDelta((prev) => ({
      ...prev,
      dx: Math.round(relX),
      dy: Math.round(relY),
    }));
  };

  const currentPairStep =
    UNIFYING_PAIRING_STEPS.find((s) => s.step === activePairStep) || UNIFYING_PAIRING_STEPS[0];

  return (
    <section id="hid-lab" className="scroll-mt-20 space-y-6">
      {/* Section Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="text-xs font-mono text-cyan-400">
            03.{' '}
            {isNrf52
              ? 'nRF52840 MPSL Timeslot (Native ESB + Hardware NRF_ECB AES-128 & BLE 5.0)'
              : isNrf24
              ? '2.4 GHz Unifying ESB RF + Hardware AES-128 & BLE HID'
              : 'Composite BLE HID Translation & RF Tuning'}{' '}
            · Xiaomi Pad 7
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100 mt-1">
            Logitech K400 Plus Packet Inspector &amp; Tablet Calibration
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            {isNrf52
              ? 'The SuperMini nRF52840 time-slices its single internal 2.4 GHz radio via Nordic MPSL Timeslots: receiving 2 Mbps Logitech Unifying ESB frames directly, decrypting 0xD3 keystrokes in ~5 µs via NRF_ECB hardware AES, and transmitting BLE 5.0 Composite HID to your Xiaomi Pad 7.'
              : isNrf24
              ? 'Your NRF24L01+ receives raw 2 Mbps Logitech Unifying ESB packets directly from the K400 Plus; Core 1 decrypts 0xD3 keyboard frames with the ESP32-S3 hardware AES-128 engine (~18 µs) and Core 0 streams BLE 5.0 Composite HID to your Xiaomi Pad 7.'
              : 'The wired Unifying Receiver handles all 2.4 GHz RF and AES-128 keyboard decryption in hardware, outputting standard USB HID reports that the ESP32-S3-Zero scales and broadcasts as a unified 3-Report BLE HID peripheral to your Xiaomi Pad 7.'}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
          <span>Target Screen: 3200×2136 (144Hz)</span>
          <span aria-hidden="true">·</span>
          <span>Composite UUID: 0x1812</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left 7 Columns: Interactive K400 Plus Simulator, Pairing Handshake & Packet Translator */}
        <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-5">
          {/* Interactive K400 Plus Mini Physical Deck */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold text-slate-200">
                Logitech K400 Plus Interactive Input Deck
              </span>
              <span>Click any key or glide across the trackpad surface</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 bg-slate-900 p-3.5 rounded-lg border border-slate-800">
              <div className="md:col-span-8 space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsTrackpadActive(false);
                      setActiveEvent(K400_TEST_EVENTS[1]);
                    }}
                    className={`px-2.5 py-1.5 text-xs font-bold rounded border transition-all whitespace-nowrap shrink-0 ${
                      !isTrackpadActive && activeEvent.id === 'yellow_left_click'
                        ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                        : 'bg-amber-500/90 text-slate-950 border-amber-400 hover:bg-amber-400'
                    }`}
                  >
                    ● Yellow L-Click
                  </button>

                  {K400_TEST_EVENTS.filter((e) => e.id !== 'yellow_left_click').map((evt) => {
                    const isSelected = !isTrackpadActive && activeEvent.id === evt.id;
                    return (
                      <button
                        key={evt.id}
                        type="button"
                        onClick={() => {
                          setIsTrackpadActive(false);
                          setActiveEvent(evt);
                        }}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-semibold'
                            : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                        }`}
                      >
                        {evt.label}
                      </button>
                    );
                  })}
                </div>

                {/* Dongle-less 3-Step Unifying Pairing Handshake Explorer (nRF52840 or NRF24 Mode) */}
                {isDirectRf ? (
                  <div className="p-3 bg-slate-950/90 border border-slate-800/90 rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-cyan-300 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5" />
                        Dongle-less 3-Step Unifying Pairing (Lekensteyn / decrazyo Protocol)
                      </div>
                      <div className="inline-flex items-center gap-1">
                        {UNIFYING_PAIRING_STEPS.map((s) => (
                          <button
                            key={s.step}
                            type="button"
                            onClick={() => setActivePairStep(s.step)}
                            className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors ${
                              activePairStep === s.step
                                ? 'bg-cyan-500 text-slate-950 font-bold'
                                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            Step {s.step}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="text-[11px] font-mono text-amber-300">
                      {currentPairStep.channel} · {currentPairStep.packetHex}
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {currentPairStep.description}
                    </p>
                  </div>
                ) : (
                  <div className="p-3 bg-slate-950/90 border border-slate-800/90 rounded-lg text-xs text-slate-300 space-y-1">
                    <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                      <Keyboard className="w-3.5 h-3.5" />
                      Why Direct Dongle Wiring Solves K400 Plus AES-128 Encryption Automatically
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      The wired Logitech Unifying USB Receiver&apos;s internal{' '}
                      <code className="font-mono text-slate-200">nRF24LU1+</code> chip decrypts every
                      keystroke in hardware and delivers standard unencrypted USB HID bytes over{' '}
                      <code className="font-mono text-slate-200">D-</code> and{' '}
                      <code className="font-mono text-slate-200">D+</code>.
                    </p>
                  </div>
                )}
              </div>

              {/* Right 4 Cols: Interactive 3.5-Inch Multi-Touch Trackpad Surface */}
              <div className="md:col-span-4 flex flex-col justify-between bg-slate-950 border border-slate-700 rounded-lg p-2.5">
                <div
                  onMouseMove={handleTrackpadMove}
                  onClick={() => {
                    setIsTrackpadActive(true);
                    setLiveDelta((prev) => ({
                      ...prev,
                      buttons: prev.buttons === 1 ? 0 : 1,
                    }));
                  }}
                  className="relative h-28 rounded bg-slate-900 border border-slate-800 flex flex-col items-center justify-center cursor-crosshair overflow-hidden group"
                >
                  <MousePointer className="w-4 h-4 text-cyan-400 mb-1 group-hover:scale-110 transition-transform" />
                  <span className="text-[11px] font-medium text-slate-300">
                    K400+ Trackpad Surface
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 mt-0.5">
                    Move cursor ({scaledDx >= 0 ? `+${scaledDx}` : scaledDx},{' '}
                    {scaledDy >= 0 ? `+${scaledDy}` : scaledDy})
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5 mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsTrackpadActive(true);
                      setLiveDelta((prev) => ({ ...prev, buttons: 1 }));
                    }}
                    className="py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-700"
                  >
                    Left Click
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsTrackpadActive(true);
                      setLiveDelta((prev) => ({ ...prev, buttons: 2 }));
                    }}
                    className="py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-700"
                  >
                    Right Click
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Live Stage 1 (RF or USB) -> Stage 2 (BLE 5.0 HID) Packet Translator */}
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-200">
                Live Packet Translation Pipeline:{' '}
                <span className="text-cyan-400">
                  {isTrackpadActive ? 'Live Trackpad Glide Simulation' : activeEvent.label}
                </span>
              </div>
              <div className="text-xs font-mono text-emerald-400">
                End-to-End Latency:{' '}
                {isTrackpadActive
                  ? isNrf52
                    ? '1.45 ms'
                    : isNrf24
                    ? '1.72 ms'
                    : '2.48 ms'
                  : `${(activeEvent.latencyUs / 1000).toFixed(2)} ms`}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Stage 1: Raw Input (nRF52840 MPSL ESB / NRF24L01+ ESB / Wired USB HID) */}
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>
                    {isNrf52
                      ? '1. nRF52840 Internal RADIO (MPSL ESB Slot)'
                      : isNrf24
                      ? '1. NRF24L01+ 2.4GHz ESB RF (Core 1)'
                      : '1. Wired Unifying USB Report (Core 1)'}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  {isDirectRf
                    ? isTrackpadActive
                      ? 'Frame 0xC2 (10-Byte Unencrypted Trackpad)'
                      : activeEvent.nrf24FrameType
                    : isTrackpadActive
                    ? 'EP 0x82 (HID Mouse · Interface 1)'
                    : activeEvent.unifyingUsbEndpoint}
                </div>
                <div className="px-3 py-2 rounded bg-slate-950 border border-slate-800 font-mono text-xs text-amber-300 tracking-wider overflow-x-auto">
                  {isTrackpadActive
                    ? isDirectRf
                      ? `00 C2 0${liveDelta.buttons} 00 ${toHexByte(liveDelta.dx)} ${toHexByte(
                          liveDelta.dy
                        )} 00 ${toHexByte(liveDelta.wheel)} 00 CHK`
                      : `02 0${liveDelta.buttons} ${toHexByte(liveDelta.dx)} ${toHexByte(
                          liveDelta.dy
                        )} 00 ${toHexByte(liveDelta.wheel)} 00`
                    : isDirectRf
                    ? activeEvent.nrf24RawRfHex
                    : activeEvent.unifyingRawHex}
                </div>
                <div className="text-[11px] text-slate-400 leading-relaxed">
                  {isTrackpadActive
                    ? `Raw Delta: dX=${liveDelta.dx}, dY=${liveDelta.dy}, Btn=${liveDelta.buttons}`
                    : isDirectRf
                    ? activeEvent.nrf24DecryptionNote
                    : activeEvent.k400PhysicalAction}
                </div>
              </div>

              {/* Stage 2: Outgoing BLE 5.0 Composite HID Notification */}
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>2. BLE 5.0 Composite HID (Core 0)</span>
                </div>
                <div className="text-[11px] font-mono text-cyan-300">
                  {isTrackpadActive ? 'Report ID 0x02 (Mouse/Trackpad)' : activeEvent.bleReportId}
                </div>
                <div className="px-3 py-2 rounded bg-slate-950 border border-slate-800 font-mono text-xs text-cyan-300 tracking-wider">
                  {isTrackpadActive
                    ? `02 0${liveDelta.buttons} ${toHexByte(scaledDx)} ${toHexByte(
                        scaledDy
                      )} ${toHexByte(scaledWheel)}`
                    : activeEvent.bleOutputHex}
                </div>
                <div className="text-[11px] text-slate-400 leading-relaxed">
                  {isTrackpadActive
                    ? `Scaled (${config.trackpadSpeedMultiplier.toFixed(1)}x) for Xiaomi Pad 7: dX=${scaledDx}, dY=${scaledDy}`
                    : activeEvent.xiaomiPad7Behavior}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Columns: Xiaomi Pad 7 Trackpad Scaling & ESP32-S3-Zero RF / RGB LED Configuration */}
        <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-400" />
                Xiaomi Pad 7 &amp; ESP32-S3-Zero Tuning
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Adjustments here dynamically update the generated C++ firmware macros
              </p>
            </div>

            <div>
              <label
                htmlFor="ble-device-name"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                BLE HID Broadcast Name (Shown in Xiaomi Pad 7 Bluetooth Settings)
              </label>
              <input
                id="ble-device-name"
                type="text"
                maxLength={28}
                value={config.bleDeviceName}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    bleDeviceName: e.target.value || 'Logitech K400+ S3-Zero',
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200">
                  Trackpad Cursor Speed Multiplier (3.2K Display Scaling)
                </span>
                <span className="font-mono font-semibold text-cyan-400">
                  {config.trackpadSpeedMultiplier.toFixed(1)}x
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={2.6}
                step={0.1}
                value={config.trackpadSpeedMultiplier}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    trackpadSpeedMultiplier: parseFloat(e.target.value),
                  }))
                }
                className="w-full accent-cyan-400 cursor-pointer"
              />
              <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                <span>0.6x (Precision)</span>
                <span>1.4x (Pad 7 Optimal)</span>
                <span>2.6x (Fast Sweep)</span>
              </div>
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  Two-Finger Vertical Scroll Direction
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {config.invertScroll
                    ? 'Inverted (Natural Touch Scroll for Android)'
                    : 'Standard Desktop Wheel Direction'}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    invertScroll: !prev.invertScroll,
                  }))
                }
                className="px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg border border-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                {config.invertScroll ? 'Natural (Inverted)' : 'Standard Direction'}
              </button>
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-cyan-400" />
                  BLE 5.0 TX Power Level (<code className="font-mono">esp_ble_tx_power_set</code>)
                </span>
                <span className="font-mono font-semibold text-cyan-400">
                  {config.bleTxPowerDbm >= 0 ? `+${config.bleTxPowerDbm}` : config.bleTxPowerDbm} dBm
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1.5 pt-1">
                {([-3, 0, 3, 6, 9] as const).map((dbm) => (
                  <button
                    key={dbm}
                    type="button"
                    onClick={() =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        bleTxPowerDbm: dbm,
                      }))
                    }
                    className={`py-1.5 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 ${
                      config.bleTxPowerDbm === dbm
                        ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-bold'
                        : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    {dbm >= 0 ? `+${dbm}` : dbm} dBm
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {isNrf52
                  ? 'Single shared 2.4 GHz radio uses Nordic MPSL time-division—zero cross-talk between ESB and BLE even at +3 dBm or +4 dBm.'
                  : isNrf24
                  ? 'Keeping ESP32 BLE TX at 0 dBm or +3 dBm avoids desensitizing the adjacent NRF24L01+ 2.4 GHz receiver while maintaining a clean 10 m link to your Xiaomi Pad 7.'
                  : '+3 dBm or 0 dBm prevents ceramic chip antenna VSWR reflections while delivering a rock-solid 10-meter link to your Xiaomi Pad 7.'}
              </p>
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  {isNrf52 ? (
                    <>Onboard Status LED (<code className="font-mono">P0.15 / LED0</code>)</>
                  ) : (
                    <>Onboard WS2812 RGB Diagnostic LED (<code className="font-mono">GPIO 21</code>)</>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {isNrf52
                    ? 'Fast Blink = Pairing K400+ · Slow Pulse = BLE Ready · Solid = Pad 7 Linked'
                    : isNrf24
                    ? 'Magenta = Pairing K400+ · Blue = BLE Ready · Green = Pad 7 Linked'
                    : 'Amber = Waiting for Dongle · Blue = BLE Pairing · Green = Pad 7 Linked'}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    enableRgbStatusLed: !prev.enableRgbStatusLed,
                  }))
                }
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  config.enableRgbStatusLed
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                    : 'bg-slate-900 text-slate-400 border-slate-800'
                }`}
              >
                {config.enableRgbStatusLed ? 'RGB Enabled' : 'RGB Disabled'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
