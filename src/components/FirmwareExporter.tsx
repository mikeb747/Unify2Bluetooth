import React, { useState } from 'react';
import { BridgeConfig } from '../data/s3ZeroHardware';
import { generateFirmwareFiles } from '../utils/firmwareGenerator';
import { buildZipBlob } from '../utils/zipBuilder';
import { Check, Copy, FileCode, FolderArchive, Terminal } from 'lucide-react';

interface FirmwareExporterProps {
  config: BridgeConfig;
}

export const FirmwareExporter: React.FC<FirmwareExporterProps> = ({ config }) => {
  const files = generateFirmwareFiles(config);
  const [activeFilename, setActiveFilename] = useState<string>(files[0].filename);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [downloadedZip, setDownloadedZip] = useState<boolean>(false);

  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24Multi = config.topology === 'nrf24_multi_device';
  const isNrf24 = config.topology === 'nrf24_rf_emulator' || isNrf24Multi;
  const activeFile = files.find((f) => f.filename === activeFilename) || files[0];

  const folderName = isNrf52
    ? 'nrf52840_unifying_ble_bridge'
    : isNrf24Multi
    ? 'esp32_s3_zero_nrf24_multi'
    : 'esp32_s3_zero_unifying_bridge';

  const handleCopy = async (content: string, filename: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedFile(filename);
      setTimeout(() => setCopiedFile(null), 2000);
    } catch {
      // Fallback copy for restricted contexts
      const textarea = document.createElement('textarea');
      textarea.value = content;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedFile(filename);
      setTimeout(() => setCopiedFile(null), 2000);
    }
  };

  const handleDownloadZip = () => {
    const zipBlob = buildZipBlob(
      files.map((file) => ({
        path: `${folderName}/${file.filename}`,
        content: file.content,
      }))
    );
    const url = URL.createObjectURL(zipBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${folderName}.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setDownloadedZip(true);
    setTimeout(() => setDownloadedZip(false), 2500);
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
          value: 'promicro_nrf52840/nrf52840/uf2',
          note: 'Zephyr HWMv2 UF2 target for SuperMini / Pro Micro nRF52840',
        },
        {
          setting: 'Build Command',
          value: 'west build -p always -b promicro_nrf52840/nrf52840/uf2 --no-sysbuild',
          note: 'Also automated via GitHub Actions (.github/workflows/build-supermini-uf2.yml)',
        },
        {
          setting: 'Radio Sharing Engine',
          value: 'MPSL Timeslot + Direct NRF_RADIO',
          note: 'Interleaves 2 Mbps Logitech Unifying ESB RX between BLE 5.0 intervals',
        },
        {
          setting: 'Crypto Engine',
          value: 'nRF52840 Hardware NRF_ECB',
          note: 'Decrypts 0xD3 AES-128 keystrokes in ~5 µs with zero CPU load',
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
          note: 'Core v4.0 removed BLEDevice.h; in Boards Manager choose the latest 3.x release (e.g. 3.3.x)',
        },
        {
          setting: 'Board',
          value: 'Tools → Board → esp32 → ESP32S3 Dev Module',
          note: 'Select ESP32S3 Dev Module (not ESP32-S2, which has no Bluetooth)',
        },
        {
          setting: 'Required Library',
          value: isNrf24 ? 'RF24 by TMRh20 (v1.4.9+)' : 'Built-in ESP-IDF USB Host',
          note: isNrf24
            ? 'Install via Arduino Library Manager ("RF24"); AES-128 uses built-in mbedtls/aes.h'
            : 'Native 12 Mbps Full-Speed USB Host over USB-C OTG Y-Splitter (GPIO 19/20)',
        },
        {
          setting: 'USB CDC On Boot',
          value: 'Enabled',
          note: 'Keeps 115200 baud USB-C Serial Monitor active for pairing and status logs',
        },
        {
          setting: 'CPU Frequency',
          value: '240MHz (WiFi)',
          note: 'Dedicated Core 1 RF/USB task + Core 0 BLE 5.0 HID task',
        },
        {
          setting: 'Flash Mode / Size',
          value: 'QIO 80MHz · 4MB (32Mb)',
          note: 'Matches internal 4MB Quad SPI Flash inside ESP32-S3FH4R2',
        },
        {
          setting: 'PSRAM',
          value: 'QSPI PSRAM',
          note: 'Matches internal 2MB Quad PSRAM inside ESP32-S3FH4R2',
        },
        {
          setting: 'USB Mode',
          value:
            config.topology === 'usbc_native_otg' ||
            (config.topology === 'nrf24_rf_emulator' && config.enableUsbMouseJiggler)
              ? 'USB-OTG (TinyUSB)'
              : 'Hardware CDC and JTAG',
          note:
            config.topology === 'usbc_native_otg'
              ? 'Switches internal GPIO 19/20 on USB-C to native USB Host'
              : config.topology === 'nrf24_rf_emulator' && config.enableUsbMouseJiggler
              ? 'Required for composite USB HID Mouse Jiggler + Serial Monitor on USB-C'
              : 'Leaves USB-C port dedicated to 5V power and Arduino flashing',
        },
      ];

  return (
    <section id="step-4-download" className="scroll-mt-20 space-y-6">
      <div className="pb-4 border-b border-slate-800">
        <div className="text-xs font-mono text-cyan-400">Step 4</div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-100 mt-1">
          Download Firmware
        </h2>
        <p className="text-sm text-slate-400 mt-1 max-w-3xl">
          {isNrf52 ? (
            <>
              Download a ready-to-build <code className="font-mono text-slate-200">.zip</code>{' '}
              project folder configured for{' '}
              <code className="font-mono text-slate-200">promicro_nrf52840/nrf52840/uf2</code> with your Step 3
              settings, or copy any single file below.
            </>
          ) : (
            <>
              Download a ready-to-open <code className="font-mono text-slate-200">.zip</code>{' '}
              folder pre-configured with{' '}
              <code className="font-mono text-slate-200">
                {isNrf24
                  ? `CE:${config.nrfCeGpio} CSN:${config.nrfCsnGpio} SCK:${config.nrfSckGpio} MOSI:${config.nrfMosiGpio} MISO:${config.nrfMisoGpio} IRQ:${config.nrfIrqGpio}`
                  : 'USB-C OTG Y-Splitter (GPIO 19/20)'}
              </code>
              , {isNrf24Multi ? 'trackpad' : 'cursor'}{' '}
              <code className="font-mono text-slate-200">
                {config.trackpadSpeedMultiplier.toFixed(1)}x
              </code>
              {isNrf24Multi && (
                <>
                  , mouse{' '}
                  <code className="font-mono text-slate-200">
                    {config.mouseSpeedMultiplier.toFixed(1)}x
                  </code>
                </>
              )}
              , scroll{' '}
              <code className="font-mono text-slate-200">
                {config.scrollMultiplier.toFixed(1)}x
              </code>
              , and Smart BLE{' '}
              <code className="font-mono text-slate-200">
                {config.bleOnlyWhenDeviceActive ? 'ON' : 'OFF'}
              </code>
              {config.topology === 'nrf24_rf_emulator' && (
                <>
                  , USB Jiggler{' '}
                  <code className="font-mono text-slate-200">
                    {config.enableUsbMouseJiggler
                      ? `ON (${config.usbJigglerDeltaX},${config.usbJigglerDeltaY}px / ${
                          config.usbJigglerIntervalSec < 60
                            ? `${config.usbJigglerIntervalSec}s`
                            : `${config.usbJigglerIntervalSec / 60}m`
                        })`
                      : 'OFF'}
                  </code>
                </>
              )}
              .
            </>
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Code Viewer + ZIP Export */}
        <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
          {/* Top Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 bg-slate-950 border-b border-slate-800">
            <div className="min-w-0 text-xs font-mono text-slate-300 truncate">
              {folderName}/{activeFile.filename}
              <span className="text-slate-500 ml-2">
                ({activeFile.content.split('\n').length} lines)
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => handleCopy(activeFile.content, activeFile.filename)}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg sm:rounded-md border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedFile === activeFile.filename ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-cyan-400" />
                    Copy File
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadZip}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 text-slate-950 rounded-lg sm:rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {downloadedZip ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Downloaded ZIP
                  </>
                ) : (
                  <>
                    <FolderArchive className="w-3.5 h-3.5" />
                    Download ZIP ({files.length} Files)
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Dedicated Full-Width File Tabs Row (All Tabs Visible, Zero Clipping) */}
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2.5 bg-slate-950/70 border-b border-slate-800/80">
            {files.map((file) => {
              const isActive = file.filename === activeFile.filename;
              return (
                <button
                  key={file.filename}
                  type="button"
                  onClick={() => setActiveFilename(file.filename)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-slate-800 text-cyan-300 font-semibold border border-slate-700'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                  }`}
                >
                  <FileCode className="w-3.5 h-3.5 shrink-0" />
                  {file.filename}
                </button>
              );
            })}
          </div>

          <div className="p-4 bg-slate-950 overflow-x-auto max-h-[460px] sm:max-h-[540px] overflow-y-auto flex-1">
            <pre className="text-xs font-mono text-slate-200 leading-relaxed">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>

        {/* Build & Flashing Checklist */}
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
                  ? 'Unzip the folder and open directly in VS Code with nRF Connect'
                  : 'Unzip the folder and open the .ino file directly in Arduino IDE'}
              </p>
            </div>

            <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden bg-slate-950">
              {buildChecklistMatrix.map((row) => (
                <div key={row.setting} className="p-2.5 flex flex-col gap-0.5">
                  <div className="flex items-start justify-between text-xs gap-2">
                    <span className="text-slate-300 font-medium shrink-0">{row.setting}</span>
                    <span className="font-mono font-semibold text-cyan-300 text-right">
                      {row.value}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400 leading-relaxed">{row.note}</span>
                </div>
              ))}
            </div>

            <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg space-y-2">
              <div className="text-xs font-semibold text-slate-200">
                {isNrf52
                  ? 'Flashing & First-Boot Pairing'
                  : isNrf24Multi
                  ? 'Flashing & Multi-Device Pairing (2s Add / 10s Forget All)'
                  : isNrf24
                  ? 'Flashing & First-Time Pairing'
                  : 'Flashing & Connecting (B & R Buttons)'}
              </div>
              {isNrf52 ? (
                <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Extract <code className="font-mono text-slate-200">{folderName}.zip</code> and
                    build <code className="font-mono text-slate-200">zephyr.uf2</code> with{' '}
                    <code className="font-mono text-slate-200">west build -p always -b promicro_nrf52840/nrf52840/uf2 --no-sysbuild</code>{' '}
                    (or download <code className="font-mono text-cyan-300">supermini-nrf52840-uf2</code> from GitHub Actions).
                  </li>
                  <li>
                    Connect the <strong className="text-slate-200">SuperMini nRF52840</strong> via
                    USB-C, double-tap <code className="font-mono text-slate-200">RST</code> to{' '}
                    <code className="font-mono text-slate-200">GND</code>, and drag{' '}
                    <code className="font-mono text-slate-200">zephyr.uf2</code> onto the{' '}
                    <code className="font-mono text-cyan-300">NICENANO</code> drive.
                  </li>
                  <li>
                    With <code className="font-mono text-slate-200">LED0</code> fast-blinking in
                    auto-pair mode, switch your Logitech keyboard{' '}
                    <strong className="text-slate-200">OFF → ON</strong> nearby to store its AES-128
                    key permanently. Hold{' '}
                    <code className="font-mono text-slate-200">{config.nrf52PairTriggerPin}</code>{' '}
                    to <code className="font-mono text-slate-200">GND</code> for 2s anytime to
                    re-pair.
                  </li>
                  <li>
                    Open Bluetooth settings on your tablet, phone, or computer and pair{' '}
                    <code className="font-mono text-cyan-300">{config.bleDeviceName}</code>.
                  </li>
                </ol>
              ) : (
                <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
                  <li>
                    Extract <code className="font-mono text-slate-200">{folderName}.zip</code> and
                    open{' '}
                    <code className="font-mono text-slate-200">
                      {folderName}/{folderName}.ino
                    </code>{' '}
                    in Arduino IDE.
                  </li>
                  <li>
                    Hold <strong className="text-slate-200">B (BOOT / GPIO 0)</strong>, tap{' '}
                    <strong className="text-slate-200">R (RESET)</strong>, release{' '}
                    <strong className="text-slate-200">B</strong>, and click{' '}
                    <strong className="text-slate-200">Upload</strong>.
                  </li>
                  <li>
                    Tap <strong className="text-slate-200">R (RESET)</strong> once upload finishes.
                    {config.bleOnlyWhenDeviceActive
                      ? ' With Smart BLE Broadcast ON, the LED starts Dim Amber (Standby) until your keyboard wakes or you short-tap B.'
                      : ' The onboard RGB LED turns Blue while advertising over Bluetooth.'}
                  </li>
                  {isNrf24Multi ? (
                    <>
                      <li>
                        On first boot (or anytime you want to add up to 5 Unifying devices), hold{' '}
                        <strong className="text-slate-200">B (GPIO 0)</strong> for{' '}
                        <strong className="text-fuchsia-300">2 seconds</strong> until the RGB LED
                        turns <strong className="text-fuchsia-300">Magenta</strong>, release, and
                        switch your Unifying keyboard or mouse{' '}
                        <strong className="text-slate-200">OFF → ON</strong> nearby.
                      </li>
                      <li>
                        To wipe every paired device from memory, hold{' '}
                        <strong className="text-slate-200">B (GPIO 0)</strong> for{' '}
                        <strong className="text-red-300">10 seconds</strong> until the RGB LED
                        flashes <strong className="text-red-300">Red / Amber</strong>.
                      </li>
                    </>
                  ) : (
                    isNrf24 && (
                      <li>
                        Hold <strong className="text-slate-200">B (GPIO 0)</strong> for 2s until the
                        RGB LED turns <strong className="text-fuchsia-300">Magenta</strong>, then
                        switch your Logitech keyboard{' '}
                        <strong className="text-slate-200">OFF → ON</strong> nearby to pair.
                      </li>
                    )
                  )}
                  <li>
                    Open Bluetooth settings on any Bluetooth-enabled device and pair{' '}
                    <code className="font-mono text-cyan-300">{config.bleDeviceName}</code> (LED
                    turns <strong className="text-emerald-300">Green</strong> when connected).
                  </li>
                </ol>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
