# Logitech Unifying to Bluetooth Bridge

### Interactive Wiring Guide & Firmware Customiser
**[Open the Online Configurator & Wiring Guide → https://mikeb747.github.io/Unify2Bluetooth/](https://mikeb747.github.io/Unify2Bluetooth/)**

Use the interactive web page above to choose your hardware model, follow interactive colour-coded wiring diagrams, customise settings (Bluetooth broadcast name, Smart BLE Broadcast, cursor and scroll speed multipliers, scroll direction, TX power, and LED/power options), and download a ready-to-open `.zip` firmware folder tailored to your exact wiring.

---

An open-source hardware bridge and firmware collection for connecting **Logitech Unifying** peripherals—such as the **Logitech K400 Plus Wireless Touch Keyboard**—to any **Bluetooth LE** device (Android tablets, iPads, phones, Windows, macOS, Linux, or smart TVs) as a standard **Bluetooth 5.0 Composite HID** keyboard, trackpad, and media controller.

Instead of plugging a bulky USB-A dongle into your tablet or phone, a compact **ESP32-S3-Zero** paired with an **NRF24L01+** transceiver (or a powered USB-C OTG Y-splitter, or a single-chip **SuperMini nRF52840**) bridges your Logitech Unifying keyboard and forwards **Keyboard (`0x01`)**, **Trackpad Mouse + Scroll (`0x02`)**, and **Consumer Media (`0x03`)** reports wirelessly over BLE 5.0.

---

## Table of Contents

- [Ready-to-Flash Default Firmware Folders](#ready-to-flash-default-firmware-folders)
- [Key Features](#key-features)
- [Supported Hardware Models](#supported-hardware-models)
- [How the Logitech Unifying Receiver Works](#how-the-logitech-unifying-receiver-works)
  - [1. Physical & Link Layer (Nordic ESB)](#1-physical--link-layer-nordic-esb)
  - [2. 2.4 GHz Channel Plan & Stationary Anchoring](#2-24-ghz-channel-plan--stationary-anchoring)
  - [3. RF Addressing: Pairing Pipe, Device Slot & Base Pipe](#3-rf-addressing-pairing-pipe-device-slot--base-pipe)
  - [4. The 4-Stage Pairing Handshake](#4-the-4-stage-pairing-handshake)
  - [5. AES-128 Key Derivation & Counter-Mode Decryption](#5-aes-128-key-derivation--counter-mode-decryption)
  - [6. Live RF Frame Reference & Checksum](#6-live-rf-frame-reference--checksum)
- [Hardware Architecture & Wiring (ESP32-S3-Zero + NRF24L01+)](#hardware-architecture--wiring-esp32-s3-zero--nrf24l01)
  - [Dual-Core FreeRTOS Pipeline](#dual-core-freertos-pipeline)
  - [NRF24L01+ Pinout Table](#nrf24l01-pinout-table)
- [Smart BLE Broadcast (On-Demand Mode)](#smart-ble-broadcast-on-demand-mode)
- [Button Controls & RGB LED Status Guide](#button-controls--rgb-led-status-guide)
- [Building & Flashing the Firmware](#building--flashing-the-firmware)
- [References & Acknowledgments](#references--acknowledgments)

---

## Ready-to-Flash Default Firmware Folders

Pre-generated firmware for all four hardware models is committed directly in this repository under `firmware/` using the default settings (`Logitech K400+ Bridge`, Smart BLE Broadcast **ON** with **30s** idle auto-disconnect, `1.4x` cursor/trackpad speed, `1.0x` external mouse speed, `1.0x` scroll speed, `+3 dBm` BLE TX power, and default FSPI pins `GPIO 8–13`):

| Hardware Model | Repository Folder | Files Included | Toolchain |
| :--- | :--- | :--- | :--- |
| **ESP32-S3-Zero + NRF24L01+** *(Single Device)* | [`firmware/esp32_s3_zero_nrf24/`](./firmware/esp32_s3_zero_nrf24/) | `esp32_s3_zero_nrf24.ino`, `unifying_rf_protocol.h`, `ble_composite_hid.h`, `platformio.ini` | Arduino IDE (`esp32 v3.x` + `RF24`) / PlatformIO |
| **ESP32-S3-Zero + NRF24L01+ Multi** *(Up to 5 Devices)* | [`firmware/esp32_s3_zero_nrf24_multi/`](./firmware/esp32_s3_zero_nrf24_multi/) | `esp32_s3_zero_nrf24_multi.ino`, `unifying_multi_rf_protocol.h`, `ble_composite_hid.h`, `platformio.ini` | Arduino IDE (`esp32 v3.x` + `RF24`) / PlatformIO |
| **ESP32-S3-Zero USB-C OTG** | [`firmware/esp32_s3_zero_usbc_otg/`](./firmware/esp32_s3_zero_usbc_otg/) | `esp32_s3_zero_usbc_otg.ino`, `ble_composite_hid.h`, `platformio.ini` | Arduino IDE (`esp32 v3.x`) / PlatformIO |
| **SuperMini nRF52840** | [`firmware/supermini_nrf52840/`](./firmware/supermini_nrf52840/) | `src/main.c`, `src/unifying_esb_mpsl.h`, `prj.conf`, `CMakeLists.txt` | nRF Connect SDK (Zephyr RTOS, `promicro_nrf52840`) |

> Want custom GPIO pins, a different Bluetooth name, custom cursor/scroll speeds, or Smart BLE disabled? Customise and export a `.zip` directly at **[https://mikeb747.github.io/Unify2Bluetooth/](https://mikeb747.github.io/Unify2Bluetooth/)**.

---

## Key Features

- **Dongle-less Unifying Emulation**: Implements the 4-stage Logitech Unifying pairing handshake, persistent NVS credential storage, and hardware-accelerated AES-128 decryption (`mbedtls` on ESP32-S3 / `NRF_ECB` on nRF52840).
- **Composite BLE 5.0 HID Profile**: Presents a single bonded Bluetooth device combining a 6KRO boot-compatible keyboard, 12-bit signed trackpad mouse with configurable cursor & scroll wheel scaling, and 16-bit media/navigation keys (Volume, Mute, Home, Back).
- **Smart BLE Broadcast (On-Demand Mode)**: Keeps Bluetooth silent while the Logitech keyboard is powered off or idle so tablets and phones do **not** hide their on-screen touch keyboard, then automatically wakes and reconnects as soon as the keyboard turns on or transmits.

---

## Supported Hardware Models

| Model | Hardware Required | Radio / USB Link | Toolchain | Best For |
| :--- | :--- | :--- | :--- | :--- |
| **ESP32-S3-Zero + NRF24L01+** *(Default)* | ESP32-S3-Zero (`ESP32-S3FH4R2`) + 8-pin `NRF24L01+` + 10 µF cap | 2.4 GHz Nordic ESB over FSPI (no Logitech USB dongle needed) | Arduino IDE (`esp32 v3.x` + `RF24`) / PlatformIO | Compact, low-cost dongle-less wireless bridge |
| **ESP32-S3-Zero + NRF24L01+ Multi** *(Up to 5 Devices)* | ESP32-S3-Zero (`ESP32-S3FH4R2`) + 8-pin `NRF24L01+` + 10 µF cap | 6-Pipe Hardware MultiCeiver (`:00` Base + `:01`–`:05` Slots) | Arduino IDE (`esp32 v3.x` + `RF24`) / PlatformIO | Simultaneous Unifying keyboard + 5-button Unifying mouse / numpad (`2s` add / `10s` forget all) |
| **ESP32-S3-Zero USB-C OTG (Y-Splitter)** | ESP32-S3-Zero + Powered USB-C OTG Y-Splitter + Logitech Unifying USB-A receiver + 5V charger/power bank | Native ESP-IDF 12 Mbps Full-Speed USB Host (`GPIO 19`/`20`) | Arduino IDE / PlatformIO | Zero-solder USB dongle bridge (host device stays 100% wireless over BLE) |
| **SuperMini nRF52840** | SuperMini nRF52840 / nice!nano V2 | Single shared 2.4 GHz radio via Nordic MPSL Timeslots (ESB + BLE 5.0) | nRF Connect SDK (Zephyr RTOS, UF2 drag-and-drop) | Zero-wiring single-chip build with optional 3.7V LiPo battery |

> **Peripheral Compatibility Note**: The dongle-less `NRF24L01+` and `SuperMini nRF52840` models pair directly with any **Logitech Unifying** peripheral marked with the orange Unifying star logo (keyboards, trackpads, 5-button mice, numpads). Proprietary non-Unifying 2.4 GHz mice without their original USB transceiver (for example, a lost-dongle Microsoft Wireless Mobile Mouse 4000) are permanently factory-mated in silicon with no over-the-air pairing handshake and cannot pair directly.

> **Why USB-C OTG with a Powered Y-Splitter (and not GPIO Soft-Host)?** Genuine Logitech Unifying receivers (`046D:C52B`) are **Full-Speed (12 Mbps)** composite USB devices, which require the ESP32-S3's dedicated hardware USB OTG peripheral on `GPIO 19`/`20` (inside the USB-C port) rather than Low-Speed (1.5 Mbps) bit-banged GPIO Soft-Host. Because the ESP32-S3-Zero has only one USB-C port and no internal 5V boost converter, a **Powered USB-C OTG Y-Splitter** lets a 5V wall charger or power bank power both the S3-Zero and the Logitech dongle simultaneously with zero soldering—while the output to your Bluetooth device remains 100% wireless over BLE 5.0.

---

## How the Logitech Unifying Receiver Works

The Logitech Unifying ecosystem is built on **Nordic Semiconductor's 2.4 GHz Enhanced ShockBurst (ESB)** link layer—the exact framing protocol implemented in hardware by the `nRF24L01+` and `nRF52840` transceivers—layered with Logitech's proprietary pairing state machine, HID++ framing, and AES-128 Counter Mode keyboard encryption.

### 1. Physical & Link Layer (Nordic ESB)

Both the Logitech keyboard (PTX — Primary Transmitter) and the Unifying receiver (PRX — Primary Receiver) configure their 2.4 GHz radios identically:

| Radio Parameter | Setting | Notes |
| :--- | :--- | :--- |
| **Modulation / Data Rate** | `2 Mbps` GFSK (`RF24_2MBPS`) | Short on-air packet duration minimizes battery draw and collisions |
| **Address Width** | `5 bytes` | 4-byte receiver base address + 1-byte device slot prefix |
| **CRC** | `16-bit` (`RF24_CRC_16`) | Hardware packet framing verification |
| **Payload Mode** | **Dynamic Payload Length (DPL)** | Frames range from `5 bytes` (keep-alive) to `22 bytes` (pairing / encrypted keys) |
| **Acknowledgment** | **Hardware Auto-ACK + ACK Payloads** | All receiver-to-device data piggybacks inside Auto-ACK packets |

#### How Bidirectional Communication Works (Half-Duplex Polling)
A Logitech Unifying keyboard **never sits in continuous receive mode**—doing so would drain its AA batteries in days. Instead:
1. The **peripheral** always initiates every RF transaction by transmitting a frame (keypress, pairing request, or a 5-byte `0x40` keep-alive poll).
2. The **receiver** stays in continuous RX mode (`PRX`) with any pending reply pre-loaded into its hardware TX ACK FIFO (`writeAckPayload`).
3. Immediately after receiving a valid frame, the receiver's hardware sends back an **Auto-ACK** (either bare/empty for normal HID frames, or carrying a 10–22 byte **ACK Payload** during pairing or HID++ queries).

> **RF24 Byte-Order Note**: Over the air, Nordic ESB transmits the 5-byte address MSB-first, whereas the TMRh20 `RF24` library expects `addr[0]` to be the **least significant byte** (LSB). Therefore, the canonical pairing address `BB:0A:DC:A5:75` is reversed to `{ 0x75, 0xA5, 0xDC, 0x0A, 0xBB }` when passed to `radio.openReadingPipe()`, while the natural MSB order (`BB:0A:DC:A5:75`) is used inside protocol payloads and AES key derivation.

---

### 2. 2.4 GHz Channel Plan & Stationary Anchoring

Logitech Unifying operates across **25 channels** spaced 3 MHz apart in the 2.4 GHz ISM band (`2400 + ch` MHz):

```text
All 25 Unifying Channels (MHz = 2400 + ch):
  5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35, 38, 41, 44, 47, 50, 53, 56, 59, 62, 65, 68, 71, 74, 77

11 Official Receiver Pairing / Anchor Channels:
  5, 8, 17, 32, 35, 41, 44, 62, 65, 71, 74
```

**Why the receiver stays stationary in live mode**:
Once paired on a channel, a Unifying peripheral continues transmitting on that exact channel. If it misses consecutive hardware Auto-ACKs (for instance, after waking from deep sleep or power cycling), the **peripheral** rapidly sweeps across the 25 Unifying channels until it receives an Auto-ACK from the receiver. Keeping the receiver **pinned on a single official Unifying channel** avoids the receiver/transmitter race condition caused by aggressive receiver hopping and guarantees the keyboard locks back on within milliseconds.

---

### 3. RF Addressing: Pairing Pipe, Device Slot & Base Pipe

A single Unifying receiver can host up to 6 devices because nRF24 reading pipes share a common 4-byte upper **Base Address** and differ only in their 5th (prefix/slot) byte:

| Pipe / Address (MSB) | RF24 LSB Array | Purpose |
| :--- | :--- | :--- |
| `BB:0A:DC:A5:75` | `75:A5:DC:0A:BB` | Global **Pairing Address** used by all unpaired Unifying peripherals on power-on |
| `E7:A4:3C:71:01` | `01:71:3C:A4:E7` | **Device Slot 1 Pipe** (`Pipe 0`) — assigned to the K400 Plus during pairing (`0x01`–`0x06`) |
| `E7:A4:3C:71:00` | `00:71:3C:A4:E7` | **Receiver Base Pipe** (`Pipe 1`) — catches `0x50`/`0x51` wake-up & reconnect frames |

> **Important**: The 5th address byte assigned in Pairing Step 1 must be a valid Unifying device slot (`0x01`–`0x06`), and keeping **both** `Pipe 0` (`:01`) and `Pipe 1` (`:00`) open simultaneously in live mode ensures the bridge catches both wake-up bursts and live HID frames seamlessly.

---

### 4. The 4-Stage Pairing Handshake

When the bridge enters Pairing Mode (hold onboard **B** for 2 seconds → Magenta LED) and the K400 Plus power switch is toggled **OFF → ON**, the following 4-stage exchange completes in under 100 ms:

```text
  Logitech K400 Plus (PTX)                          ESP32-S3-Zero + NRF24 (PRX)
  ========================                          ===========================
  [On Pairing Pipe BB:0A:DC:A5:75]
  1a. 5F 01 (22B): reqId, devPid (0x404D), type ──► Captures devPid, queues 1F 01 on Pipe 1,
                                                    opens Pipe 0 on Slot 0x01 (E7:A4:3C:71:01)
  1b. 40 01 (5B keep-alive poll) ─────────────────►
                 ◄─── Auto-ACK Payload: 1F 01 (22B): assigned addr E7:A4:3C:71:01, rcvPid (0x8808)

  [Switches to Assigned Slot Pipe E7:A4:3C:71:01]
  2a. 5F 02 (22B): deviceCrypto (4B), serial,   ──► Captures deviceCrypto, queues 1F 02 on Pipe 0
                   capabilities (0x1E40)
  2b. 40 02 (5B keep-alive poll) ─────────────────►
                 ◄─── Auto-ACK Payload: 1F 02 (22B): receiverCrypto (0x1A2B3C4D)

  3a. 5F 03 (22B): device name ("K400 Plus") ─────► Queues 1F 03 on Pipe 0
  3b. 40 03 (5B keep-alive poll) ─────────────────►
                 ◄─── Auto-ACK Payload: 1F 03 (22B) & flushes TX FIFO for bare Auto-ACK

  4.  4F 06 / 0F 06 (10B pair-complete) ──────────► Bare Hardware Auto-ACK
                                                    Derives 16-byte AES-128 key, saves to NVS Flash,
                                                    opens Pipe 0 (:01) + Pipe 1 (:00) in Live Mode!
```

Because `1F 01` is delivered in the ACK payload of `40 01` on `BB:0A:DC:A5:75`, the firmware keeps **Pipe 1** open on the pairing address while simultaneously opening **Pipe 0** on `E7:A4:3C:71:01` so the K400 Plus transitions cleanly from Stage 1 to Stage 2 without missing a packet.

---

### 5. AES-128 Key Derivation & Counter-Mode Decryption

All K400 Plus standard keyboard reports (`0xD3`) are encrypted with **AES-128-CTR** using a 16-byte link key derived deterministically from five fields exchanged during Stages 1 and 2 (per `decrazyo/unifying`):

#### Key Material (`proto[16]`)
| Byte Offset | Size | Endianness | Source Field |
| :--- | :--- | :--- | :--- |
| `0..3` | 4 bytes | MSB / Natural | `base_address` — first 4 bytes of assigned RF address (`E7 A4 3C 71`) |
| `4..5` | 2 bytes | Big-Endian | `device_product_id` — bytes `9..10` of `5F 01` (`0x404D` for K400 Plus) |
| `6..7` | 2 bytes | Big-Endian | `receiver_product_id` — bytes `9..10` of `1F 01` (`0x8808`) |
| `8..11` | 4 bytes | Big-Endian | `device_crypto` — bytes `3..6` of `5F 02` |
| `12..15` | 4 bytes | Big-Endian | `receiver_crypto` — bytes `3..6` of `1F 02` (`0x1A2B3C4D`) |

#### Key Deobfuscation
The 16-byte AES key is produced by permuting `proto` with a fixed index table and applying a bitwise XNOR mask:

```cpp
static const uint8_t UNIFYING_AES_KEY_INDEX[16]   = {
  0x07, 0x01, 0x00, 0x03, 0x0A, 0x02, 0x09, 0x0E,
  0x08, 0x06, 0x0C, 0x05, 0x0D, 0x0F, 0x04, 0x0B
};
static const uint8_t UNIFYING_AES_KEY_BITMASK[16] = {
  0xFF, 0x00, 0xFF, 0xFF, 0xFF, 0x00, 0xAA, 0xFF,
  0xFF, 0xFF, 0x00, 0xFF, 0xFF, 0xAA, 0xFF, 0xFF
};

for (int i = 0; i < 16; i++) {
  aesKey[i] = ~(proto[UNIFYING_AES_KEY_INDEX[i]] ^ UNIFYING_AES_KEY_BITMASK[i]);
}
```

#### Decrypting a `0xD3` Keyboard Frame (22 bytes)
Each `0xD3` frame carries 8 bytes of ciphertext at `buf[2..9]` and a 4-byte big-endian counter at `buf[10..13]`:
1. Build the 16-byte Counter Block (IV):
   ```text
   [ 04 14 1D 1F 27 28 0D ] [ buf[10] buf[11] buf[12] buf[13] ] [ 0A 0D 13 26 0E ]
   ```
2. Encrypt the Counter Block with `AES-128-ECB(aesKey, ctrBlock)` using the ESP32-S3 hardware AES engine (`mbedtls_aes_crypt_ecb`, ~18 µs) to obtain `keystream[0..15]`.
3. XOR `buf[2..9]` with `keystream[0..7]` to recover 8 plaintext bytes:
   - `plain[0]` → USB/BLE HID Modifier Bitmask (`Ctrl`, `Shift`, `Alt`, `GUI`)
   - `plain[1..6]` → Up to 6 simultaneous HID Usage IDs (6KRO)
   - `plain[7]` → Integrity check byte — **must equal `0xC9`** (otherwise the frame is rejected)
4. Remap to standard 8-byte BLE HID Keyboard report `[plain[0], 0x00, plain[1..6]]` and push to the Core 0 BLE queue.

---

### 6. Live RF Frame Reference & Checksum

Every Unifying RF payload ends with a 1-byte **two's-complement checksum** such that the modulo-256 sum of **all bytes including the checksum** equals `0x00`:

```cpp
sum(buf[0 .. len-1]) & 0xFF == 0x00
```

| Frame Type (`buf[1]`) | Length | Encryption | Description & Payload Mapping |
| :--- | :--- | :--- | :--- |
| `0xD3` | 22 bytes | **AES-128-CTR** | Encrypted 6KRO keyboard report (`buf[2..9]` ciphertext, `buf[10..13]` counter) → BLE Report `0x01` |
| `0xC1` | 10 bytes | None | Unencrypted 6KRO keyboard fallback (`buf[2]` mod, `buf[3..8]` keys) → BLE Report `0x01` |
| `0xC2` | 10 bytes | None | Trackpad Mouse: `buf[2]` buttons, `buf[4..6]` packed **signed 12-bit** `dX`/`dY`, `buf[7]` vertical wheel → BLE Report `0x02` |
| `0xC3` | 10 bytes | None | Consumer Media keys: `buf[2..3]` 16-bit HID Consumer Usage ID (Vol Up/Dn, Mute, Home, Back) → BLE Report `0x03` |
| `0x40` | 5 bytes | None | Keep-alive / poll frame (refreshes activity timer in Smart BLE mode) |
| `0x4F` / `0x0F` | 10 bytes | None | Timeout update / Step 4 pairing completion (`buf[2] == 0x06`) |
| `0x50` / `0x51` | 10 / 22 bytes | None | Short / Long wake-up notification (often sent to Receiver Base Pipe `:00`) |
| `0x5F` | 22 bytes | None | Pairing handshake request (`buf[2] = 0x01, 0x02, 0x03`) |

---

## Hardware Architecture & Wiring (ESP32-S3-Zero + NRF24L01+)

### Dual-Core FreeRTOS Pipeline

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                   ESP32-S3-Zero (ESP32-S3FH4R2 · 240 MHz)                  │
│                                                                            │
│   Core 1 (Priority 22)                         Core 0 (BLE Stack + loop)   │
│  ┌────────────────────────────────┐          ┌───────────────────────────┐ │
│  │ NRF24L01+ FSPI (4 MHz) + IRQ   │          │ BLE 5.0 Composite HID     │ │
│  │ • 4-Stage Unifying Pairing     │  Queue   │ • Report 0x01: Keyboard   │ │
│  │ • Dual-Pipe RX (:01 & :00)     │ ───────► │ • Report 0x02: Trackpad   │ │
│  │ • Hardware mbedTLS AES-128     │ (32 pkt) │ • Report 0x03: Media      │ │
│  │ • NVS Key/Address Persistence  │          │ • Smart BLE Auto-Wake/Off │ │
│  └────────────────────────────────┘          └───────────────────────────┘ │
└─────────────────────────────────────────────────────────┬──────────────────┘
                                                          │ BLE 5.0 (0/+3 dBm)
                                                          ▼
                                             Any Bluetooth LE Device
                                        (Android, iOS/iPadOS, Win, Mac, Linux)
```

### NRF24L01+ Pinout Table

> **CRITICAL POWER WARNING**: The `NRF24L01+` is strictly a **3.3V** module. **Never connect VCC to the 5V pad.** Solder a **10 µF – 47 µF decoupling capacitor** directly across the NRF24 module's `VCC (+)` and `GND (-)` pins to prevent brownouts during Auto-ACK bursts.

Looking at the top of a standard 8-pin **NRF24L01+** module with the PCB antenna on the **left** and the 2×4 pin header on the **right**, **Pin 1 (`GND`, square solder pad)** is at the **bottom-right**:

| NRF24 Pin | Signal | Wire Colour | ESP32-S3-Zero Pad | Notes |
| :---: | :--- | :--- | :--- | :--- |
| **1** | `GND` *(square pad)* | **Black** | `GND` | 0V Ground; also connect 10 µF–47 µF capacitor `(-)` |
| **2** | `VCC` *(3.3V ONLY)* | **Red** | `3V3` | +3.3V Power; also connect 10 µF–47 µF capacitor `(+)` |
| **3** | `CE` | **Orange** | `GPIO 9` | Radio RX/TX enable |
| **4** | `CSN` | **Yellow** | `GPIO 10` | FSPI Chip Select |
| **5** | `SCK` | **Green** | `GPIO 12` | FSPI Clock (4 MHz) |
| **6** | `MOSI` | **Blue** | `GPIO 11` | FSPI Data Out |
| **7** | `MISO` | **Purple** | `GPIO 13` | FSPI Data In |
| **8** | `IRQ` | **White** | `GPIO 8` | Active-low hardware RX interrupt (`INPUT_PULLUP`) |

*(All GPIO assignments can be customised in the online configurator at [https://mikeb747.github.io/Unify2Bluetooth/](https://mikeb747.github.io/Unify2Bluetooth/) before exporting firmware.)*

---

## Smart BLE Broadcast (On-Demand Mode)

When a Bluetooth HID keyboard stays permanently connected to a tablet or phone, the OS typically hides the on-screen touch keyboard—even when the physical Logitech keyboard is switched off.

Enabling the **Smart BLE Broadcast** switch (`#define BLE_ONLY_WHEN_KBD_ACTIVE 1`, enabled by default) solves this cleanly:
1. **At Boot**: Bluetooth stays completely silent (`Standby`, Dim Amber LED), leaving your tablet or phone's on-screen keyboard fully active.
2. **On Keyboard Wake / Keypress**: The moment your Logitech keyboard powers on, pairs, or transmits any valid RF frame (`0x50`/`0x51` wake-up, `0x40` keep-alive, key, trackpad, or media key), the bridge starts BLE advertising and your bonded Bluetooth device reconnects automatically.
3. **On Keyboard Power-Off / Idle**: After the configured idle timeout (`15s`, `30s` default, `60s`, `2m`, or `5m`) with zero RF packets from the keyboard, the bridge cleanly disconnects the BLE session and stops advertising, immediately restoring your on-screen touch keyboard.
4. **Instant Manual Override**: Short-tapping the onboard **B** (`GPIO 0`) button toggles immediately between **BLE Standby** and **Manual BLE Wake** (useful for initial Bluetooth pairing in device settings).

---

## Button Controls & RGB LED Status Guide

The ESP32-S3-Zero has two tactile buttons (**`B`** = BOOT / `GPIO 0`, **`R`** = RESET) and an onboard WS2812 RGB LED on **`GPIO 21`** *(note: this board swaps Red and Green channels, which the firmware automatically corrects in `setStatusLed`)*.

### Onboard Button Actions
- **Single-Device NRF24 Model (`esp32_s3_zero_nrf24`)**:
  - **Hold `B` for 2 seconds**: Enter 25-second **Unifying Pairing Mode** (switch your Logitech keyboard **OFF → ON** nearby to pair and save the RF address & AES-128 key to NVS Flash).
- **Multi-Device NRF24 Model (`esp32_s3_zero_nrf24_multi`, up to 5 devices)**:
  - **Hold `B` for 2 seconds (release before 10s)**: LED turns solid **Magenta** at 2s — release to open a 60-second **Add Another Device** window for the next free slot (`:01`–`:05`) without erasing existing paired devices.
  - **Hold `B` for 10 seconds**: LED flashes **Red / Amber** at 10s and immediately **Forgets All Devices**, clearing all 5 slots from NVS Flash and starting fresh pairing for Slot 1.
- **Short-tap `B` (< 2 seconds)**: *(When Smart BLE Broadcast is ON)* Toggle immediately between **BLE Standby** and **Manual BLE Wake**.
- **Hold `B` → Tap `R` → Release `B`**: Enter USB-CDC Download Mode for Arduino flashing.

### RGB LED Color Reference
| LED Color | Meaning |
| :--- | :--- |
| **Dim Amber** | Smart BLE Standby — BLE is OFF so touch devices keep their on-screen keyboard; listening for Unifying wake |
| **Blue** | BLE 5.0 Advertising — ready for any Bluetooth device to pair or auto-reconnect |
| **Green** | Connected to your Bluetooth device over BLE 5.0 Composite HID |
| **Cyan Flash** | Live decoded HID packet forwarded over Bluetooth |
| **Magenta** | Unifying Pairing / Add-Device Mode active (toggle Unifying keyboard or mouse OFF → ON) |
| **Red / Amber Flash** | *(Multi-Device model)* 10-second `B` hold reached — all paired Unifying slots wiped from NVS |
| **Blinking Red** | `NRF24L01+` SPI/power fault (`radio.begin()` failed — check 3.3V, GND, 10 µF cap, and SPI pins) |

---

## Building & Flashing the Firmware

### Arduino IDE 2.x Prerequisites (ESP32-S3-Zero)
1. **Boards Manager**: Install **`esp32` by Espressif Systems — version `3.x`** (e.g. `3.3.x`).
   > Do **not** install `esp32` Core `4.0+`, which removed the legacy `BLEDevice.h` headers used by this sketch.
2. **Library Manager**: Install **`RF24` by TMRh20** (`v1.4.9+`) for the NRF24L01+ model.
3. Open [`firmware/esp32_s3_zero_nrf24/esp32_s3_zero_nrf24.ino`](./firmware/esp32_s3_zero_nrf24/esp32_s3_zero_nrf24.ino) or [`firmware/esp32_s3_zero_usbc_otg/esp32_s3_zero_usbc_otg.ino`](./firmware/esp32_s3_zero_usbc_otg/esp32_s3_zero_usbc_otg.ino) directly in Arduino IDE (or generate a custom `.zip` at [https://mikeb747.github.io/Unify2Bluetooth/](https://mikeb747.github.io/Unify2Bluetooth/)).

### Required Arduino IDE `Tools` Menu Settings
| Setting | Value |
| :--- | :--- |
| **Board** | `esp32` → `ESP32S3 Dev Module` |
| **USB CDC On Boot** | `Enabled` *(enables `115200` baud Serial diagnostics)* |
| **CPU Frequency** | `240MHz (WiFi)` |
| **Flash Mode / Flash Size** | `QIO 80MHz` / `4MB (32Mb)` |
| **PSRAM** | `QSPI PSRAM` *(matches 2MB Quad PSRAM inside `ESP32-S3FH4R2`)* |
| **USB Mode** | `Hardware CDC and JTAG` *(or `USB-OTG (TinyUSB)` for USB-C OTG mode)* |

### First-Time Pairing Sequence
1. Upload the sketch, tap **`R` (RESET)**, and open Serial Monitor at **`115200`** baud.
2. Hold **`B`** for **2 seconds** until the LED turns **Magenta**.
3. Flip your Logitech K400 Plus power switch **OFF → ON** within ~30 cm of the NRF24L01+. Serial Monitor will print `[PAIR] SUCCESS! Pinned live on ch=...` along with the derived 16-byte `[AESKEY]`.
4. Open **Settings → Bluetooth** on any Bluetooth-enabled device (tablet, phone, laptop, desktop, or smart TV) and pair **`Logitech K400+ Bridge`**. The LED turns **Green** and typing, trackpad cursor, two-finger scroll, and media keys work immediately.

### SuperMini nRF52840 (nRF Connect SDK / Zephyr)
1. **Recommended (0 GB local install):** Push to GitHub and open **Actions → Build SuperMini nRF52840 UF2** (or click **Run workflow** manually), then download the **`supermini-nrf52840-uf2`** artifact containing `zephyr.uf2`.
   - *Local build alternative:* inside [`firmware/supermini_nrf52840/`](./firmware/supermini_nrf52840/) run `west build -p always -b promicro_nrf52840/nrf52840/uf2 --no-sysbuild`.
2. Connect your SuperMini nRF52840 via USB-C, double-tap `RST` to `GND` to mount the `NICENANO` drive, and drag `zephyr.uf2` onto it.
3. The committed default build broadcasts continuously as **`Logitech Bridge`** (Smart BLE off) and fast-blinks `LED0` in auto-pair mode—switch your Logitech keyboard **OFF → ON** nearby, then pair **`Logitech Bridge`** in your Bluetooth device settings. Hold **`P0.17` (`017`) to `GND` for 2 seconds** anytime to re-enter pairing mode.

---

## References & Acknowledgments

- **[decrazyo/unifying](https://github.com/decrazyo/unifying)** (GPL-3.0) — Open-source C reference for Logitech Unifying packet structures, official 25-channel & 11-pairing-channel tables, and the 5-field AES-128 key derivation & counter block specification.
- **[ronangaillard/logitech-mouse](https://github.com/ronangaillard/logitech-mouse)** — Open-source Arduino + `RF24` Logitech pairing and dual-pipe (`device` + `dongle:00`) reference implementation.
- **[TMRh20/RF24](https://github.com/nRF24/RF24)** — Arduino driver library for the Nordic `NRF24L01+` 2.4 GHz transceiver.
- **Lekensteyn's Logitech Unifying / HID++ documentation** — Open-source Linux `hid-logitech-dj` & HID++ protocol reference.

---

*Logitech and Unifying are trademarks of Logitech International S.A. This project is an independent open-source hardware interoperability tool.*
