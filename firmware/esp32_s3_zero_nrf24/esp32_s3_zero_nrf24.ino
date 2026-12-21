/**
 * esp32_s3_zero_unifying_bridge.ino
 * DONGLE-LESS LOGITECH UNIFYING RECEIVER EMULATOR -> BLE 5.0 COMPOSITE HID
 *
 * Target Hardware:
 *  - diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 · Dual-Core 240MHz)
 *  - DKJNA 8-Pin NRF24L01+ 2.4 GHz Transceiver Module (NO Logitech USB Dongle Required!)
 *  - Target Host : Any Bluetooth LE 5.0 HID Device (Android, iOS/iPadOS, Windows, macOS, Linux)
 *
 * CRITICAL WIRING SUMMARY (3.3V ONLY — NEVER WIRE NRF24 VCC TO 5V!):
 *  - NRF24 Pin 1 (GND - Black, Bottom-Right Square Pad) -> ESP32-S3-Zero Pad GND (+ 10uF-47uF cap -)
 *  - NRF24 Pin 2 (VCC - Red, 3.3V ONLY!)                -> ESP32-S3-Zero Pad 3V3  (+ 10uF-47uF cap +)
 *  - NRF24 Pin 3 (CE  - Orange)                         -> ESP32-S3-Zero Pad GPIO 9
 *  - NRF24 Pin 4 (CSN - Yellow)                         -> ESP32-S3-Zero Pad GPIO 10
 *  - NRF24 Pin 5 (SCK - Green)                          -> ESP32-S3-Zero Pad GPIO 12
 *  - NRF24 Pin 6 (MOSI - Blue)                          -> ESP32-S3-Zero Pad GPIO 11
 *  - NRF24 Pin 7 (MISO - Purple)                        -> ESP32-S3-Zero Pad GPIO 13
 *  - NRF24 Pin 8 (IRQ - White)                          -> ESP32-S3-Zero Pad GPIO 8
 *
 * HOW TO PAIR YOUR UNIFYING KEYBOARD (ONE-TIME SETUP, SAVED TO NVS FLASH):
 *  1. Hold the onboard 'B' (BOOT / GPIO 0) button for 2 seconds -> RGB LED turns MAGENTA.
 *  2. Turn your Logitech Unifying keyboard power switch OFF, wait 2 seconds, then turn it ON.
 *  3. S3-Zero completes the 4-stage Unifying handshake, saves the AES-128 key to NVS Flash,
 *     and wakes BLE. Pair "Logitech K400+ Bridge" in your device's Bluetooth settings!
 */

#include <Arduino.h>
#if !defined(ESP32)
#error "Wrong board selected! Install 'esp32 by Espressif Systems' (v3.x) in Boards Manager, then select Tools -> Board -> esp32 -> ESP32S3 Dev Module."
#endif
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 4
#error "esp32 Core v4.0+ removed BLEDevice.h! Open Boards Manager -> 'esp32 by Espressif Systems', pick the latest 3.x version (e.g. 3.3.x) from the dropdown, and click Install."
#endif
#include <SPI.h>
#include <RF24.h>
#include <Preferences.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLEHIDDevice.h>
#include "esp_bt.h"
#include "ble_composite_hid.h"
#include "unifying_rf_protocol.h"

// =============================================================================
// 1. PIN DEFINITIONS & TUNING CONFIGURATION
// =============================================================================
#define NRF_CE_GPIO              9
#define NRF_CSN_GPIO             10
#define NRF_SCK_GPIO             12
#define NRF_MOSI_GPIO            11
#define NRF_MISO_GPIO            13
#define NRF_IRQ_GPIO             8

#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0

#define BLE_DEVICE_NAME          "Logitech K400+ Bridge"
#define BLE_TX_POWER_LEVEL       ESP_PWR_LVL_P3  // +3 dBm
#define BLE_ONLY_WHEN_KBD_ACTIVE 1  // 1 = BLE silent when K400+ is OFF/idle (keeps tablet on-screen keyboard!)
#define KBD_IDLE_DISCONNECT_MS   30000UL // Auto-disconnect BLE after 30s of K400+ silence
#define TRACKPAD_SPEED_SCALE     1.40f
#define TRACKPAD_SCROLL_SCALE    1.00f
#define ENABLE_RGB_DIAGNOSTICS   1
#define RGB_MAX_BRIGHTNESS       24

// =============================================================================
// 2. GLOBALS & DUAL-CORE SYNCHRONIZATION
// =============================================================================
static SPIClass nrfSpi(FSPI);
static RF24 radio(NRF_CE_GPIO, NRF_CSN_GPIO, 4000000); // 4 MHz is rock-solid over jumper wires
static Preferences nvsStore;

static QueueHandle_t hidPacketQueue   = nullptr;
static SemaphoreHandle_t nrfIrqSem    = nullptr;
static BLEServer* bleServer           = nullptr;
static BLEHIDDevice* hidDevice        = nullptr;
static BLECharacteristic* inputKbd    = nullptr;
static BLECharacteristic* inputMouse  = nullptr;
static BLECharacteristic* inputMedia  = nullptr;

static volatile bool bleConnected          = false;
static volatile bool bleAdvertising        = false;
static volatile uint16_t bleConnId         = 0;
static volatile bool kbdLinkActive         = false;
static volatile unsigned long lastKbdRxMs  = 0;
static volatile bool bleWakeRequested      = false;
static volatile bool pairingModeReq        = false;
static volatile bool nrfRadioReady         = false;
static UnifyingPairedDevice pairedDev      = {};

static inline void setStatusLed(uint8_t r, uint8_t g, uint8_t b) {
#if ENABLE_RGB_DIAGNOSTICS
  // ESP32-S3-Zero onboard WS2812 swaps Red and Green channels (RGB vs GRB)
  #if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  rgbLedWrite(ONBOARD_RGB_LED_GPIO, g, r, b);
  #else
  neopixelWrite(ONBOARD_RGB_LED_GPIO, g, r, b);
  #endif
#endif
}

static inline void updateStatusLedForLink() {
  if (bleConnected) {
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4); // Green = Bluetooth Host Connected
  } else if (bleAdvertising) {
    setStatusLed(0, 8, RGB_MAX_BRIGHTNESS); // Blue = Advertising BLE
  } else {
    setStatusLed(10, 4, 0);                 // Dim Amber = BLE Standby (On-Screen Keyboard Active)
  }
}

static inline void notifyKbdActivity() {
  lastKbdRxMs = millis();
  if (!kbdLinkActive) {
    kbdLinkActive = true;
    bleWakeRequested = true;
  }
}

static inline int8_t clampHidAxis(float val) {
  if (val > 127.0f) return 127;
  if (val < -127.0f) return -127;
  return static_cast<int8_t>(lroundf(val));
}

void IRAM_ATTR onNrf24IrqFalling() {
  BaseType_t woken = pdFALSE;
  xSemaphoreGiveFromISR(nrfIrqSem, &woken);
  if (woken) portYIELD_FROM_ISR();
}

// =============================================================================
// 3. NVS PERSISTENCE FOR PAIRED UNIFYING RF ADDRESS & AES-128 KEY
// =============================================================================
void loadPairedDeviceFromNvs() {
  nvsStore.begin("unifying", true);
  pairedDev.valid = nvsStore.getBool("valid", false);
  if (pairedDev.valid) {
    nvsStore.getBytes("addr", pairedDev.rfAddr, 5);
    nvsStore.getBytes("key",  pairedDev.aesKey, 16);
    pairedDev.lastChannel = nvsStore.getUChar("ch", 0);
    if (pairedDev.lastChannel >= UNIFYING_CHANNEL_COUNT) {
      pairedDev.lastChannel = 0;
    }
  }
  nvsStore.end();
}

void savePairedDeviceToNvs() {
  nvsStore.begin("unifying", false);
  nvsStore.putBool("valid", true);
  nvsStore.putBytes("addr", pairedDev.rfAddr, 5);
  nvsStore.putBytes("key",  pairedDev.aesKey, 16);
  nvsStore.putUChar("ch",   pairedDev.lastChannel);
  nvsStore.end();
}

// =============================================================================
// 4. BLE 5.0 COMPOSITE HID SERVER (CORE 0 -> BLUETOOTH HOST)
// =============================================================================
class S3BleCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    bleConnected   = true;
    bleAdvertising = false;
    bleConnId      = pServer->getConnId();
    updateStatusLedForLink();
    Serial.println("[BLE] Connected to Bluetooth host!");
  }
  void onDisconnect(BLEServer* pServer) override {
    bleConnected   = false;
    bleAdvertising = false;
#if BLE_ONLY_WHEN_KBD_ACTIVE
    if (kbdLinkActive) {
      Serial.println("[BLE] Disconnected while keyboard active — restarting advertising...");
      BLEDevice::getAdvertising()->start();
      bleAdvertising = true;
    } else {
      BLEDevice::getAdvertising()->stop();
      Serial.println("[BLE] Disconnected (keyboard OFF/idle) — BLE silent, on-screen keyboard restored!");
    }
#else
    Serial.println("[BLE] Disconnected — restarting advertising...");
    BLEDevice::getAdvertising()->start();
    bleAdvertising = true;
#endif
    updateStatusLedForLink();
  }
};

void startBleBroadcastNow(const char* reason) {
  if (!bleConnected && !bleAdvertising) {
    BLEDevice::getAdvertising()->start();
    bleAdvertising = true;
    updateStatusLedForLink();
    Serial.printf("[BLE] Advertising started (%s)\n", reason);
  }
}

void stopBleAndDisconnectNow(const char* reason) {
  kbdLinkActive    = false;
  bleWakeRequested = false;
  if (bleAdvertising) {
    BLEDevice::getAdvertising()->stop();
    bleAdvertising = false;
  }
  if (bleConnected && bleServer) {
    Serial.printf("[BLE] Disconnecting Bluetooth host (%s) -> on-screen keyboard returns!\n", reason);
    bleServer->disconnect(bleConnId);
  } else {
    Serial.printf("[BLE] Standby / BLE silent (%s)\n", reason);
  }
  updateStatusLedForLink();
}

void initBleCompositeHid() {
  BLEDevice::init(BLE_DEVICE_NAME);

  // Calibrated BLE TX Power prevents desensitizing adjacent NRF24L01+ 2.4GHz RX
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV,     BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN,    BLE_TX_POWER_LEVEL);

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new S3BleCallbacks());

  hidDevice  = new BLEHIDDevice(bleServer);
  inputKbd   = hidDevice->inputReport(REPORT_ID_KEYBOARD);
  inputMouse = hidDevice->inputReport(REPORT_ID_MOUSE);
  inputMedia = hidDevice->inputReport(REPORT_ID_CONSUMER);

  hidDevice->manufacturer()->setValue("Logitech RF Bridge");
  hidDevice->pnp(0x02, 0x046D, 0xB33D, 0x0110);
  hidDevice->hidInfo(0x00, 0x01);

  BLESecurity* pSecurity = new BLESecurity();
  pSecurity->setAuthenticationMode(ESP_LE_AUTH_BOND);

  hidDevice->reportMap((uint8_t*)COMPOSITE_HID_REPORT_MAP, sizeof(COMPOSITE_HID_REPORT_MAP));
  hidDevice->startServices();

  BLEAdvertising* pAdv = bleServer->getAdvertising();
  pAdv->setAppearance(HID_KEYBOARD);
  pAdv->addServiceUUID(hidDevice->hidService()->getUUID());
  pAdv->setScanResponse(true);
#if BLE_ONLY_WHEN_KBD_ACTIVE
  bleAdvertising = false;
  Serial.printf("[BLE] On-Demand Mode ON: BLE silent until K400+ wakes/types (idle off=%lus; short-tap B to toggle).\n",
                (unsigned long)(KBD_IDLE_DISCONNECT_MS / 1000UL));
#else
  pAdv->start();
  bleAdvertising = true;
  Serial.println("[BLE] Always-On Mode: Advertising immediately.");
#endif
}

// =============================================================================
// 5. DONGLE-LESS 4-STAGE LOGITECH UNIFYING PAIRING HANDSHAKE (CORE 1)
// =============================================================================
void configureRadioForUnifying(const uint8_t addr[5], uint8_t rfChannel) {
  // Listen simultaneously on:
  //   Pipe 0: Device slot pipe (e.g. E7:A4:3C:71:01 -> LSB 01:71:3C:A4:E7)
  //   Pipe 1: Receiver base pipe (e.g. E7:A4:3C:71:00 -> LSB 00:71:3C:A4:E7) for 0x50/0x51 wake-ups!
  //   Pipe 2: 3-bit masked slot fallback if NVS still holds an older pre-fix slot byte > 0x06
  uint8_t dongleAddrLsb[5] = { 0x00, addr[1], addr[2], addr[3], addr[4] };
  uint8_t maskedSlot = static_cast<uint8_t>(addr[0] & 0x07);

  radio.stopListening();
  radio.setDataRate(RF24_2MBPS);
  radio.setCRCLength(RF24_CRC_16);
  radio.setAddressWidth(5);
  radio.setAutoAck(true);
  radio.enableDynamicPayloads();
  radio.enableAckPayload();
  radio.setPALevel(RF24_PA_HIGH); // -6 dBm gives reliable Auto-ACK link to nearby K400+
  radio.setChannel(rfChannel);
  radio.openReadingPipe(0, addr);
  radio.openReadingPipe(1, dongleAddrLsb);
  if (maskedSlot != 0x00 && maskedSlot != addr[0]) {
    uint8_t maskedAddrLsb[5] = { maskedSlot, addr[1], addr[2], addr[3], addr[4] };
    radio.openReadingPipe(2, maskedAddrLsb);
  } else {
    radio.closeReadingPipe(2);
  }
  radio.flush_rx();
  radio.flush_tx(); // Empty TX FIFO -> NRF24 sends clean bare hardware Auto-ACKs in live mode
  radio.startListening();
}

void configureRadioForPairing(uint8_t rfChannel) {
  radio.stopListening();
  radio.setDataRate(RF24_2MBPS);
  radio.setCRCLength(RF24_CRC_16);
  radio.setAddressWidth(5);
  radio.setAutoAck(true);
  radio.enableDynamicPayloads();
  radio.enableAckPayload();
  radio.setPALevel(RF24_PA_HIGH);
  radio.setChannel(rfChannel);
  radio.closeReadingPipe(2);
  // Pipe 1 (LSB-first) is the confirmed Logitech Unifying pairing address order on RF24
  radio.openReadingPipe(0, UNIFYING_PAIRING_ADDR);
  radio.openReadingPipe(1, UNIFYING_PAIRING_ADDR_LSB);
  radio.flush_rx();
  radio.flush_tx();
  radio.startListening();
}

// Fast pipe switch without rewriting unchanged RF config registers or dropping RX FIFO
void openPairingPipesDualAck(const uint8_t pipe0Addr[5],
                             const uint8_t* pipe0Ack,
                             uint8_t pipe0AckLen,
                             const uint8_t pipe1Addr[5],
                             const uint8_t* pipe1Ack,
                             uint8_t pipe1AckLen,
                             uint8_t rfChannel) {
  radio.stopListening();
  radio.setChannel(rfChannel);
  radio.closeReadingPipe(2);
  radio.openReadingPipe(0, pipe0Addr);
  radio.openReadingPipe(1, pipe1Addr);
  radio.flush_tx();
  radio.writeAckPayload(1, pipe1Ack, pipe1AckLen);
  radio.writeAckPayload(0, pipe0Ack, pipe0AckLen);
  radio.startListening();
}

void printHexLine(const char* tag, const uint8_t* buf, uint8_t len) {
  Serial.printf("[%s len=%u] ", tag, len);
  for (uint8_t i = 0; i < len; i++) {
    Serial.printf("%02X ", buf[i]);
  }
  Serial.println();
}

void printRadioDiagnostics(const char* tag) {
  Serial.printf("[%s] chipConnected=%d ch=%d rate=%d (1=2M) crc=%d (2=16b) pa=%d\n",
                tag,
                radio.isChipConnected() ? 1 : 0,
                (int)radio.getChannel(),
                (int)radio.getDataRate(),
                (int)radio.getCRCLength(),
                (int)radio.getPALevel());
}

void queueSinglePipeAck(uint8_t pipe, const uint8_t* ackBuf, uint8_t ackLen) {
  radio.flush_tx();
  radio.writeAckPayload(pipe, ackBuf, ackLen);
}

void queueDualPipeAck(const uint8_t* pipe0Ack, uint8_t pipe0Len,
                      const uint8_t* pipe1Ack, uint8_t pipe1Len) {
  radio.flush_tx();
  radio.writeAckPayload(1, pipe1Ack, pipe1Len);
  radio.writeAckPayload(0, pipe0Ack, pipe0Len);
}

bool runUnifyingPairingSequence() {
  setStatusLed(RGB_MAX_BRIGHTNESS, 0, RGB_MAX_BRIGHTNESS); // Magenta = Pairing Mode
  // Assign valid Unifying Receiver Base Address (E7:A4:3C:71) + Device Slot 0x01 (must be 0x01..0x06!)
  const uint8_t newAddr[5]       = { 0xE7, 0xA4, 0x3C, 0x71, 0x01 }; // MSB/natural order
  const uint8_t newAddrLsb[5]    = { 0x01, 0x71, 0x3C, 0xA4, 0xE7 }; // Reversed for TMRh20 RF24 pipe
  const uint16_t receiverPid     = 0x8808;
  const uint32_t receiverCrypto  = 0x1A2B3C4DUL;
  uint16_t devicePid             = 0;
  uint32_t deviceCrypto          = 0;
  uint8_t rxBuf[32]              = {};
  uint8_t stage1AckBuf[22]       = {};
  uint8_t stage2AckBuf[22]       = {};
  uint8_t stage3AckBuf[22]       = {};

  // Pre-build Step 1/2/3 ACK payloads up front so transitions take microseconds
  stage1AckBuf[0]  = 0x00;
  stage1AckBuf[1]  = 0x1F;
  stage1AckBuf[2]  = 0x01;
  memcpy(&stage1AckBuf[3], newAddr, 5);
  stage1AckBuf[8]  = 0x08;
  stage1AckBuf[9]  = static_cast<uint8_t>(receiverPid >> 8);
  stage1AckBuf[10] = static_cast<uint8_t>(receiverPid & 0xFF);
  stage1AckBuf[11] = 0x04;
  stage1AckBuf[12] = 0x01;
  stage1AckBuf[13] = 0x01;
  stage1AckBuf[14] = 0x0D;
  unifyingSetChecksum(stage1AckBuf, 22);

  stage2AckBuf[0] = 0x00;
  stage2AckBuf[1] = 0x1F;
  stage2AckBuf[2] = 0x02;
  stage2AckBuf[3] = static_cast<uint8_t>(receiverCrypto >> 24);
  stage2AckBuf[4] = static_cast<uint8_t>(receiverCrypto >> 16);
  stage2AckBuf[5] = static_cast<uint8_t>(receiverCrypto >> 8);
  stage2AckBuf[6] = static_cast<uint8_t>(receiverCrypto & 0xFF);
  unifyingSetChecksum(stage2AckBuf, 22);

  stage3AckBuf[0] = 0x00;
  stage3AckBuf[1] = 0x1F;
  stage3AckBuf[2] = 0x03;
  unifyingSetChecksum(stage3AckBuf, 22);

  uint8_t pairChIdx = 0;
  uint8_t curCh = UNIFYING_PAIRING_CHANNELS[pairChIdx];
  configureRadioForPairing(curCh);
  queueDualPipeAck(stage1AckBuf, 22, stage1AckBuf, 22);

  printRadioDiagnostics("PAIR");
  Serial.println("[PAIR] Sweeping 11 official Unifying pairing channels every 40ms...");
  Serial.println("[PAIR] Assigning valid Unifying Slot 0x01 (E7:A4:3C:71:01) + Base 0x00 (E7:A4:3C:71:00)!");

  unsigned long startMs      = millis();
  unsigned long lastHopMs    = startMs;
  unsigned long lastBeatMs   = startMs;
  unsigned long stageStartMs = startMs;
  unsigned long ka4003Ms     = 0;
  unsigned long rxCount      = 0;
  uint8_t stage              = 1; // 1=wait 5F 01, 2=wait 40 01/5F 02, 3=wait 40 02/5F 03, 4=wait 40 03 -> 4F 06
  uint8_t matchedChIdx       = unifyingChannelToIndex(curCh);
  bool gotKeepAlive4001      = false;
  bool gotKeepAlive4003      = false;
  uint16_t loopTicks         = 0;

  auto finalizePairing = [&](const char* reasonTag) -> bool {
    memcpy(pairedDev.rfAddr, newAddrLsb, 5);
    deriveUnifyingAesKey(
      newAddr,
      devicePid,
      receiverPid,
      deviceCrypto,
      receiverCrypto,
      pairedDev.aesKey
    );
    pairedDev.valid = true;
    pairedDev.lastChannel = matchedChIdx;
    savePairedDeviceToNvs();

    Serial.printf("[PAIR] Stage 4 complete (%s)! newAddr=%02X:%02X:%02X:%02X:%02X devPid=0x%04X devCrypto=0x%08lX ch=%u\n",
                  reasonTag,
                  newAddr[0], newAddr[1], newAddr[2], newAddr[3], newAddr[4],
                  devicePid, static_cast<unsigned long>(deviceCrypto),
                  UNIFYING_CHANNELS[matchedChIdx]);
    printHexLine("AESKEY", pairedDev.aesKey, 16);
    return true;
  };

  while (millis() - startMs < 25000) {
    unsigned long nowMs = millis();

    // Stage 4 grace completion if 40 03 was served and 400ms passed without an explicit 4F 06 / 0F 06
    if (stage == 4 && gotKeepAlive4003 && (nowMs - ka4003Ms >= 400)) {
      return finalizePairing("40 03 + 400ms grace");
    }

    // Stage 1: sweep the 11 official Unifying receiver pairing channels continuously
    if (stage == 1 && (nowMs - lastHopMs >= 40)) {
      pairChIdx = (pairChIdx + 1) % UNIFYING_PAIRING_CHANNEL_COUNT;
      curCh = UNIFYING_PAIRING_CHANNELS[pairChIdx];
      radio.setChannel(curCh);
      lastHopMs = nowMs;
    }

    // Stage 2: hold matched channel for 1500ms while waiting for 40 01 keep-alive & 5F 02.
    if (stage == 2) {
      unsigned long stageAgeMs = nowMs - stageStartMs;
      if (stageAgeMs > 5000) {
        Serial.println("[PAIR] No 40 01 / 5F 02 after 5s -> resuming Stage 1 sweep...");
        stage = 1;
        gotKeepAlive4001 = false;
        stageStartMs = nowMs;
        lastHopMs = nowMs;
        openPairingPipesDualAck(UNIFYING_PAIRING_ADDR, stage1AckBuf, 22,
                                UNIFYING_PAIRING_ADDR_LSB, stage1AckBuf, 22, curCh);
      } else if (stageAgeMs > 1500 && (nowMs - lastHopMs >= 40)) {
        pairChIdx = (pairChIdx + 1) % UNIFYING_PAIRING_CHANNEL_COUNT;
        curCh = UNIFYING_PAIRING_CHANNELS[pairChIdx];
        radio.setChannel(curCh);
        lastHopMs = nowMs;
      }
    }

    if (nowMs - lastBeatMs >= 5000) {
      unsigned long elapsedS = (nowMs - startMs) / 1000;
      Serial.printf("[PAIR] Still listening (%lus/25s, stage=%u, ch=%u, raw_rx=%lu, ka4001=%d)\n",
                    elapsedS, stage, curCh, rxCount, gotKeepAlive4001 ? 1 : 0);
      lastBeatMs = nowMs;
    }

    uint8_t pipeNum = 0;
    if (radio.available(&pipeNum)) {
      uint8_t len = radio.getDynamicPayloadSize();
      if (len == 0 || len > 32) {
        radio.flush_rx();
        continue;
      }
      radio.read(rxBuf, len);
      rxCount++;
      lastHopMs = nowMs;

      if (stage == 1 && len >= 22 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x01) {
        // Echo device's pairing request ID (rxBuf[0]) and assign valid Unifying Slot 0x01 (E7:A4:3C:71:01)!
        matchedChIdx = unifyingChannelToIndex(curCh);
        stage1AckBuf[0] = rxBuf[0];
        stage1AckBuf[8] = rxBuf[8] ? rxBuf[8] : 0x08;
        memcpy(&stage1AckBuf[3], newAddr, 5);
        unifyingSetChecksum(stage1AckBuf, 22);
        devicePid = (static_cast<uint16_t>(rxBuf[9]) << 8) | rxBuf[10];

        openPairingPipesDualAck(newAddrLsb, stage2AckBuf, 22,
                                UNIFYING_PAIRING_ADDR_LSB, stage1AckBuf, 22, curCh);
        stage = 2;
        gotKeepAlive4001 = false;
        stageStartMs = millis();

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.printf("[PAIR] Got 5F 01 on ch=%u (devPid=0x%04X)! Assigning Slot 0x01 (%02X:%02X:%02X:%02X:%02X)\n",
                      curCh, devicePid, newAddr[0], newAddr[1], newAddr[2], newAddr[3], newAddr[4]);
        printHexLine("TX-ACK1", stage1AckBuf, 22);
      } else if (stage == 2 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x01) {
        gotKeepAlive4001 = true;
        stageStartMs = millis();
        queueDualPipeAck(stage2AckBuf, 22, stage1AckBuf, 22);

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.println("[PAIR] Served 1F 01 on 40 01 keep-alive! Waiting for 5F 02 on Pipe0...");
      } else if (stage == 2 && len >= 22 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x02) {
        matchedChIdx = unifyingChannelToIndex(curCh);
        deviceCrypto = (static_cast<uint32_t>(rxBuf[3]) << 24) |
                       (static_cast<uint32_t>(rxBuf[4]) << 16) |
                       (static_cast<uint32_t>(rxBuf[5]) << 8)  |
                       static_cast<uint32_t>(rxBuf[6]);
        stage2AckBuf[0] = rxBuf[0];
        unifyingSetChecksum(stage2AckBuf, 22);
        queueSinglePipeAck(0, stage2AckBuf, 22);
        stage = 3;
        stageStartMs = millis();

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.printf("[PAIR] GOT 5F 02 on ch=%u pipe=%u (devCrypto=0x%08lX)! Queued 1F 02 for 40 02 keep-alive!\n",
                      curCh, pipeNum, static_cast<unsigned long>(deviceCrypto));
        printHexLine("TX-ACK2", stage2AckBuf, 22);
      } else if (stage == 3 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x02) {
        stageStartMs = millis();
        queueSinglePipeAck(0, stage2AckBuf, 22);

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.println("[PAIR] Served 1F 02 on 40 02 keep-alive! Waiting for 5F 03...");
      } else if (stage == 3 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x03) {
        stage3AckBuf[0] = rxBuf[0];
        unifyingSetChecksum(stage3AckBuf, 22);
        queueSinglePipeAck(0, stage3AckBuf, 22);
        stage = 4;
        gotKeepAlive4003 = false;
        stageStartMs = millis();

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.printf("[PAIR] GOT 5F 03 on ch=%u pipe=%u! Queued 1F 03!\n", curCh, pipeNum);
        printHexLine("TX-ACK3", stage3AckBuf, 22);
      } else if (stage == 4 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x03) {
        // K400+ just received 1F 03 on its 40 03 keep-alive! Flush TX FIFO now so its upcoming
        // 4F 06 / 0F 06 pair-complete packet gets a clean bare hardware Auto-ACK without interruption.
        gotKeepAlive4003 = true;
        ka4003Ms = millis();
        radio.flush_tx();

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.println("[PAIR] Served 1F 03 on 40 03! Waiting for final 4F 06 / 0F 06 pair-complete...");
      } else if (stage == 4 && (((rxBuf[1] == UNIFYING_FRAME_PAIR_COMPLETE || rxBuf[1] == UNIFYING_FRAME_SET_TIMEOUT) && rxBuf[2] == 0x06) ||
                                rxBuf[1] == UNIFYING_FRAME_WAKEUP_SHORT ||
                                rxBuf[1] == UNIFYING_FRAME_WAKEUP_LONG ||
                                rxBuf[1] == UNIFYING_FRAME_ENCRYPTED_KBD ||
                                rxBuf[1] == UNIFYING_FRAME_UNENC_KBD ||
                                rxBuf[1] == UNIFYING_FRAME_MOUSE_12BIT ||
                                rxBuf[1] == UNIFYING_FRAME_MULTIMEDIA)) {
        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        return finalizePairing("got 4F 06 / live frame");
      } else {
        // Always re-arm current ACK payload during stages 1..3 (or stage 4 prior to 40 03)
        if (stage == 1) queueDualPipeAck(stage1AckBuf, 22, stage1AckBuf, 22);
        else if (stage == 2) queueDualPipeAck(stage2AckBuf, 22, stage1AckBuf, 22);
        else if (stage == 3) queueSinglePipeAck(0, stage2AckBuf, 22);
        else if (stage == 4 && !gotKeepAlive4003) queueSinglePipeAck(0, stage3AckBuf, 22);

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
      }
    }

    delayMicroseconds(200);
    if (++loopTicks >= 50) {
      loopTicks = 0;
      vTaskDelay(1);
    }
  }

  Serial.printf("[PAIR] Timed out after 25s. Total raw RF packets heard: %lu (ka4001=%d)\n",
                rxCount, gotKeepAlive4001 ? 1 : 0);
  if (rxCount == 0) {
    Serial.println("[PAIR] Hint: 0 packets heard -> keep K400+ within 30cm, switch OFF->ON (fresh batteries), and double-check 3.3V/10uF cap + antenna clearance.");
  } else {
    Serial.println("[PAIR] Hint: Packets were heard! Copy the [RX #...] hex lines above so we can match the exact K400+ handshake.");
  }
  return false;
}

// =============================================================================
// 6. CORE 1 REAL-TIME NRF24L01+ UNIFYING RECEIVER & AES-128 DECODER TASK
// =============================================================================
void handleUnifyingRfPayload(const uint8_t* buf, uint8_t len, uint8_t rfCh, uint8_t pipeNum) {
  if (len < 2) return;
  bool csumOk = unifyingVerifyChecksum(buf, len);
  uint8_t frameType = buf[1];
  static unsigned long lastKaLogMs = 0;

  if (csumOk) {
    // Any valid K400+ RF packet (wake-up, keep-alive, key, trackpad, media) keeps BLE awake
    notifyKbdActivity();
  }

  // Print every live frame (throttle 0x40 keep-alives to once per 2s so Serial stays readable)
  if (frameType == UNIFYING_FRAME_KEEPALIVE) {
    if (millis() - lastKaLogMs >= 2000) {
      lastKaLogMs = millis();
      Serial.printf("[LIVE-KA ch=%u pipe=%u len=%u csum=%d] ", rfCh, pipeNum, len, csumOk ? 1 : 0);
      for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", buf[i]);
      Serial.println();
    }
    return;
  }

  Serial.printf("[LIVE ch=%u pipe=%u type=0x%02X len=%u csum=%d] ", rfCh, pipeNum, frameType, len, csumOk ? 1 : 0);
  for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", buf[i]);
  Serial.println();

  if (len < 5 || !csumOk) return;

  HidBridgePacket pkt = {};

  if (frameType == UNIFYING_FRAME_ENCRYPTED_KBD && len == 22) {
    // 0xD3: Hardware AES-128 Decrypted 6KRO Keyboard Report
    pkt.reportId = REPORT_ID_KEYBOARD;
    pkt.length   = 8;
    if (decryptUnifyingKeyboardFrame(pairedDev.aesKey, buf, pkt.payload)) {
      Serial.printf("[HID-KBD] check=0xC9 OK mod=0x%02X k1=0x%02X k2=0x%02X (ble=%d)\n",
                    pkt.payload[0], pkt.payload[2], pkt.payload[3], bleConnected ? 1 : 0);
      xQueueSend(hidPacketQueue, &pkt, 0);
    } else {
      Serial.println("[HID-KBD] REJECTED: decrypted check byte != 0xC9 (hold B 2s to re-pair)");
    }
  } else if (frameType == UNIFYING_FRAME_UNENC_KBD && len >= 10) {
    // 0xC1: Unencrypted 6KRO Keyboard Fallback
    pkt.reportId   = REPORT_ID_KEYBOARD;
    pkt.length     = 8;
    pkt.payload[0] = buf[2];
    pkt.payload[1] = 0x00;
    for (int i = 0; i < 6; i++) pkt.payload[2 + i] = buf[3 + i];
    Serial.printf("[HID-KBD-RAW] mod=0x%02X k1=0x%02X (ble=%d)\n",
                  pkt.payload[0], pkt.payload[2], bleConnected ? 1 : 0);
    xQueueSend(hidPacketQueue, &pkt, 0);
  } else if (frameType == UNIFYING_FRAME_MOUSE_12BIT && len >= 10) {
    // 0xC2: Unencrypted K400 Plus Trackpad (Buttons + 12-bit Signed X/Y + Wheel)
    uint8_t buttons = buf[2] & 0x1F;
    int16_t rawDx = static_cast<int16_t>(buf[4] | ((buf[5] & 0x0F) << 8));
    if (rawDx & 0x0800) rawDx |= 0xF000;
    int16_t rawDy = static_cast<int16_t>((buf[5] >> 4) | (buf[6] << 4));
    if (rawDy & 0x0800) rawDy |= 0xF000;
    int8_t rawWheel = static_cast<int8_t>(buf[7]);

    pkt.reportId   = REPORT_ID_MOUSE;
    pkt.length     = 4;
    pkt.payload[0] = buttons;
    pkt.payload[1] = static_cast<uint8_t>(clampHidAxis(rawDx * TRACKPAD_SPEED_SCALE));
    pkt.payload[2] = static_cast<uint8_t>(clampHidAxis(rawDy * TRACKPAD_SPEED_SCALE));
    pkt.payload[3] = static_cast<uint8_t>(clampHidAxis(rawWheel * TRACKPAD_SCROLL_SCALE));
    Serial.printf("[HID-MOUSE] btn=0x%02X dx=%d dy=%d wh=%d (ble=%d)\n",
                  buttons, rawDx, rawDy, rawWheel, bleConnected ? 1 : 0);
    xQueueSend(hidPacketQueue, &pkt, 0);
  } else if (frameType == UNIFYING_FRAME_MULTIMEDIA && len >= 10) {
    // 0xC3: 16-bit Consumer Media Control (Volume Up/Down, Mute, Home, Back)
    pkt.reportId   = REPORT_ID_CONSUMER;
    pkt.length     = 2;
    pkt.payload[0] = buf[2];
    pkt.payload[1] = buf[3];
    Serial.printf("[HID-MEDIA] usage=0x%02X%02X (ble=%d)\n", buf[3], buf[2], bleConnected ? 1 : 0);
    xQueueSend(hidPacketQueue, &pkt, 0);
  }
}

void nrf24ReceiverTaskCore1(void* pvParameters) {
  nrfSpi.begin(NRF_SCK_GPIO, NRF_MISO_GPIO, NRF_MOSI_GPIO, NRF_CSN_GPIO);

  // Retry every 2s instead of locking Core 1 permanently if wiring/power is loose
  while (!radio.begin(&nrfSpi)) {
    nrfRadioReady = false;
    Serial.println("[NRF24] ERROR: radio.begin() FAILED! Check 3V3 (NOT 5V), GND, 10uF cap, and SPI wires (SCK/MISO/MOSI/CSN/CE).");
    for (int i = 0; i < 3; i++) {
      setStatusLed(RGB_MAX_BRIGHTNESS, 0, 0); // True RED blink = NRF24 SPI/Power Fault
      vTaskDelay(pdMS_TO_TICKS(300));
      setStatusLed(0, 0, 0);
      vTaskDelay(pdMS_TO_TICKS(300));
    }
  }

  nrfRadioReady = true;
  Serial.println("[NRF24] OK: NRF24L01+ detected over FSPI!");
  printRadioDiagnostics("NRF24");
  updateStatusLedForLink();

  pinMode(NRF_IRQ_GPIO, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(NRF_IRQ_GPIO), onNrf24IrqFalling, FALLING);

  if (pairedDev.valid) {
    configureRadioForUnifying(pairedDev.rfAddr, UNIFYING_CHANNELS[pairedDev.lastChannel]);
    Serial.printf("[NRF24] Loaded paired K400+ from NVS: Pipe0(dev)=%02X:%02X:%02X:%02X:%02X Pipe1(base)=00:%02X:%02X:%02X:%02X ch=%u\n",
                  pairedDev.rfAddr[0], pairedDev.rfAddr[1], pairedDev.rfAddr[2],
                  pairedDev.rfAddr[3], pairedDev.rfAddr[4],
                  pairedDev.rfAddr[1], pairedDev.rfAddr[2], pairedDev.rfAddr[3], pairedDev.rfAddr[4],
                  UNIFYING_CHANNELS[pairedDev.lastChannel]);
    if (pairedDev.rfAddr[0] < 0x01 || pairedDev.rfAddr[0] > 0x06) {
      Serial.printf("[NRF24] NOTE: Stored NVS slot 0x%02X is outside Unifying slots 0x01..0x06 (Pipe2 fallback 0x%02X open). Hold 'B' for 2s to re-pair cleanly on Slot 0x01!\n",
                    pairedDev.rfAddr[0], static_cast<uint8_t>(pairedDev.rfAddr[0] & 0x07));
    }
  }

  uint8_t rxBuf[32];
  unsigned long lastLiveBeatMs = millis();
  unsigned long liveRxTotal = 0;

  while (true) {
    if (pairingModeReq) {
      pairingModeReq = false;
      Serial.println("[PAIR] Entering 25s Unifying Pairing Mode (LED = Magenta). Switch K400+ OFF -> ON close to NRF24L01+...");
      if (runUnifyingPairingSequence()) {
        configureRadioForUnifying(pairedDev.rfAddr, UNIFYING_CHANNELS[pairedDev.lastChannel]);
        notifyKbdActivity(); // Immediately wake BLE advertising so Bluetooth host links right after pairing
        updateStatusLedForLink();
        liveRxTotal = 0;
        lastLiveBeatMs = millis();
        Serial.printf("[PAIR] SUCCESS! Pinned live on ch=%u | Pipe0(slot)=%02X:%02X:%02X:%02X:%02X + Pipe1(base)=00:%02X:%02X:%02X:%02X\n",
                      UNIFYING_CHANNELS[pairedDev.lastChannel],
                      pairedDev.rfAddr[0], pairedDev.rfAddr[1], pairedDev.rfAddr[2],
                      pairedDev.rfAddr[3], pairedDev.rfAddr[4],
                      pairedDev.rfAddr[1], pairedDev.rfAddr[2], pairedDev.rfAddr[3], pairedDev.rfAddr[4]);
        Serial.println("[LIVE] Type keys, swipe the trackpad, or press Volume Up — raw RF packets will print below...");
      } else {
        Serial.println("[PAIR] Hold B for 2s to try again.");
        updateStatusLedForLink();
      }
    }

    if (pairedDev.valid) {
      // Stay stationarily pinned on the paired Unifying anchor channel with both Device Slot (Pipe 0)
      // and Receiver Base 0x00 (Pipe 1) open. When the K400+ wakes from idle, it transmits directly
      // on this channel (or sweeps all 25 Unifying channels until our stationary pipe Auto-ACKs it).
      uint8_t pipeNum = 0;
      if (xSemaphoreTake(nrfIrqSem, pdMS_TO_TICKS(2)) == pdTRUE || radio.available(&pipeNum)) {
        while (radio.available(&pipeNum)) {
          uint8_t len = radio.getDynamicPayloadSize();
          if (len == 0 || len > 32) { radio.flush_rx(); break; }
          radio.read(rxBuf, len);
          liveRxTotal++;
          handleUnifyingRfPayload(rxBuf, len, UNIFYING_CHANNELS[pairedDev.lastChannel], pipeNum);
        }
      }

      if (millis() - lastLiveBeatMs >= 5000) {
        lastLiveBeatMs = millis();
        Serial.printf("[LIVE-STAT] total_rx=%lu pinned_ch=%u ble=%d adv=%d kbd=%d\n",
                      liveRxTotal,
                      UNIFYING_CHANNELS[pairedDev.lastChannel],
                      bleConnected ? 1 : 0,
                      bleAdvertising ? 1 : 0,
                      kbdLinkActive ? 1 : 0);
      }
    } else {
      vTaskDelay(pdMS_TO_TICKS(20));
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(ONBOARD_BOOT_BTN_GPIO, INPUT_PULLUP);
  setStatusLed(RGB_MAX_BRIGHTNESS, 14, 0); // Amber = Booting

  Serial.println("[BOOT] ESP32-S3-Zero + NRF24L01+ Unifying Bridge starting...");
  Serial.printf("[PINS] CE:%d CSN:%d SCK:%d MOSI:%d MISO:%d IRQ:%d\n",
                NRF_CE_GPIO, NRF_CSN_GPIO, NRF_SCK_GPIO, NRF_MOSI_GPIO, NRF_MISO_GPIO, NRF_IRQ_GPIO);

  hidPacketQueue = xQueueCreate(32, sizeof(HidBridgePacket));
  nrfIrqSem      = xSemaphoreCreateBinary();

  loadPairedDeviceFromNvs();
  initBleCompositeHid();
  updateStatusLedForLink();

  // Pin Real-Time NRF24L01+ Unifying Receiver + AES-128 Decoder to Core 1
  xTaskCreatePinnedToCore(
    nrf24ReceiverTaskCore1,
    "UnifyingNRF24Core1",
    6144,
    nullptr,
    22,
    nullptr,
    1
  );
}

void loop() {
  // Onboard 'B' (GPIO 0) button:
  //  - Hold >= 2.0s : Enter K400+ Unifying Pairing Mode (Magenta LED)
  //  - Short tap    : In On-Demand BLE Mode, toggle BLE Wake / Standby immediately
  static unsigned long btnDownMs = 0;
  static bool btnLongTriggered = false;
  if (digitalRead(ONBOARD_BOOT_BTN_GPIO) == LOW) {
    if (btnDownMs == 0) btnDownMs = millis();
    if (!btnLongTriggered && millis() - btnDownMs >= 2000) {
      btnLongTriggered = true;
      if (nrfRadioReady) {
        pairingModeReq = true;
        Serial.println("[BTN] B held 2s -> triggering K400+ pairing mode.");
      } else {
        Serial.println("[BTN] B held 2s, but NRF24L01+ is not detected yet! Fix wiring/power first.");
      }
    }
  } else {
#if BLE_ONLY_WHEN_KBD_ACTIVE
    if (btnDownMs > 0 && !btnLongTriggered && (millis() - btnDownMs >= 40)) {
      if (bleConnected || bleAdvertising || kbdLinkActive) {
        stopBleAndDisconnectNow("B button short-tap -> Standby");
      } else {
        notifyKbdActivity();
        startBleBroadcastNow("B button short-tap -> Manual Wake");
      }
    }
#endif
    btnDownMs = 0;
    btnLongTriggered = false;
  }

#if BLE_ONLY_WHEN_KBD_ACTIVE
  // Core 0 safely handles BLE advertising wake & idle auto-disconnect
  if (bleWakeRequested) {
    bleWakeRequested = false;
    startBleBroadcastNow("K400+ RF activity");
  }
  if (kbdLinkActive && (millis() - lastKbdRxMs >= KBD_IDLE_DISCONNECT_MS)) {
    stopBleAndDisconnectNow("K400+ idle/OFF timeout");
  }
#endif

  HidBridgePacket pkt;
  if (xQueueReceive(hidPacketQueue, &pkt, pdMS_TO_TICKS(5)) == pdTRUE) {
    if (bleConnected) {
      setStatusLed(0, RGB_MAX_BRIGHTNESS, RGB_MAX_BRIGHTNESS); // Cyan Packet Flash
      if (pkt.reportId == REPORT_ID_KEYBOARD && inputKbd) {
        inputKbd->setValue(pkt.payload, pkt.length);
        inputKbd->notify();
      } else if (pkt.reportId == REPORT_ID_MOUSE && inputMouse) {
        inputMouse->setValue(pkt.payload, pkt.length);
        inputMouse->notify();
      } else if (pkt.reportId == REPORT_ID_CONSUMER && inputMedia) {
        inputMedia->setValue(pkt.payload, pkt.length);
        inputMedia->notify();
      }
      updateStatusLedForLink();
    }
  }
}
