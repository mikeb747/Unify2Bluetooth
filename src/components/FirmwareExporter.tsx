import React, { useState } from 'react';
import { BridgeConfig } from '../data/s3ZeroHardware';
import { generateFirmwareFiles } from '../utils/firmwareGenerator';
import { Check, Copy, Download, FileCode, Terminal } from 'lucide-react';

interface FirmwareExporterProps {
  config: BridgeConfig;
  onChangeConfig: (updater: (prev: BridgeConfig) => BridgeConfig) => void;
}

export const FirmwareExporter: React.FC<FirmwareExporterProps> = ({
  config,
  onChangeConfig,
}) => {
  const files = generateFirmwareFiles(config);
  const [activeFilename, setActiveFilename] = useState<string>(files[0].filename);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24 = config.topology === 'nrf24_rf_emulator';
  const isStandaloneS3 = config.topology === 's3_standalone_ble_test';
  const activeFile = files.find((f) => f.filename === activeFilename) || files[0];

  const handleCopy = async (content: string, filename: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedFile(filename);
      setTimeout(() => setCopiedFile(null), 2000);
    } catch {
      // Fallback copy
    }
  };

  const handleDownloadFile = (filename: string, content: string) => {
    const cleanName = filename.includes('/') ? filename.split('/').pop()! : filename;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = cleanName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const buildChecklistMatrix = isNrf52
    ? [
        {
          setting: 'Toolchain / SDK',
          value: 'nRF Connect SDK (Zephyr RTOS)',
          note: 'Official VS Code nRF Connect extension (includes MPSL + ESB + BLE 5.0)',
        },
        {
          setting: 'Board Target',
          value: 'promicro_nrf52840',
          note: 'Exact Zephyr board target for SuperMini nRF52840 / nice!nano V2',
        },
        {
          setting: 'Build Command',
          value: 'west build -b promicro_nrf52840',
          note: 'Outputs build/zephyr/zephyr.uf2 automatically via CONFIG_BUILD_OUTPUT_UF2=y',
        },
        {
          setting: 'Radio Sharing Engine',
          value: 'MPSL Timeslot + subsys/esb',
          note: 'Interleaves 2 Mbps Logitech Unifying ESB RX between BLE 5.0 intervals',
        },
        {
          setting: 'Crypto Engine',
          value: 'nRF52840 Hardware NRF_ECB',
          note: 'Decrypts 0xD3 AES-128 K400 Plus keystrokes in ~5 µs with zero CPU load',
        },
        {
          setting: 'Flashing Method',
          value: 'Drag-and-Drop UF2 USB Drive',
          note: 'Double-tap RST to GND -> NICENANO USB drive appears -> drop zephyr.uf2',
        },
      ]
    : [
        {
          setting: 'Board Package (Required)',
          value: 'esp32 by Espressif Systems (v3.x — NOT 4.0)',
          note: 'Core v4.0 removed BLEDevice.h; in Boards Manager pick the latest 3.x release (e.g. 3.3.x) from the version dropdown',
        },
        {
          setting: 'Board',
          value: 'Tools → Board → esp32 → ESP32S3 Dev Module',
          note: 'Must NOT be left on Arduino Uno or ESP32-S2 (ESP32-S2 has no Bluetooth)',
        },
        {
          setting: 'Required Library',
          value: isStandaloneS3
            ? 'None (Built-in ESP32 BLE)'
            : isNrf24
            ? 'RF24 by TMRh20 (v1.4.9+)'
            : config.topology === 'edge_pads_soft_host'
            ? 'ESP32-USB-Soft-Host'
            : 'Built-in ESP-IDF USB Host',
          note: isStandaloneS3
            ? 'Zero external libraries or wiring needed—uses built-in ESP32 Arduino BLE & neopixelWrite()'
            : isNrf24
            ? 'Install via Arduino Library Manager ("RF24"); AES-128 uses built-in mbedtls/aes.h'
            : 'Required to poll Logitech Unifying Receiver USB endpoints',
        },
        {
          setting: 'USB CDC On Boot',
          value: 'Enabled',
          note: isStandaloneS3
            ? 'Enables 115200 baud Serial Monitor to relay text, cursor moves, and media keys to Xiaomi Pad 7'
            : 'Keeps USB-C Serial Monitor active for pairing debug output',
        },
        { setting: 'CPU Frequency', value: '240MHz (WiFi)', note: 'Dedicated Core 1 RF/AES task + Core 0 BLE 5.0 HID task' },
        { setting: 'Flash Mode / Size', value: 'QIO 80MHz · 4MB (32Mb)', note: 'Matches internal 4MB Quad SPI Flash inside ESP32-S3FH4R2' },
        { setting: 'PSRAM', value: 'QSPI PSRAM', note: 'Matches internal 2MB Quad PSRAM inside ESP32-S3FH4R2' },
        {
          setting: 'USB Mode',
          value: config.topology === 'usbc_native_otg' ? 'USB-OTG (TinyUSB)' : 'Hardware CDC and JTAG',
          note:
            config.topology === 'usbc_native_otg'
              ? 'Switches internal GPIO 19/20 on USB-C to native USB Host'
              : 'Leaves USB-C port dedicated to 5V power and Arduino flashing',
        },
      ];

  return (
    <section id="firmware-generator" className="scroll-mt-20 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="text-xs font-mono text-cyan-400">
            04. Production Firmware &amp; Build Configuration ·{' '}
            {isNrf52 ? 'nRF Connect SDK (promicro_nrf52840)' : 'ESP32-S3FH4R2'}
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100 mt-1">
            {isNrf52
              ? 'Single-Chip nRF52840 MPSL ESB + BLE 5.0 Firmware Generator'
              : isStandaloneS3
              ? 'Standalone ESP32-S3-Zero BLE 5.0 HID Bench-Test & Serial Relay (.ino)'
              : isNrf24
              ? 'Dongle-less NRF24L01+ Unifying Emulator Firmware Generator'
              : 'Dual-Core ESP32-S3-Zero USB Dongle Firmware Generator'}
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-3xl">
            {isNrf52 ? (
              <>
                Complete Zephyr / nRF Connect SDK project configured for{' '}
                <code className="font-mono text-slate-200">promicro_nrf52840</code> with Nordic MPSL
                radio timeslots, hardware <code className="font-mono text-slate-200">NRF_ECB</code>{' '}
                AES-128 decryption, and drag-and-drop UF2 output.
              </>
            ) : isStandaloneS3 ? (
              <>
                Zero-wiring Arduino sketch for a bare{' '}
                <code className="font-mono text-slate-200">ESP32-S3-Zero</code>. Flash today to test
                BLE 5.0 Keyboard + Mouse + Media pairing with your Xiaomi Pad 7 via the onboard{' '}
                <code className="font-mono text-slate-200">B</code> button or Serial Monitor. Note:
                receiving wireless signals from the K400 Plus still requires attaching an{' '}
                <code className="font-mono text-amber-300">NRF24L01+</code> or Logitech USB dongle.
              </>
            ) : (
              <>
                Complete Arduino &amp; PlatformIO source files pre-configured with{' '}
                <code className="font-mono text-slate-200">
                  {isNrf24
                    ? `FSPI CE:${config.nrfCeGpio} CSN:${config.nrfCsnGpio} SCK:${config.nrfSckGpio} MOSI:${config.nrfMosiGpio} MISO:${config.nrfMisoGpio} IRQ:${config.nrfIrqGpio}`
                    : config.topology === 'edge_pads_soft_host'
                    ? `GPIO ${config.dMinusGpio} (D-) / GPIO ${config.dPlusGpio} (D+)`
                    : 'Native USB-C OTG (GPIO 19 / 20)'}
                </code>
                ,{' '}
                <code className="font-mono text-slate-200">
                  {config.bleTxPowerDbm >= 0 ? `+${config.bleTxPowerDbm}` : config.bleTxPowerDbm} dBm
                </code>{' '}
                BLE TX calibration, and Xiaomi Pad 7 composite HID descriptors.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-col items-start lg:items-end gap-2">
          {/* Quick Board / Firmware Model Switcher Right Inside Firmware Section */}
          <div className="inline-flex flex-wrap items-center p-1 bg-slate-900 border border-slate-800 rounded-lg gap-1">
            <button
              type="button"
              onClick={() =>
                onChangeConfig((prev) => ({ ...prev, topology: 's3_standalone_ble_test' }))
              }
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                isStandaloneS3
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              ESP32-S3-Zero Only (BLE Test .ino)
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeConfig((prev) => ({ ...prev, topology: 'nrf24_rf_emulator' }))
              }
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                config.topology === 'nrf24_rf_emulator'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              ESP32-S3-Zero + NRF24 (.ino)
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeConfig((prev) => ({ ...prev, topology: 'edge_pads_soft_host' }))
              }
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                config.topology === 'edge_pads_soft_host'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              ESP32-S3-Zero + USB Dongle (.ino)
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeConfig((prev) => ({ ...prev, topology: 'usbc_native_otg' }))
              }
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                config.topology === 'usbc_native_otg'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              ESP32-S3-Zero USB-C OTG (.ino)
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeConfig((prev) => ({ ...prev, topology: 'nrf52840_single_chip' }))
              }
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                config.topology === 'nrf52840_single_chip'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              nRF52840 Zephyr (main.c)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {files.map((f) => (
              <button
                key={f.filename}
                type="button"
                onClick={() => handleDownloadFile(f.filename, f.content)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                {f.filename}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-950 border-b border-slate-800">
            <div className="flex flex-wrap items-center gap-1">
              {files.map((file) => {
                const isActive = file.filename === activeFile.filename;
                return (
                  <button
                    key={file.filename}
                    type="button"
                    onClick={() => setActiveFilename(file.filename)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-slate-800 text-cyan-300 font-semibold border border-slate-700'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <FileCode className="w-3.5 h-3.5" />
                    {file.filename}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy(activeFile.content, activeFile.filename)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md border border-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedFile === activeFile.filename ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                    Copy Code
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleDownloadFile(activeFile.filename, activeFile.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          </div>

          <div className="p-4 bg-slate-950 overflow-x-auto max-h-[560px] overflow-y-auto flex-1">
            <pre className="text-xs font-mono text-slate-200 leading-relaxed">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>

        <div className="lg:col-span-5 flex flex-col justify-between gap-6">
          <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-cyan-400" />
                {isNrf52
                  ? 'nRF Connect SDK & UF2 Build Checklist'
                  : 'Arduino IDE 2.x "Tools" Menu Checklist'}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {isNrf52
                  ? 'Zero-wiring build & drag-and-drop flashing for SuperMini nRF52840'
                  : 'Exact settings for the ESP32-S3FH4R2 chip on the ESP32-S3-Zero'}
              </p>
            </div>

            <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden bg-slate-950">
              {buildChecklistMatrix.map((row) => (
                <div key={row.setting} className="p-2.5 flex flex-col gap-0.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="text-slate-300 font-medium">{row.setting}</span>
                    <span className="font-mono font-semibold text-cyan-300 text-right">
                      {row.value}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400">{row.note}</span>
                </div>
              ))}
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="text-xs font-semibold text-slate-200">
                {isNrf52
                  ? 'Zero-Solder UF2 Flashing & First-Boot Pairing'
                  : isStandaloneS3
                  ? 'Bare Board Flashing & Instant Xiaomi Pad 7 BLE Test'
                  : isNrf24
                  ? 'Flashing & First-Time Dongle-less K400 Plus Pairing'
                  : 'Entering Download Mode on the ESP32-S3-Zero (B & R Buttons)'}
              </div>
              {isNrf52 ? (
                <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Connect the <strong className="text-slate-200">SuperMini nRF52840</strong> to your PC via USB-C and briefly touch a wire between <code className="font-mono text-slate-200">RST</code> and <code className="font-mono text-slate-200">GND</code> twice quickly.
                  </li>
                  <li>
                    A USB flash drive named <code className="font-mono text-cyan-300">NICENANO</code> appears—drag and drop <code className="font-mono text-slate-200">zephyr.uf2</code> onto it.
                  </li>
                  <li>
                    The board reboots with <code className="font-mono text-slate-200">LED0 (P0.15)</code> fast-blinking in auto-pair mode—turn your K400 Plus <strong className="text-slate-200">OFF → ON</strong> to pair and store its AES-128 key permanently.
                  </li>
                  <li>
                    Select <code className="font-mono text-cyan-300">{config.bleDeviceName}</code> in your <strong className="text-slate-200">Xiaomi Pad 7</strong> Bluetooth settings.
                  </li>
                </ol>
              ) : (
                <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Hold <strong className="text-slate-200">B (BOOT / GPIO 0)</strong>, tap{' '}
                    <strong className="text-slate-200">R (RESET)</strong>, release{' '}
                    <strong className="text-slate-200">B</strong>, and click{' '}
                    <strong className="text-slate-200">Upload</strong> in Arduino IDE (place both{' '}
                    <code className="font-mono text-slate-200">.ino</code> and{' '}
                    <code className="font-mono text-slate-200">ble_composite_hid.h</code> in the same folder).
                  </li>
                  <li>
                    Tap <strong className="text-slate-200">R (RESET)</strong> once upload finishes. The onboard RGB LED turns <strong className="text-cyan-300">Blue</strong> while advertising.
                  </li>
                  {isNrf24 && (
                    <li>
                      Hold <strong className="text-slate-200">B (GPIO 0)</strong> for 2s until the RGB LED turns <strong className="text-fuchsia-300">Magenta</strong>, then switch your K400 Plus <strong className="text-slate-200">OFF → ON</strong> to pair.
                    </li>
                  )}
                  <li>
                    Pair <code className="font-mono text-cyan-300">{config.bleDeviceName}</code> in your <strong className="text-slate-200">Xiaomi Pad 7</strong> Bluetooth settings (LED turns <strong className="text-emerald-300">Green</strong>).
                  </li>
                  {isStandaloneS3 && (
                    <li>
                      Tap the onboard <strong className="text-slate-200">B</strong> button to wiggle the tablet cursor + raise volume, or open Arduino Serial Monitor at <code className="font-mono text-slate-200">115200</code> baud to type text or send <code className="font-mono text-cyan-300">!volup</code> / <code className="font-mono text-cyan-300">!move 40 -20</code>. To receive from the K400 Plus wirelessly, switch to the <strong className="text-amber-300">+ NRF24</strong> or <strong className="text-amber-300">+ USB Dongle</strong> firmware.
                    </li>
                  )}
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
