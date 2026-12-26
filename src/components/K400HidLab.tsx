import React from 'react';
import { BridgeConfig } from '../data/s3ZeroHardware';
import { BatteryCharging, Bluetooth, MousePointerClick, Radio, Sliders, Sun } from 'lucide-react';

interface K400HidLabProps {
  config: BridgeConfig;
  onChangeConfig: (updater: (prev: BridgeConfig) => BridgeConfig) => void;
}

export const K400HidLab: React.FC<K400HidLabProps> = ({
  config,
  onChangeConfig,
}) => {
  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24Multi = config.topology === 'nrf24_multi_device';
  const isNrf24 = config.topology === 'nrf24_rf_emulator' || isNrf24Multi;

  return (
    <section id="step-3-customise" className="scroll-mt-20 space-y-6">
      {/* Section Header */}
      <div className="pb-4 border-b border-slate-800">
        <div className="text-xs font-mono text-cyan-400">Step 3</div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-100 mt-1">
          Customise Firmware
        </h2>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          Configure Bluetooth naming, Smart BLE Broadcast, trackpad speed, and LED / power
          options. Every change updates the generated firmware in Step 4 immediately.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Left Column: Bluetooth & Smart BLE Broadcast */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Bluetooth className="w-4 h-4 text-cyan-400" />
                Bluetooth &amp; Smart Broadcast
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                How the bridge advertises and connects to any Bluetooth LE receiver
              </p>
            </div>

            {/* BLE Broadcast Name */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-1.5">
              <label
                htmlFor="ble-device-name"
                className="block text-xs font-medium text-slate-200"
              >
                BLE Broadcast Name
              </label>
              <input
                id="ble-device-name"
                type="text"
                maxLength={28}
                value={config.bleDeviceName}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    bleDeviceName: e.target.value || 'Logitech K400+ Bridge',
                  }))
                }
                className="w-full px-3 py-2 text-xs font-mono bg-slate-900 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-cyan-400"
              />
              <p className="text-[11px] text-slate-400">
                Device name shown when pairing in Bluetooth settings on tablets, phones, or computers.
              </p>
            </div>

            {/* Smart BLE Broadcast On/Off + Idle Timeout */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-100 flex flex-wrap items-center gap-2">
                    <span>Smart BLE Broadcast</span>
                    <span className="font-mono text-[11px] text-cyan-400">
                      {config.bleOnlyWhenDeviceActive
                        ? `ON · Auto-Off ${
                            config.bleIdleDisconnectSec < 60
                              ? `${config.bleIdleDisconnectSec}s`
                              : `${config.bleIdleDisconnectSec / 60}m`
                          }`
                        : 'OFF · Always On'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                    {config.bleOnlyWhenDeviceActive
                      ? 'Only broadcasts Bluetooth while your Logitech device is active. Keeps tablet and phone on-screen keyboards available whenever the Logitech keyboard is switched off or idle.'
                      : 'Always broadcasts Bluetooth HID—mobile devices and tablets may hide their on-screen keyboard even when your Logitech keyboard is turned off.'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.bleOnlyWhenDeviceActive}
                  aria-label="Toggle Smart BLE Broadcast"
                  onClick={() =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      bleOnlyWhenDeviceActive: !prev.bleOnlyWhenDeviceActive,
                    }))
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    config.bleOnlyWhenDeviceActive
                      ? 'bg-cyan-500 border-cyan-400'
                      : 'bg-slate-800 border-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      config.bleOnlyWhenDeviceActive ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {config.bleOnlyWhenDeviceActive && (
                <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300 font-medium">
                      Auto-Disconnect After Keyboard Silence
                    </span>
                    <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                      {config.bleIdleDisconnectSec < 60
                        ? `${config.bleIdleDisconnectSec}s`
                        : `${config.bleIdleDisconnectSec / 60}m`}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {([15, 30, 60, 120, 300] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() =>
                          onChangeConfig((prev) => ({
                            ...prev,
                            bleIdleDisconnectSec: sec,
                          }))
                        }
                        className={`py-1.5 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                          config.bleIdleDisconnectSec === sec
                            ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-bold'
                            : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        {sec < 60 ? `${sec}s` : `${sec / 60}m`}
                      </button>
                    ))}
                  </div>
                  {!isNrf52 && (
                    <p className="text-[11px] text-slate-400">
                      Tip: Short-tap the onboard <code className="font-mono text-slate-200">B</code>{' '}
                      button anytime to manually toggle BLE Standby / Wake.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* BLE 5.0 TX Power Level */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-cyan-400" />
                  BLE 5.0 TX Power Level
                </span>
                <span className="font-mono font-semibold text-cyan-400 tabular-nums">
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
                    className={`py-1.5 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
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
                  ? 'Single shared 2.4 GHz radio uses Nordic MPSL time-division—clean range with zero cross-talk.'
                  : isNrf24
                  ? '0 dBm or +3 dBm avoids desensitizing the nearby NRF24L01+ receiver while maintaining a reliable ~10 m Bluetooth link.'
                  : '+3 dBm or 0 dBm delivers a reliable ~10 m Bluetooth link while keeping power draw low.'}
              </p>
            </div>

            {/* USB HID Mouse Jiggler (ESP32-S3-Zero + NRF24L01 model only) */}
            {config.topology === 'nrf24_rf_emulator' && (
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-100 flex flex-wrap items-center gap-2">
                      <MousePointerClick className="w-3.5 h-3.5 text-cyan-400" />
                      <span>USB Mouse Jiggler (PC Keep-Awake)</span>
                      <span className="font-mono text-[11px] text-cyan-400">
                        {config.enableUsbMouseJiggler
                          ? `ON · ${Math.abs(config.usbJigglerDeltaX)}px ${
                              config.usbJigglerDeltaX <= 0 ? 'left' : 'right'
                            }, ${Math.abs(config.usbJigglerDeltaY)}px ${
                              config.usbJigglerDeltaY <= 0 ? 'up' : 'down'
                            } / ${
                              config.usbJigglerIntervalSec < 60
                                ? `${config.usbJigglerIntervalSec}s`
                                : `${config.usbJigglerIntervalSec / 60}m`
                            }`
                          : 'OFF'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                      Enumerates the onboard USB-C port as a USB HID mouse alongside the BLE bridge
                      and nudges the PC cursor independently of Bluetooth state. Requires{' '}
                      <code className="font-mono text-slate-200">
                        Tools → USB Mode → USB-OTG (TinyUSB)
                      </code>
                      .
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.enableUsbMouseJiggler}
                    aria-label="Toggle USB Mouse Jiggler"
                    onClick={() =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        enableUsbMouseJiggler: !prev.enableUsbMouseJiggler,
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      config.enableUsbMouseJiggler
                        ? 'bg-cyan-500 border-cyan-400'
                        : 'bg-slate-800 border-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                        config.enableUsbMouseJiggler ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {config.enableUsbMouseJiggler && (
                  <div className="pt-2.5 border-t border-slate-800/80 space-y-2.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-300 font-medium">Jiggle Interval</span>
                        <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                          {config.usbJigglerIntervalSec < 60
                            ? `${config.usbJigglerIntervalSec}s`
                            : `${config.usbJigglerIntervalSec / 60}m`}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {([30, 60, 120, 300, 600] as const).map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() =>
                              onChangeConfig((prev) => ({
                                ...prev,
                                usbJigglerIntervalSec: sec,
                              }))
                            }
                            className={`py-1.5 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                              config.usbJigglerIntervalSec === sec
                                ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-bold'
                                : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                            }`}
                          >
                            {sec < 60 ? `${sec}s` : `${sec / 60}m`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="usb-jiggler-dx"
                          className="block text-[11px] font-medium text-slate-300"
                        >
                          Horizontal X (px, − = left)
                        </label>
                        <input
                          id="usb-jiggler-dx"
                          type="number"
                          min={-50}
                          max={50}
                          value={config.usbJigglerDeltaX}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val)) {
                              onChangeConfig((prev) => ({
                                ...prev,
                                usbJigglerDeltaX: Math.max(-50, Math.min(50, Math.round(val))),
                              }));
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-900 border border-slate-700 rounded-md text-slate-100 focus:outline-none focus:border-cyan-400 tabular-nums"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="usb-jiggler-dy"
                          className="block text-[11px] font-medium text-slate-300"
                        >
                          Vertical Y (px, − = up)
                        </label>
                        <input
                          id="usb-jiggler-dy"
                          type="number"
                          min={-50}
                          max={50}
                          value={config.usbJigglerDeltaY}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val)) {
                              onChangeConfig((prev) => ({
                                ...prev,
                                usbJigglerDeltaY: Math.max(-50, Math.min(50, Math.round(val))),
                              }));
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-900 border border-slate-700 rounded-md text-slate-100 focus:outline-none focus:border-cyan-400 tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Trackpad, LED & Power Options */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-400" />
                Trackpad, LED &amp; Power Options
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Pointer sensitivity, scroll direction, onboard LED feedback, and power settings
              </p>
            </div>

            {/* Cursor / Trackpad Speed Multiplier */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="cursor-speed-slider" className="font-medium text-slate-200">
                  {isNrf24Multi
                    ? 'Trackpad Speed Multiplier (Combo Keyboards)'
                    : 'Cursor Speed Multiplier'}
                </label>
                <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                  {config.trackpadSpeedMultiplier.toFixed(1)}x
                </span>
              </div>
              <input
                id="cursor-speed-slider"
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
                className="w-full accent-cyan-400 cursor-pointer h-2"
              />
              <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                <span>0.6x (Precision)</span>
                <span>1.4x (Balanced)</span>
                <span>2.6x (Fast Sweep)</span>
              </div>
            </div>

            {/* External Unifying Mouse Speed Multiplier (Only on 4th Multi-Device Model) */}
            {isNrf24Multi && (
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="mouse-speed-slider" className="font-medium text-slate-200">
                    External Mouse Speed Multiplier (5-Btn Unifying Mice)
                  </label>
                  <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                    {config.mouseSpeedMultiplier.toFixed(1)}x
                  </span>
                </div>
                <input
                  id="mouse-speed-slider"
                  type="range"
                  min={0.5}
                  max={3.0}
                  step={0.1}
                  value={config.mouseSpeedMultiplier}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      mouseSpeedMultiplier: parseFloat(e.target.value),
                    }))
                  }
                  className="w-full accent-cyan-400 cursor-pointer h-2"
                />
                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>0.5x (High-DPI Mouse)</span>
                  <span>1.0x (1:1 Native)</span>
                  <span>3.0x (Fast Glide)</span>
                </div>
              </div>
            )}

            {/* Scroll Speed Multiplier */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="scroll-speed-slider" className="font-medium text-slate-200">
                  Scroll Speed Multiplier
                </label>
                <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                  {config.scrollMultiplier.toFixed(1)}x
                </span>
              </div>
              <input
                id="scroll-speed-slider"
                type="range"
                min={0.5}
                max={3.0}
                step={0.1}
                value={config.scrollMultiplier}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    scrollMultiplier: parseFloat(e.target.value),
                  }))
                }
                className="w-full accent-cyan-400 cursor-pointer h-2"
              />
              <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                <span>0.5x (Gentle)</span>
                <span>1.2x (Balanced)</span>
                <span>3.0x (Fast Scroll)</span>
              </div>
            </div>

            {/* Two-Finger Scroll Direction */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  Two-Finger Vertical Scroll Direction
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {config.invertScroll
                    ? 'Natural (Inverted) — matches touch scrolling on tablets & macOS'
                    : 'Standard — classic desktop mouse wheel direction'}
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

            {/* Status LED & Brightness */}
            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    {isNrf52 ? (
                      <>
                        Onboard Status LED (<code className="font-mono">P0.15 / LED0</code>)
                      </>
                    ) : (
                      <>
                        Onboard RGB Status LED (<code className="font-mono">GPIO 21</code>)
                      </>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                    {isNrf52
                      ? 'Fast Blink = Pairing · Slow Pulse = BLE Ready · Solid = Bluetooth Connected'
                      : isNrf24Multi
                      ? 'Magenta (2s B) = Add Device · Red/Amber Flash (10s B) = Forget All · Blue = Adv · Green = Connected'
                      : isNrf24
                      ? config.bleOnlyWhenDeviceActive
                        ? 'Dim Amber = BLE Standby · Magenta = Pairing · Blue = Advertising · Green = Connected'
                        : 'Magenta = Pairing · Blue = Advertising · Green = Bluetooth Connected'
                      : 'Amber = Waiting for Dongle · Blue = Advertising · Green = Bluetooth Connected'}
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
                  {config.enableRgbStatusLed ? 'LED Enabled' : 'LED Disabled'}
                </button>
              </div>

              {!isNrf52 && config.enableRgbStatusLed && (
                <div className="pt-2.5 border-t border-slate-800/80 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-300 font-medium">RGB LED Brightness</span>
                    <span className="font-mono font-semibold text-cyan-400 tabular-nums">
                      {Math.round((config.rgbBrightness / 64) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={64}
                    step={4}
                    value={config.rgbBrightness}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        rgbBrightness: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>
              )}
            </div>

            {/* Model-Specific Power / Hardware Options */}
            {isNrf52 ? (
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-200 flex items-center gap-1.5">
                    <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                    Power Source
                  </span>
                  <div className="inline-flex items-center p-0.5 bg-slate-900 border border-slate-800 rounded-lg">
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
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      USB-C Power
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
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      3.7V LiPo (B+/B-)
                    </button>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-300">
                    Re-Pair Trigger Pin (Short to GND 2s)
                  </span>
                  <select
                    value={config.nrf52PairTriggerPin}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        nrf52PairTriggerPin: e.target.value as BridgeConfig['nrf52PairTriggerPin'],
                      }))
                    }
                    className="px-2.5 py-1 text-xs font-mono bg-slate-900 border border-slate-700 rounded-md text-cyan-300"
                  >
                    <option value="P0.17">P0.17 (Default)</option>
                    <option value="P0.06">P0.06 (TX Pad)</option>
                    <option value="P0.20">P0.20</option>
                  </select>
                </div>
              </div>
            ) : isNrf24 ? (
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                    <BatteryCharging className="w-3.5 h-3.5 text-amber-400" />
                    10 µF – 47 µF Decoupling Capacitor Shown on Diagram
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Recommended across NRF24 Pin 2 (+3.3V) and Pin 1 (GND) for clean RF stability.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      nrfUseDecouplingCap: !prev.nrfUseDecouplingCap,
                    }))
                  }
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    config.nrfUseDecouplingCap
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50'
                      : 'bg-slate-900 text-slate-400 border-slate-800'
                  }`}
                >
                  {config.nrfUseDecouplingCap ? 'Shown' : 'Hidden'}
                </button>
              </div>
            ) : (
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-1">
                <div className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                  <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                  USB-C OTG Y-Splitter Power Requirement
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Use any standard 5V ≥ 1A USB wall adapter or power bank on the Y-splitter power
                  input so both the ESP32-S3-Zero and Logitech Unifying dongle stay reliably powered.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
