/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  BridgeConfig,
  DEFAULT_BRIDGE_CONFIG,
  WiringTopology,
} from './data/s3ZeroHardware';
import { WiringStudio } from './components/WiringStudio';
import { K400HidLab } from './components/K400HidLab';
import { FirmwareExporter } from './components/FirmwareExporter';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { Check, Cpu, Info, Layers, Radio, Usb, Zap } from 'lucide-react';

const STORAGE_KEY = 'unifying_ble_bridge_config_v4';

interface HardwareModelMeta {
  id: WiringTopology;
  name: string;
  tagline: string;
  badge: string;
  icon: React.ComponentType<{ className?: string }>;
  summaryTitle: string;
  description: string;
  compatibilityNote?: string;
  specs: {
    silicon: { value: string; detail: string };
    power: { value: string; detail: string };
    hardware: { value: string; detail: string };
    bluetooth: { value: string; detail: string };
  };
}

const HARDWARE_MODELS: HardwareModelMeta[] = [
  {
    id: 'nrf24_rf_emulator',
    name: 'ESP32-S3-Zero + NRF24L01+',
    tagline: 'Dongle-less 2.4 GHz · 8 Wires',
    badge: 'Arduino IDE · ~£10',
    icon: Radio,
    summaryTitle: 'Dongle-less ESP32-S3-Zero + NRF24L01+ Bridge',
    description:
      'Pairs directly with your Logitech Unifying keyboard or trackpad over 2.4 GHz using an external 8-pin NRF24L01+ radio—no Logitech USB dongle required. The ESP32-S3 decrypts AES-128 keystrokes in hardware and broadcasts a standard Bluetooth 5.0 Composite HID Keyboard, Trackpad, and Media Controller that pairs with any Bluetooth-enabled tablet, phone, laptop, desktop, or smart TV.',
    specs: {
      silicon: { value: 'ESP32-S3FH4R2', detail: 'Dual-core 240 MHz · Hardware AES-128' },
      power: { value: '5V USB-C (~70 mA)', detail: '3.3V LDO feeds NRF24 (+ 10 µF cap)' },
      hardware: { value: '8 Wires + 10 µF Cap', detail: 'No Logitech USB dongle needed' },
      bluetooth: { value: 'BLE 5.0 HID (0x1812)', detail: 'Works with Android, iOS, Windows, macOS, Linux' },
    },
  },
  {
    id: 'nrf24_multi_device',
    name: 'ESP32-S3-Zero + NRF24L01+ Multi',
    tagline: 'Up to 5 Unifying Devices · 8 Wires',
    badge: 'Multi-Device · ~£10',
    icon: Layers,
    summaryTitle: 'Multi-Device ESP32-S3-Zero + NRF24L01+ Unifying Hub (Up to 5 Devices)',
    description:
      'Uses the exact same 8-wire ESP32-S3-Zero + NRF24L01+ build with hardware 6-pipe MultiCeiver firmware to pair and run up to 5 Logitech Unifying peripherals simultaneously (for example, a K400 Plus keyboard alongside an external 5-button Unifying mouse or numpad). Hold the onboard B button for 2 seconds to add another Unifying device, or hold B for 10 seconds to forget all paired devices—all merged into one wireless Bluetooth 5.0 Composite HID connection for any Bluetooth receiver.',
    compatibilityNote:
      'Compatible with any Logitech Unifying mouse, keyboard, trackpad, or numpad marked with the orange Unifying star logo. Non-Unifying proprietary 2.4 GHz mice without their original USB dongle (such as a lost-dongle Microsoft Wireless Mobile Mouse 4000) are permanently factory-mated in silicon with no over-the-air pairing mode and cannot pair directly.',
    specs: {
      silicon: { value: 'ESP32-S3FH4R2', detail: '6-Pipe MultiCeiver · Per-Slot AES-128' },
      power: { value: '5V USB-C (~70 mA)', detail: '3.3V LDO feeds NRF24 (+ 10 µF cap)' },
      hardware: { value: 'Up to 5 Unifying Slots', detail: 'Hold B 2s = Add · Hold B 10s = Forget All' },
      bluetooth: { value: '5-Btn BLE 5.0 HID', detail: 'Merged Keyboard, 5-Btn Mouse, Wheel & Media' },
    },
  },
  {
    id: 'usbc_native_otg',
    name: 'ESP32-S3-Zero USB-C OTG',
    tagline: 'Powered Y-Splitter · 0 Soldering',
    badge: 'Plug & Play · 0 Solder',
    icon: Usb,
    summaryTitle: 'Zero-Solder ESP32-S3-Zero + Powered USB-C OTG Y-Splitter',
    description:
      'Uses your existing Logitech Unifying USB-A receiver with zero soldering. Plug the Unifying dongle and a 5V charger or power bank into a powered USB-C OTG Y-splitter connected to the ESP32-S3-Zero. The Logitech dongle handles 2.4 GHz RF and AES-128 decryption natively over 12 Mbps USB Host, while the ESP32-S3 broadcasts standard Bluetooth 5.0 HID wirelessly to any Bluetooth receiver—nothing plugs into your tablet, phone, or computer.',
    specs: {
      silicon: { value: 'ESP32-S3FH4R2', detail: 'Native 12 Mbps Full-Speed USB Host (GPIO 19/20)' },
      power: { value: '5V Wall / Power Bank', detail: '~88 mA total shared via Y-splitter' },
      hardware: { value: 'USB-C OTG Y-Splitter', detail: '0 solder joints · Uses Logitech USB dongle' },
      bluetooth: { value: 'BLE 5.0 HID (0x1812)', detail: '100% wireless to any Bluetooth host' },
    },
  },
  {
    id: 'nrf52840_single_chip',
    name: 'SuperMini nRF52840',
    tagline: 'Single-Chip · 0 External Parts',
    badge: 'Zephyr UF2 · ~£3.50',
    icon: Cpu,
    summaryTitle: 'Single-Chip SuperMini nRF52840 (Zero External Modules)',
    description:
      'The smallest, lowest-power build with zero soldering and zero extra modules. Because the Nordic nRF52840 speaks both Logitech Unifying 2.4 GHz Enhanced ShockBurst (ESB) and Bluetooth 5.0 natively on one shared radio via MPSL timeslots, a single USB-C board decrypts your keyboard in hardware (~5 µs) and pairs as a standard Bluetooth 5.0 HID device with any phone, tablet, laptop, or media player—with optional 3.7V LiPo battery support.',
    specs: {
      silicon: { value: 'Nordic nRF52840', detail: 'Cortex-M4F · Native ESB + NRF_ECB AES' },
      power: { value: 'USB-C or LiPo (~12 mA)', detail: 'Onboard B+/B- charger · ~40h on 500 mAh' },
      hardware: { value: '0 External Modules', detail: '0 solder joints · Drag-and-drop UF2 flash' },
      bluetooth: { value: 'BLE 5.0 HID (0x1812)', detail: 'Pairs with any Bluetooth LE receiver' },
    },
  },
];

const STEP_LINKS = [
  { id: 'step-1-model', shortLabel: 'Model', label: '1. Model', num: '1' },
  { id: 'step-2-wiring', shortLabel: 'Wiring', label: '2. Wiring', num: '2' },
  { id: 'step-3-customise', shortLabel: 'Customise', label: '3. Customise', num: '3' },
  { id: 'step-4-download', shortLabel: 'Download', label: '4. Download', num: '4' },
] as const;

export default function App() {
  const [activeStep, setActiveStep] = useState<string>('step-1-model');
  const [config, setConfig] = useState<BridgeConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.topology === 'edge_pads_soft_host') {
          parsed.topology = 'usbc_native_otg';
        } else if (parsed.topology === 's3_standalone_ble_test') {
          parsed.topology = 'nrf24_rf_emulator';
        }
        return { ...DEFAULT_BRIDGE_CONFIG, ...parsed };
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

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const sections = STEP_LINKS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => Boolean(el)
    );
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveStep(visible[0].target.id);
        }
      },
      {
        rootMargin: '-18% 0px -55% 0px',
        threshold: 0,
      }
    );

    sections.forEach((sec) => observer.observe(sec));
    return () => observer.disconnect();
  }, []);

  const activeModel =
    HARDWARE_MODELS.find((m) => m.id === config.topology) || HARDWARE_MODELS[0];

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 flex items-center justify-between gap-4 sm:gap-6 px-4 sm:px-6 py-3.5 sm:py-4 bg-[#090d16]/95 backdrop-blur-md border-b border-slate-800/90 pt-[max(0.875rem,env(safe-area-inset-top))]">
        <a
          href="#step-1-model"
          onClick={() => setActiveStep('step-1-model')}
          className="text-sm sm:text-lg font-bold tracking-tight text-slate-100 truncate font-display"
        >
          Logitech Unifying to Bluetooth Bridge
        </a>

        <nav
          aria-label="Build steps"
          className="hidden lg:flex items-center gap-1.5 text-sm font-medium"
        >
          {STEP_LINKS.map((step) => {
            const isActive = activeStep === step.id;
            return (
              <a
                key={step.id}
                href={`#${step.id}`}
                onClick={() => setActiveStep(step.id)}
                className={`px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-900'
                }`}
              >
                {step.label}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
        </div>
      </header>

      {/* Main 4-Step Content Container */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-24 lg:pb-16 space-y-12 sm:space-y-14">
        {/* Step 1: Model Selection & Generic Description */}
        <section id="step-1-model" className="scroll-mt-20 space-y-6">
          <div className="pb-4 border-b border-slate-800">
            <div className="text-xs font-mono text-cyan-400">Step 1</div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 mt-1">
              Select Your Hardware Model
            </h1>
            <p className="text-sm text-slate-400 mt-1 max-w-3xl">
              Choose the microcontroller setup you want to build. Every option bridges Logitech
              Unifying peripherals to any standard Bluetooth LE device (tablets, phones, laptops,
              desktops, or smart TVs).
            </p>
          </div>

          {/* 4 Model Select Boxes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {HARDWARE_MODELS.map((model) => {
              const Icon = model.icon;
              const isSelected = config.topology === model.id;
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() =>
                    setConfig((prev) => ({
                      ...prev,
                      topology: model.id,
                    }))
                  }
                  aria-pressed={isSelected}
                  className={`text-left p-5 rounded-xl border transition-all flex flex-col justify-between gap-4 cursor-pointer ${
                    isSelected
                      ? 'bg-cyan-950/35 border-cyan-400 ring-1 ring-cyan-400/50'
                      : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center border ${
                          isSelected
                            ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      {isSelected ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-300 font-mono">
                          <Check className="w-3.5 h-3.5" />
                          Selected
                        </span>
                      ) : (
                        <span className="text-xs font-mono text-slate-400">{model.badge}</span>
                      )}
                    </div>

                    <div>
                      <div className="text-base font-bold text-slate-100">{model.name}</div>
                      <div className="text-xs font-mono text-slate-400 mt-0.5">{model.tagline}</div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs text-slate-400 font-mono">
                    <span className="truncate">{model.specs.silicon.value}</span>
                    <span className="truncate text-right">{model.specs.hardware.value}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Model Description & Specs Panel */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-6 space-y-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-cyan-400">
                <span>Selected Model</span>
                <span aria-hidden="true">·</span>
                <span>{activeModel.name}</span>
                <span aria-hidden="true">·</span>
                <span>{activeModel.badge}</span>
              </div>
              <h2 className="text-lg font-bold text-slate-100">{activeModel.summaryTitle}</h2>
              <p className="text-sm text-slate-300 leading-relaxed max-w-4xl">
                {activeModel.description}
              </p>
            </div>

            {activeModel.compatibilityNote && (
              <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 flex items-start gap-2.5 text-xs text-slate-300 leading-relaxed">
                <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold text-slate-100">Peripheral Compatibility: </span>
                  {activeModel.compatibilityNote}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
              <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Microcontroller</span>
                  <Cpu className="w-4 h-4 text-cyan-400" />
                </div>
                <div className="text-sm font-bold font-mono text-slate-100">
                  {activeModel.specs.silicon.value}
                </div>
                <div className="text-xs text-slate-400">{activeModel.specs.silicon.detail}</div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Power Supply</span>
                  <Zap className="w-4 h-4 text-amber-400" />
                </div>
                <div className="text-sm font-bold font-mono text-slate-100">
                  {activeModel.specs.power.value}
                </div>
                <div className="text-xs text-slate-400">{activeModel.specs.power.detail}</div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Extra Hardware</span>
                  <Layers className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-sm font-bold font-mono text-slate-100">
                  {activeModel.specs.hardware.value}
                </div>
                <div className="text-xs text-slate-400">{activeModel.specs.hardware.detail}</div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Bluetooth Output</span>
                  <Radio className="w-4 h-4 text-cyan-400" />
                </div>
                <div className="text-sm font-bold font-mono text-slate-100">
                  {activeModel.specs.bluetooth.value}
                </div>
                <div className="text-xs text-slate-400">{activeModel.specs.bluetooth.detail}</div>
              </div>
            </div>
          </div>
        </section>

        {/* Step 2: Wiring Diagram */}
        <WiringStudio config={config} onChangeConfig={setConfig} />

        {/* Step 3: Customise Firmware */}
        <K400HidLab config={config} onChangeConfig={setConfig} />

        {/* Step 4: Download Firmware */}
        <FirmwareExporter config={config} />
      </main>

      {/* Mobile / Tablet Sticky Bottom Step Bar for PWA Navigation */}
      <nav
        aria-label="Mobile build steps"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#090d16]/95 backdrop-blur-md border-t border-slate-800/90 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="grid grid-cols-4 gap-1 max-w-md mx-auto">
          {STEP_LINKS.map((step) => {
            const isActive = activeStep === step.id;
            return (
              <a
                key={step.id}
                href={`#${step.id}`}
                onClick={() => setActiveStep(step.id)}
                className={`flex flex-col items-center justify-center py-1.5 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-300'
                    : 'text-slate-400 active:bg-slate-900'
                }`}
              >
                <span
                  className={`text-[11px] font-mono leading-none ${
                    isActive ? 'font-bold text-cyan-300' : 'text-slate-500'
                  }`}
                >
                  Step {step.num}
                </span>
                <span className="text-xs font-medium mt-0.5 leading-tight">
                  {step.shortLabel}
                </span>
              </a>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
