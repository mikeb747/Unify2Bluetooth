/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { BridgeConfig, DEFAULT_BRIDGE_CONFIG } from './data/s3ZeroHardware';
import { WiringStudio } from './components/WiringStudio';
import { K400HidLab } from './components/K400HidLab';
import { FirmwareExporter } from './components/FirmwareExporter';
import { generateFirmwareFiles } from './utils/firmwareGenerator';
import { ArrowRight, Cpu, Download, Layers, Radio, Zap } from 'lucide-react';

const STORAGE_KEY = 'unifying_ble_bridge_config_v4';

export default function App() {
  const [config, setConfig] = useState<BridgeConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_BRIDGE_CONFIG, ...JSON.parse(saved) };
      }
    } catch {
      // Ignore storage read errors
    }
    return DEFAULT_BRIDGE_CONFIG;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore storage write errors
    }
  }, [config]);

  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24 = config.topology === 'nrf24_rf_emulator';
  const isStandaloneS3 = config.topology === 's3_standalone_ble_test';

  const handleExportPrimaryFirmware = () => {
    const files = generateFirmwareFiles(config);
    const primary = files[0];
    const cleanName = primary.filename.includes('/')
      ? primary.filename.split('/').pop()!
      : primary.filename;
    const blob = new Blob([primary.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = cleanName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 flex items-center justify-between gap-8 px-6 py-4 bg-[#090d16]/95 backdrop-blur border-b border-slate-800">
        <a
          href="#overview"
          className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 font-display"
        >
          Unifying BLE Bridge
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
          <a
            href="#overview"
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            Hardware Overview
          </a>
          <a
            href="#wiring-studio"
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {isNrf52
              ? 'nRF52840 Architecture'
              : isStandaloneS3
              ? 'Bare S3-Zero Setup'
              : isNrf24
              ? 'NRF24L01+ Wiring Studio'
              : '4-Wire Dongle Studio'}
          </a>
          <a
            href="#hid-lab"
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            K400 Plus HID Lab
          </a>
          <a
            href="#firmware-generator"
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            Firmware Generator
          </a>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleExportPrimaryFirmware}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {isNrf52 ? 'Export main.c (nRF52840)' : 'Export Firmware (.ino)'}
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto px-6 py-8 space-y-14">
        {/* Section 01: Hardware Overview & Pipeline */}
        <section id="overview" className="scroll-mt-20 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            {/* Hero Left 7 Cols */}
            <div className="lg:col-span-7 flex flex-col justify-between space-y-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-cyan-400">
                  <span>
                    {isNrf52
                      ? 'SuperMini nRF52840 (Cortex-M4F · Native ESB + BLE 5.0)'
                      : 'ESP32-S3-Zero (240 MHz Dual-Core)'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isNrf52
                      ? 'Zero External Modules (No NRF24L01+ · No Dongle)'
                      : isStandaloneS3
                      ? 'Bare Board BLE 5.0 HID Bench-Test & Serial Relay'
                      : isNrf24
                      ? 'DKJNA NRF24L01+ Dongle-less Receiver Emulator'
                      : 'Direct 4-Wire USB Type-A Unifying Receiver'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Xiaomi Pad 7</span>
                </div>

                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 leading-tight">
                  {isNrf52
                    ? 'Single-Chip nRF52840 Logitech K400 Plus to Xiaomi Pad 7 BLE Bridge'
                    : isStandaloneS3
                    ? 'Standalone ESP32-S3-Zero BLE 5.0 HID Test & Serial Relay'
                    : isNrf24
                    ? 'Dongle-less ESP32-S3-Zero + NRF24L01+ Logitech Unifying Bridge'
                    : 'Direct-Wired ESP32-S3-Zero Logitech Unifying to Xiaomi Pad 7 Bridge'}
                </h1>

                <p className="text-base text-slate-300 leading-relaxed max-w-2xl">
                  {isNrf52 ? (
                    <>
                      The cleanest zero-solder build without an <code className="font-mono text-amber-300">NRF24L01+</code> or Logitech USB dongle. Because the <strong className="text-white">SuperMini nRF52840</strong> uses a Nordic Semiconductor 2.4 GHz radio, it natively time-slices <strong className="text-white">Logitech Unifying 2 Mbps ESB</strong> and <strong className="text-white">Bluetooth LE 5.0 HID</strong> on one single USB-C board—decrypting your K400 Plus keystrokes in ~5 µs via hardware <code className="font-mono text-cyan-300">NRF_ECB</code> and streaming straight to your <strong className="text-white">Xiaomi Pad 7</strong>.
                    </>
                  ) : isStandaloneS3 ? (
                    <>
                      Flash your bare <strong className="text-white">ESP32-S3-Zero</strong> over USB-C right now with zero wires to verify BLE 5.0 Composite Keyboard + Mouse + Media pairing with your <strong className="text-white">Xiaomi Pad 7</strong> via the onboard <code className="font-mono text-cyan-300">B</code> button or Arduino Serial Monitor. Because the ESP32-S3 radio only speaks Wi-Fi and BLE (not Nordic Unifying ESB), receiving wireless K400 Plus signals still requires attaching your <code className="font-mono text-amber-300">NRF24L01+</code> or Logitech USB dongle afterwards.
                    </>
                  ) : isNrf24 ? (
                    <>
                      Wire your <strong className="text-white">DKJNA 8-pin NRF24L01+ transceiver</strong> directly to the{' '}
                      <strong className="text-white">ESP32-S3-Zero</strong>&apos;s hardware FSPI edge pads (
                      <code className="font-mono text-cyan-300">GPIO 8–13</code>) and{' '}
                      <code className="font-mono text-amber-300">3V3 / GND</code>. Core 1 pairs directly with your{' '}
                      <strong className="text-white">Logitech K400 Plus</strong>, decrypts AES-128 keyboard packets in hardware, and Core 0 broadcasts a unified BLE 5.0 Keyboard + Trackpad + Media device to your{' '}
                      <strong className="text-white">Xiaomi Pad 7</strong>.
                    </>
                  ) : (
                    <>
                      Wire the 4 contacts of a <strong className="text-white">Logitech USB Type-A Unifying Receiver</strong> directly to your{' '}
                      <strong className="text-white">ESP32-S3-Zero</strong> board while powering via the onboard USB-C port, translating standard USB HID reports into a low-latency Bluetooth LE Composite peripheral for your{' '}
                      <strong className="text-white">Xiaomi Pad 7</strong>—no <code className="font-mono text-amber-300">NRF24L01+</code> required.
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="#wiring-studio"
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isNrf52
                    ? 'Inspect Single-Chip nRF52840 & Compare Models'
                    : isStandaloneS3
                    ? 'Inspect Bare ESP32-S3-Zero Mode & Limits'
                    : isNrf24
                    ? 'Open NRF24L01+ 2×4 Wiring Studio'
                    : 'Open 4-Wire Dongle Wiring Studio'}
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href="#firmware-generator"
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isNrf52
                    ? 'View Zephyr / nRF Connect SDK Code'
                    : isStandaloneS3
                    ? 'Get Zero-Wiring Test Sketch (.ino)'
                    : 'View ESP32-S3-Zero C++ Firmware'}
                </a>
              </div>
            </div>

            {/* Hero Right 5 Cols: Active Architecture Pipeline */}
            <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    {isNrf52
                      ? 'nRF52840 Single-Radio MPSL Pipeline'
                      : isStandaloneS3
                      ? 'Bare ESP32-S3-Zero Bench-Test Pipeline'
                      : 'ESP32-S3FH4R2 Dual-Core Pipeline'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {isNrf52
                      ? 'Zero external chips · Native ESB + BLE 5.0 time-sliced'
                      : isStandaloneS3
                      ? 'Zero wires · USB-C Serial & B-Button → BLE 5.0 HID'
                      : isNrf24
                      ? '2 Mbps ESB RF + Hardware mbedtls AES-128 (~18 µs)'
                      : 'Zero RF decoding bottleneck · Hardware AES-128 offload'}
                  </p>
                </div>
                <span className="text-xs font-mono text-emerald-400 font-semibold">
                  {isNrf52
                    ? '< 1.5 ms Bridge Delay'
                    : isStandaloneS3
                    ? '0 Wires · Test Ready'
                    : isNrf24
                    ? '< 1.9 ms Bridge Delay'
                    : '< 2.6 ms Bridge Delay'}
                </span>
              </div>

              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800/90 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-amber-300 font-semibold">
                      {isNrf52
                        ? 'Stage 1 · Internal NRF_RADIO (MPSL ESB Slot)'
                        : isStandaloneS3
                        ? 'Stage 1 · Onboard B Button + PC Serial Monitor'
                        : isNrf24
                        ? 'Stage 1 · DKJNA NRF24L01+ 2.4 GHz Radio'
                        : 'Stage 1 · Logitech USB Unifying Receiver'}
                    </span>
                    <span className="text-slate-400">
                      {isNrf52
                        ? 'On-Die · 0 Wires'
                        : isStandaloneS3
                        ? 'USB-C · 0 Wires'
                        : isNrf24
                        ? '3.3V ONLY · 14 mA'
                        : '5V VBUS · 32 mA'}
                    </span>
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    {isNrf52
                      ? 'Nordic MPSL yields radio slots between BLE events so subsys/esb receives raw 2 Mbps Logitech K400 Plus ESB frames directly on the nRF52840 die.'
                      : isStandaloneS3
                      ? 'Accepts onboard B (GPIO 0) button taps and 115200 baud Arduino Serial Monitor commands (text, !volup, !move, !click) with zero external hardware.'
                      : isNrf24
                      ? 'Demodulates raw 2 Mbps Logitech Unifying ESB packets and pulses IRQ (GPIO ' +
                        config.nrfIrqGpio +
                        ') within <25 µs of any K400 Plus input.'
                      : 'Receives 2.4 GHz Nordic ESB packets from your K400 Plus, decrypts AES-128 keyboard frames internally, and outputs standard USB HID packets.'}
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800/90 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-cyan-300 font-semibold">
                      {isNrf52
                        ? 'Stage 2 · Hardware NRF_ECB AES-128 (~5 µs)'
                        : isStandaloneS3
                        ? 'Stage 2 · Composite HID Encoder + GPIO 21 LED'
                        : isNrf24
                        ? 'Stage 2 · Core 1 (10 MHz FSPI + AES-128)'
                        : 'Stage 2 · Core 1 (240 MHz USB Poller)'}
                    </span>
                    <span className="text-slate-400">
                      {isNrf52
                        ? 'Cortex-M4F · NVS Key'
                        : isStandaloneS3
                        ? 'Built-in ESP32 BLE'
                        : isNrf24
                        ? `FSPI GPIO ${config.nrfIrqGpio}–${config.nrfMisoGpio}`
                        : config.topology === 'edge_pads_soft_host'
                        ? `GPIO ${config.dMinusGpio} / GPIO ${config.dPlusGpio}`
                        : 'USB-C GPIO 19 / 20'}
                    </span>
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    {isNrf52
                      ? 'Decrypts 0xD3 K400 Plus keystrokes in hardware via NRF_ECB register DMA, unpacks 12-bit 0xC2 trackpad deltas, and posts to the Zephyr message queue.'
                      : isStandaloneS3
                      ? 'Translates serial text and test commands into standard HID Report 0x01/0x02/0x03 frames while driving live status feedback on the GPIO 21 WS2812 LED.'
                      : isNrf24
                      ? 'Handles 3-step K400 Plus pairing into NVS Flash, hops across 24 Unifying RF channels, decrypts 0xD3 keyboard frames with hardware AES, and unpacks 0xC2/0xC3 reports.'
                      : 'Polls USB Endpoints 0x81 (Keyboard) and 0x82 (12-bit Trackpad + Media Keys) at 1000 Hz, scaling pointer deltas for Xiaomi Pad 7.'}
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800/90 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="text-emerald-300 font-semibold">
                      {isNrf52
                        ? 'Stage 3 · SoftDevice BLE 5.0 Composite HID'
                        : 'Stage 3 · Core 0 (BLE 5.0 Composite HID)'}
                    </span>
                    <span className="text-slate-400">
                      {config.bleTxPowerDbm >= 0
                        ? `+${config.bleTxPowerDbm}`
                        : config.bleTxPowerDbm}{' '}
                      dBm TX
                    </span>
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    Broadcasts a unified BLE HID peripheral (<code className="font-mono text-slate-200">{config.bleDeviceName}</code>) combining Report IDs <code className="font-mono text-slate-200">0x01</code>, <code className="font-mono text-slate-200">0x02</code>, and <code className="font-mono text-slate-200">0x03</code> to Xiaomi HyperOS.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Full-Width 4-Column Hardware Engineering Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Silicon &amp; Crypto Engine</span>
                <Cpu className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="text-base font-bold font-mono text-slate-100">
                {isNrf52 ? 'Nordic nRF52840' : 'ESP32-S3FH4R2'}
              </div>
              <div className="text-xs text-slate-400">
                {isNrf52
                  ? 'Cortex-M4F · NRF_ECB AES · 1MB Flash'
                  : 'Dual 240 MHz · Hardware AES-128 · 4MB/2MB'}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Power Draw &amp; Battery</span>
                <Zap className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-base font-bold font-mono text-slate-100">
                {isNrf52
                  ? '~12 mA · USB-C or LiPo'
                  : isStandaloneS3
                  ? '5.0V USB-C · ~56 mA'
                  : isNrf24
                  ? '3.3V LDO · ~70 mA Total'
                  : '5.0V VBUS · ~88 mA Total'}
              </div>
              <div className="text-xs text-slate-400">
                {isNrf52
                  ? 'Onboard B+/B- LiPo charger · 40h on 500 mAh'
                  : isStandaloneS3
                  ? 'Bare ESP32-S3-Zero BLE 5.0 active draw'
                  : isNrf24
                  ? '56 mA S3-Zero BLE + 14 mA NRF24 (+ 10µF cap)'
                  : '56 mA S3-Zero BLE + 32 mA Unifying Dongle'}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>External Hardware Needed</span>
                <Layers className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-base font-bold font-mono text-slate-100">
                {isNrf52
                  ? '0 External Modules'
                  : isStandaloneS3
                  ? '0 Wires (BLE Test Only)'
                  : isNrf24
                  ? `FSPI SCK ${config.nrfSckGpio} · MOSI ${config.nrfMosiGpio}`
                  : config.topology === 'edge_pads_soft_host'
                  ? `D- GPIO ${config.dMinusGpio} · D+ GPIO ${config.dPlusGpio}`
                  : 'D- GPIO 19 · D+ GPIO 20'}
              </div>
              <div className="text-xs text-slate-400">
                {isNrf52
                  ? '0 solder joints · Drag-and-drop UF2 flash'
                  : isStandaloneS3
                  ? 'Add NRF24L01+ or USB Dongle for K400 RF'
                  : isNrf24
                  ? `CE ${config.nrfCeGpio} · CSN ${config.nrfCsnGpio} · MISO ${config.nrfMisoGpio} · IRQ ${config.nrfIrqGpio}`
                  : 'Uses original Logitech USB Unifying Receiver'}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>2.4 GHz Radio Mode</span>
                <Radio className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="text-base font-bold font-mono text-slate-100">
                {isNrf52
                  ? 'MPSL ESB + BLE 5.0'
                  : `${config.bleTxPowerDbm >= 0 ? `+${config.bleTxPowerDbm}` : config.bleTxPowerDbm} dBm BLE 5.0`}
              </div>
              <div className="text-xs text-slate-400">
                {isNrf52
                  ? 'Single shared radio · Zero RF interference'
                  : isStandaloneS3
                  ? 'BLE 5.0 HID only (no native Unifying ESB)'
                  : '10m range to Xiaomi Pad 7 HyperOS'}
              </div>
            </div>
          </div>
        </section>

        {/* Section 02: Interactive Wiring Studio */}
        <WiringStudio config={config} onChangeConfig={setConfig} />

        {/* Section 03: Logitech K400 Plus to Xiaomi Pad 7 HID Lab & Calibration */}
        <K400HidLab config={config} onChangeConfig={setConfig} />

        {/* Section 04: Complete Firmware Generator & Flashing Guide */}
        <FirmwareExporter config={config} onChangeConfig={setConfig} />
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/80 py-6 px-6 text-xs text-slate-400">
        <div className="max-w-[1380px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            {isNrf52
              ? 'SuperMini nRF52840 Single-Chip (Zero NRF24L01+ · Zero Dongle)'
              : isStandaloneS3
              ? 'Standalone ESP32-S3-Zero (BLE 5.0 HID Bench-Test & Serial Relay)'
              : isNrf24
              ? 'ESP32-S3-Zero + DKJNA NRF24L01+ Dongle-less'
              : 'ESP32-S3-Zero + Direct-Wired USB'}{' '}
            Logitech Unifying to Xiaomi Pad 7 BLE Bridge Workbench
          </div>
          <div className="flex items-center gap-3 font-mono">
            <span>{isNrf52 ? 'Nordic MPSL ESB + NRF_ECB' : 'ESP32-S3FH4R2 · BLE 5.0'}</span>
            <span aria-hidden="true">·</span>
            <span>BLE HID Service 0x1812</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
