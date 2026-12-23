/**
 * esp32_s3_zero_nrf24_multi.ino
 * MULTI-DEVICE LOGITECH UNIFYING HUB (UP TO 5 DEVICES) -> BLE 5.0 COMPOSITE HID
 *
 * Target Hardware:
 *  - diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 · Dual-Core 240MHz)
 *  - 8-Pin NRF24L01+ 2.4 GHz Transceiver Module (NO Logitech USB Dongle Required!)
 *  - Simultaneous Support: Up to 5 Logitech Unifying keyboards, mice, trackpads, or numpads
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
 * ONBOARD 'B' (BOOT / GPIO 0) BUTTON CONTROLS:
 *  - 2-SECOND PRESS (Release between 2s and 10s):
 *      RGB LED turns SOLID MAGENTA at 2s. Release to open a 60-second pairing window
 *      to ADD another Logitech Unifying device into the next free slot (Slots 1..5).
 *      Previously paired devices remain saved!
 *  - 10-SECOND PRESS (Hold for 10s):
 *      RGB LED flashes RED / AMBER at 10s and immediately FORGETS ALL paired devices,
 *      clearing all 5 slots from NVS Flash and starting fresh pairing for Slot 1.
 *  - SHORT TAP (< 2s):
 *      When Smart BLE Broadcast is ON, manually toggles BLE Standby / Wake.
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
#include "unifying_multi_rf_protocol.h"

// =============================================================================
// 1. PIN DEFINITIONS & MULTI-DEVICE TUNING CONFIGURATION
// =============================================================================
#define NRF_CE_GPIO              9
#define NRF_CSN_GPIO             10
#define NRF_SCK_GPIO             12
#define NRF_MOSI_GPIO            11
#define NRF_MISO_GPIO            13
#define NRF_IRQ_GPIO             8

#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0

#define BTN_ADD_DEVICE_HOLD_MS   2000UL   // 2-second press -> Add another Unifying device
#define BTN_FORGET_ALL_HOLD_MS   10000UL  // 10-second press -> Forget all paired devices
#define PAIRING_WINDOW_MS        60000UL  // 60-second window when adding a device

#define BLE_DEVICE_NAME          "Logitech K400+ Bridge"
#define BLE_TX_POWER_LEVEL       ESP_PWR_LVL_P3  // +3 dBm
#define BLE_ONLY_WHEN_KBD_ACTIVE 1
#define KBD_IDLE_DISCONNECT_MS   30000UL
#define TRACKPAD_SPEED_SCALE     1.40f
#define MOUSE_SPEED_SCALE        1.00f
#define TRACKPAD_SCROLL_SCALE    1.00f
#define ENABLE_RGB_DIAGNOSTICS   1
#define RGB_MAX_BRIGHTNESS       24

// =============================================================================
// 2. GLOBALS, MULTI-SLOT STATE & DUAL-CORE SYNCHRONIZATION
// =============================================================================
static SPIClass nrfSpi(FSPI);
static RF24 radio(NRF_CE_GPIO, NRF_CSN_GPIO, 4000000);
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
static volatile bool addDevicePairingReq   = false;
static volatile bool forgetAllDevicesReq   = false;
static volatile bool abortPairingNow       = false;
static volatile bool pairingActiveNow      = false;
static volatile bool nrfRadioReady         = false;

static UnifyingMultiHubState hubState      = {};

// Per-slot active HID states so simultaneous Keyboard + 5-Button Mouse never cancel each other
static uint8_t slotMouseButtons[MAX_UNIFYING_SLOTS] = {};
static uint8_t slotKbdModifiers[MAX_UNIFYING_SLOTS] = {};
static uint8_t slotKbdKeys[MAX_UNIFYING_SLOTS][6]   = {};

static inline void resetMergedSlotHidState() {
  memset(slotMouseButtons, 0, sizeof(slotMouseButtons));
  memset(slotKbdModifiers, 0, sizeof(slotKbdModifiers));
  memset(slotKbdKeys, 0, sizeof(slotKbdKeys));
}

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
  if (pairingActiveNow) {
    setStatusLed(RGB_MAX_BRIGHTNESS, 0, RGB_MAX_BRIGHTNESS); // Magenta = Add-Device Pairing
    return;
  }
  if (bleConnected) {
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4); // Green = Bluetooth Host Connected
  } else if (bleAdvertising) {
    setStatusLed(0, 8, RGB_MAX_BRIGHTNESS); // Blue = Advertising BLE
  } else {
    setStatusLed(10, 4, 0);                 // Dim Amber = Smart BLE Standby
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
// 3. MULTI-SLOT NVS PERSISTENCE (UP TO 5 UNIFYING DEVICES)
// =============================================================================
static void recountActiveSlots() {
  uint8_t count = 0;
  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    if (hubState.slots[i].active) count++;
  }
  hubState.pairedCount = count;
}

void loadMultiHubFromNvs() {
  memset(&hubState, 0, sizeof(hubState));
  hubState.anchorChIdx = unifyingChannelToIndex(17); // Official Unifying anchor channel 17

  nvsStore.begin("unify_multi", true);
  uint8_t ch = nvsStore.getUChar("ch", hubState.anchorChIdx);
  if (ch < UNIFYING_CHANNEL_COUNT) {
    hubState.anchorChIdx = ch;
  }

  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    char keyName[12];
    snprintf(keyName, sizeof(keyName), "slot%u", i);
    if (nvsStore.getBytesLength(keyName) == sizeof(UnifyingDeviceSlot)) {
      nvsStore.getBytes(keyName, &hubState.slots[i], sizeof(UnifyingDeviceSlot));
      hubState.slots[i].slotSuffix = static_cast<uint8_t>(i + 1);
    } else {
      hubState.slots[i].active = false;
      hubState.slots[i].slotSuffix = static_cast<uint8_t>(i + 1);
    }
  }
  nvsStore.end();
  recountActiveSlots();
}

void saveMultiHubToNvs() {
  recountActiveSlots();
  nvsStore.begin("unify_multi", false);
  nvsStore.putUChar("ch", hubState.anchorChIdx);
  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    char keyName[12];
    snprintf(keyName, sizeof(keyName), "slot%u", i);
    hubState.slots[i].slotSuffix = static_cast<uint8_t>(i + 1);
    nvsStore.putBytes(keyName, &hubState.slots[i], sizeof(UnifyingDeviceSlot));
  }
  nvsStore.end();
}

void forgetAllPairedDevicesInNvs() {
  nvsStore.begin("unify_multi", false);
  nvsStore.clear();
  nvsStore.end();

  memset(&hubState, 0, sizeof(hubState));
  hubState.anchorChIdx = unifyingChannelToIndex(17);
  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    hubState.slots[i].active = false;
    hubState.slots[i].slotSuffix = static_cast<uint8_t>(i + 1);
  }
  resetMergedSlotHidState();

  // Send all-released HID keyboard + mouse reports if BLE is currently connected
  if (hidPacketQueue) {
    HidBridgePacket relKbd = { REPORT_ID_KEYBOARD, {0,0,0,0,0,0,0,0}, 8 };
    HidBridgePacket relMouse = { REPORT_ID_MOUSE, {0,0,0,0,0,0,0,0}, 4 };
    xQueueSend(hidPacketQueue, &relKbd, 0);
    xQueueSend(hidPacketQueue, &relMouse, 0);
  }
}

static uint8_t findNextAvailableSlotIndex() {
  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    if (!hubState.slots[i].active) return i;
  }
  // If all 5 slots are full, replace Slot 5 (index 4)
  return (MAX_UNIFYING_SLOTS - 1);
}

static void printPairedDevicesSummary() {
  Serial.printf("[HUB] Active Unifying devices: %u/%u | Anchor Channel: %u\n",
                hubState.pairedCount, MAX_UNIFYING_SLOTS,
                UNIFYING_CHANNELS[hubState.anchorChIdx]);
  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    if (hubState.slots[i].active) {
      const UnifyingDeviceSlot& s = hubState.slots[i];
      Serial.printf("  -> Slot %u (:%02X) | PID=0x%04X | Serial=0x%08lX | Kind=%s\n",
                    i + 1, s.slotSuffix, s.devicePid,
                    static_cast<unsigned long>(s.serial),
                    isStandaloneMouseDevice(s.devType) ? "Mouse/Trackball" : "Keyboard/Combo");
    }
  }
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
      BLEDevice::getAdvertising()->start();
      bleAdvertising = true;
    } else {
      BLEDevice::getAdvertising()->stop();
      Serial.println("[BLE] Disconnected (all Unifying devices idle) — on-screen keyboard restored!");
    }
#else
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
    Serial.printf("[BLE] Disconnecting Bluetooth host (%s)\n", reason);
    bleServer->disconnect(bleConnId);
  }
  updateStatusLedForLink();
}

void initBleCompositeHid() {
  BLEDevice::init(BLE_DEVICE_NAME);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV,     BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN,    BLE_TX_POWER_LEVEL);

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new S3BleCallbacks());

  hidDevice  = new BLEHIDDevice(bleServer);
  inputKbd   = hidDevice->inputReport(REPORT_ID_KEYBOARD);
  inputMouse = hidDevice->inputReport(REPORT_ID_MOUSE);
  inputMedia = hidDevice->inputReport(REPORT_ID_CONSUMER);

  hidDevice->manufacturer()->setValue("Logitech Multi Bridge");
  hidDevice->pnp(0x02, 0x046D, 0xB33E, 0x0110);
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
#else
  pAdv->start();
  bleAdvertising = true;
#endif
}

// =============================================================================
// 5. NRF24L01+ 6-PIPE HARDWARE MULTICEIVER & ADD-DEVICE PAIRING (CORE 1)
// =============================================================================
void configureRadioForMultiLive() {
  uint8_t rfChannel = UNIFYING_CHANNELS[hubState.anchorChIdx];
  uint8_t baseAddrLsb[5];
  buildUnifyingAddrLsb(0x00, baseAddrLsb);

  radio.stopListening();
  radio.setDataRate(RF24_2MBPS);
  radio.setCRCLength(RF24_CRC_16);
  radio.setAddressWidth(5);
  radio.setAutoAck(true);
  radio.enableDynamicPayloads();
  radio.enableAckPayload();
  radio.setPALevel(RF24_PA_HIGH);
  radio.setChannel(rfChannel);

  // CRITICAL: Open Pipe 1 FIRST on Base Address (00:71:3C:A4:E7) so Hardware Pipes 2..5
  // share the exact upper 4 base bytes (71:3C:A4:E7) for Unifying Slots 2..5 (:02..:05)!
  radio.openReadingPipe(1, baseAddrLsb);

  // Slot 1 (:01) -> Pipe 0
  if (hubState.slots[0].active) {
    uint8_t slot1Lsb[5];
    buildUnifyingAddrLsb(0x01, slot1Lsb);
    radio.openReadingPipe(0, slot1Lsb);
  } else {
    radio.closeReadingPipe(0);
  }

  // Slots 2..5 (:02..:05) -> Hardware MultiCeiver Pipes 2..5
  for (uint8_t s = 1; s < MAX_UNIFYING_SLOTS; s++) {
    uint8_t pipe = static_cast<uint8_t>(s + 1);
    if (hubState.slots[s].active) {
      uint8_t slotLsb[5];
      buildUnifyingAddrLsb(static_cast<uint8_t>(s + 1), slotLsb);
      radio.openReadingPipe(pipe, slotLsb);
    } else {
      radio.closeReadingPipe(pipe);
    }
  }

  radio.flush_rx();
  radio.flush_tx();
  radio.startListening();
}

static void configureRadioForPairingSweep(uint8_t rfChannel) {
  radio.stopListening();
  radio.setDataRate(RF24_2MBPS);
  radio.setCRCLength(RF24_CRC_16);
  radio.setAddressWidth(5);
  radio.setAutoAck(true);
  radio.enableDynamicPayloads();
  radio.enableAckPayload();
  radio.setPALevel(RF24_PA_HIGH);
  radio.setChannel(rfChannel);
  for (uint8_t p = 2; p <= 5; p++) radio.closeReadingPipe(p);
  radio.openReadingPipe(0, UNIFYING_PAIRING_ADDR);
  radio.openReadingPipe(1, UNIFYING_PAIRING_ADDR_LSB);
  radio.flush_rx();
  radio.flush_tx();
  radio.startListening();
}

static void openPairingPipesDualAck(const uint8_t pipe0Addr[5],
                                    const uint8_t* pipe0Ack,
                                    uint8_t pipe0AckLen,
                                    const uint8_t pipe1Addr[5],
                                    const uint8_t* pipe1Ack,
                                    uint8_t pipe1AckLen,
                                    uint8_t rfChannel) {
  radio.stopListening();
  radio.setChannel(rfChannel);
  for (uint8_t p = 2; p <= 5; p++) radio.closeReadingPipe(p);
  radio.openReadingPipe(0, pipe0Addr);
  radio.openReadingPipe(1, pipe1Addr);
  radio.flush_tx();
  radio.writeAckPayload(1, pipe1Ack, pipe1AckLen);
  radio.writeAckPayload(0, pipe0Ack, pipe0AckLen);
  radio.startListening();
}

static void queueSinglePipeAck(uint8_t pipe, const uint8_t* ackBuf, uint8_t ackLen) {
  radio.flush_tx();
  radio.writeAckPayload(pipe, ackBuf, ackLen);
}

static void queueDualPipeAck(const uint8_t* pipe0Ack, uint8_t pipe0Len,
                             const uint8_t* pipe1Ack, uint8_t pipe1Len) {
  radio.flush_tx();
  radio.writeAckPayload(1, pipe1Ack, pipe1Len);
  radio.writeAckPayload(0, pipe0Ack, pipe0Len);
}

bool runAddDevicePairingSequence() {
  uint8_t targetSlotIdx = findNextAvailableSlotIndex();
  uint8_t targetSuffix  = static_cast<uint8_t>(targetSlotIdx + 1); // 0x01 .. 0x05

  uint8_t newAddrMsb[5];
  uint8_t newAddrLsb[5];
  buildUnifyingAddrMsb(targetSuffix, newAddrMsb);
  buildUnifyingAddrLsb(targetSuffix, newAddrLsb);

  pairingActiveNow = true;
  abortPairingNow  = false;
  setStatusLed(RGB_MAX_BRIGHTNESS, 0, RGB_MAX_BRIGHTNESS); // Magenta = Add-Device Pairing

  const uint16_t receiverPid    = 0x8808;
  const uint32_t receiverCrypto = 0x1A2B3C4DUL + targetSuffix;
  uint16_t devicePid            = 0;
  uint32_t deviceCrypto         = 0;
  uint32_t deviceSerial         = 0;
  uint8_t deviceType            = UNIFYING_DEV_UNKNOWN;
  uint8_t rxBuf[32]             = {};
  uint8_t stage1AckBuf[22]      = {};
  uint8_t stage2AckBuf[22]      = {};
  uint8_t stage3AckBuf[22]      = {};

  stage1AckBuf[0]  = 0x00;
  stage1AckBuf[1]  = 0x1F;
  stage1AckBuf[2]  = 0x01;
  memcpy(&stage1AckBuf[3], newAddrMsb, 5);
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
  configureRadioForPairingSweep(curCh);
  queueDualPipeAck(stage1AckBuf, 22, stage1AckBuf, 22);

  Serial.printf("[PAIR] 60s Add-Device window open for Slot %u (E7:A4:3C:71:%02X)! Switch Unifying device OFF -> ON...\n",
                targetSlotIdx + 1, targetSuffix);

  unsigned long startMs      = millis();
  unsigned long lastHopMs    = startMs;
  unsigned long stageStartMs = startMs;
  unsigned long ka4003Ms     = 0;
  uint8_t stage              = 1;
  uint8_t matchedChIdx       = unifyingChannelToIndex(curCh);
  bool gotKeepAlive4003      = false;
  uint16_t loopTicks         = 0;

  auto finalizeSlotPairing = [&](const char* reasonTag) -> bool {
    // If this physical device serial was already paired in another slot, free the old duplicate slot
    if (deviceSerial != 0) {
      for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
        if (i != targetSlotIdx && hubState.slots[i].active && hubState.slots[i].serial == deviceSerial) {
          Serial.printf("[PAIR] Device serial 0x%08lX moved from Slot %u -> Slot %u\n",
                        static_cast<unsigned long>(deviceSerial), i + 1, targetSlotIdx + 1);
          hubState.slots[i].active = false;
          slotMouseButtons[i] = 0;
          slotKbdModifiers[i] = 0;
          memset(slotKbdKeys[i], 0, 6);
        }
      }
    }

    // First paired device anchors the shared Unifying channel; subsequent devices join the existing anchor
    if (hubState.pairedCount == 0) {
      hubState.anchorChIdx = matchedChIdx;
    }

    UnifyingDeviceSlot& slot = hubState.slots[targetSlotIdx];
    slot.active     = true;
    slot.slotSuffix = targetSuffix;
    slot.devType    = deviceType;
    slot.devicePid  = devicePid;
    slot.serial     = deviceSerial;
    deriveUnifyingAesKey(
      UNIFYING_BASE_ADDR_MSB,
      devicePid,
      receiverPid,
      deviceCrypto,
      receiverCrypto,
      slot.aesKey
    );

    saveMultiHubToNvs();
    pairingActiveNow = false;

    Serial.printf("[PAIR] Slot %u PAIRED (%s)! Addr=E7:A4:3C:71:%02X PID=0x%04X Type=0x%02X (%s)\n",
                  targetSlotIdx + 1, reasonTag, targetSuffix, devicePid, deviceType,
                  isStandaloneMouseDevice(deviceType) ? "Mouse" : "Keyboard/Combo");
    printPairedDevicesSummary();
    return true;
  };

  while (millis() - startMs < PAIRING_WINDOW_MS) {
    if (abortPairingNow) {
      pairingActiveNow = false;
      Serial.println("[PAIR] Pairing aborted (10s Forget-All triggered).");
      return false;
    }

    unsigned long nowMs = millis();

    if (stage == 4 && gotKeepAlive4003 && (nowMs - ka4003Ms >= 400)) {
      return finalizeSlotPairing("40 03 + 400ms grace");
    }

    if (stage == 1 && (nowMs - lastHopMs >= 40)) {
      pairChIdx = (pairChIdx + 1) % UNIFYING_PAIRING_CHANNEL_COUNT;
      curCh = UNIFYING_PAIRING_CHANNELS[pairChIdx];
      radio.setChannel(curCh);
      lastHopMs = nowMs;
    }

    if (stage == 2) {
      unsigned long stageAgeMs = nowMs - stageStartMs;
      if (stageAgeMs > 5000) {
        stage = 1;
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

    uint8_t pipeNum = 0;
    if (radio.available(&pipeNum)) {
      uint8_t len = radio.getDynamicPayloadSize();
      if (len == 0 || len > 32) {
        radio.flush_rx();
        continue;
      }
      radio.read(rxBuf, len);
      lastHopMs = nowMs;

      if (stage == 1 && len >= 22 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x01) {
        matchedChIdx    = unifyingChannelToIndex(curCh);
        stage1AckBuf[0] = rxBuf[0];
        stage1AckBuf[8] = rxBuf[8] ? rxBuf[8] : 0x08;
        memcpy(&stage1AckBuf[3], newAddrMsb, 5);
        unifyingSetChecksum(stage1AckBuf, 22);
        devicePid  = (static_cast<uint16_t>(rxBuf[9]) << 8) | rxBuf[10];
        deviceType = static_cast<uint8_t>(rxBuf[13] & 0x0F);

        openPairingPipesDualAck(newAddrLsb, stage2AckBuf, 22,
                                UNIFYING_PAIRING_ADDR_LSB, stage1AckBuf, 22, curCh);
        stage = 2;
        stageStartMs = millis();
        Serial.printf("[PAIR] Stage 1 (5F 01) on ch=%u: PID=0x%04X devType=0x%02X -> Assigning Slot %u\n",
                      curCh, devicePid, deviceType, targetSlotIdx + 1);
      } else if (stage == 2 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x01) {
        stageStartMs = millis();
        queueDualPipeAck(stage2AckBuf, 22, stage1AckBuf, 22);
      } else if (stage == 2 && len >= 22 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x02) {
        matchedChIdx = unifyingChannelToIndex(curCh);
        deviceCrypto = (static_cast<uint32_t>(rxBuf[3]) << 24) |
                       (static_cast<uint32_t>(rxBuf[4]) << 16) |
                       (static_cast<uint32_t>(rxBuf[5]) << 8)  |
                       static_cast<uint32_t>(rxBuf[6]);
        deviceSerial = (static_cast<uint32_t>(rxBuf[7]) << 24) |
                       (static_cast<uint32_t>(rxBuf[8]) << 16) |
                       (static_cast<uint32_t>(rxBuf[9]) << 8)  |
                       static_cast<uint32_t>(rxBuf[10]);
        stage2AckBuf[0] = rxBuf[0];
        unifyingSetChecksum(stage2AckBuf, 22);
        queueSinglePipeAck(0, stage2AckBuf, 22);
        stage = 3;
        stageStartMs = millis();
      } else if (stage == 3 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x02) {
        stageStartMs = millis();
        queueSinglePipeAck(0, stage2AckBuf, 22);
      } else if (stage == 3 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x03) {
        stage3AckBuf[0] = rxBuf[0];
        unifyingSetChecksum(stage3AckBuf, 22);
        queueSinglePipeAck(0, stage3AckBuf, 22);
        stage = 4;
        gotKeepAlive4003 = false;
        stageStartMs = millis();
      } else if (stage == 4 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x03) {
        gotKeepAlive4003 = true;
        ka4003Ms = millis();
        radio.flush_tx();
      } else if (stage == 4 && (((rxBuf[1] == UNIFYING_FRAME_PAIR_COMPLETE || rxBuf[1] == UNIFYING_FRAME_SET_TIMEOUT) && rxBuf[2] == 0x06) ||
                                rxBuf[1] == UNIFYING_FRAME_WAKEUP_SHORT ||
                                rxBuf[1] == UNIFYING_FRAME_WAKEUP_LONG ||
                                rxBuf[1] == UNIFYING_FRAME_ENCRYPTED_KBD ||
                                rxBuf[1] == UNIFYING_FRAME_UNENC_KBD ||
                                rxBuf[1] == UNIFYING_FRAME_MOUSE_12BIT ||
                                rxBuf[1] == UNIFYING_FRAME_MULTIMEDIA)) {
        return finalizeSlotPairing("4F 06 / live frame");
      } else {
        if (stage == 1) queueDualPipeAck(stage1AckBuf, 22, stage1AckBuf, 22);
        else if (stage == 2) queueDualPipeAck(stage2AckBuf, 22, stage1AckBuf, 22);
        else if (stage == 3) queueSinglePipeAck(0, stage2AckBuf, 22);
        else if (stage == 4 && !gotKeepAlive4003) queueSinglePipeAck(0, stage3AckBuf, 22);
      }
    }

    delayMicroseconds(200);
    if (++loopTicks >= 50) {
      loopTicks = 0;
      vTaskDelay(1);
    }
  }

  pairingActiveNow = false;
  Serial.println("[PAIR] 60s Add-Device window expired with no new device paired — resuming active slots.");
  return false;
}

// =============================================================================
// 6. MULTI-SLOT RF PAYLOAD DECODER & MERGED BLE HID DISPATCHER (CORE 1)
// =============================================================================
static int8_t resolveSlotFromPipe(uint8_t pipeNum, uint8_t firstByte) {
  if (pipeNum == 0) return 0; // Slot 1 (:01)
  if (pipeNum >= 2 && pipeNum <= 5) return static_cast<int8_t>(pipeNum - 1); // Slots 2..5 (:02..:05)
  if (firstByte >= 1 && firstByte <= MAX_UNIFYING_SLOTS) {
    return static_cast<int8_t>(firstByte - 1);
  }
  return -1;
}

static void emitMergedKeyboardReport() {
  HidBridgePacket pkt = {};
  pkt.reportId = REPORT_ID_KEYBOARD;
  pkt.length   = 8;

  uint8_t mergedMod = 0;
  uint8_t keyOutIdx = 0;

  for (uint8_t s = 0; s < MAX_UNIFYING_SLOTS; s++) {
    if (!hubState.slots[s].active) continue;
    mergedMod |= slotKbdModifiers[s];
    for (uint8_t k = 0; k < 6 && keyOutIdx < 6; k++) {
      uint8_t code = slotKbdKeys[s][k];
      if (code == 0) continue;
      bool dup = false;
      for (uint8_t j = 0; j < keyOutIdx; j++) {
        if (pkt.payload[2 + j] == code) { dup = true; break; }
      }
      if (!dup) {
        pkt.payload[2 + keyOutIdx++] = code;
      }
    }
  }

  pkt.payload[0] = mergedMod;
  pkt.payload[1] = 0x00;
  xQueueSend(hidPacketQueue, &pkt, 0);
}

void handleMultiUnifyingRfPayload(const uint8_t* buf, uint8_t len, uint8_t pipeNum) {
  if (len < 2) return;
  if (!unifyingVerifyChecksum(buf, len)) return;

  notifyKbdActivity();

  uint8_t frameType = buf[1];
  if (frameType == UNIFYING_FRAME_KEEPALIVE || len < 5) {
    return;
  }

  int8_t slotIdx = resolveSlotFromPipe(pipeNum, buf[0]);

  if (frameType == UNIFYING_FRAME_ENCRYPTED_KBD && len == 22) {
    uint8_t decKbd[8] = {};
    bool decrypted = false;

    if (slotIdx >= 0 && hubState.slots[slotIdx].active) {
      decrypted = decryptUnifyingKeyboardFrame(hubState.slots[slotIdx].aesKey, buf, decKbd);
    }
    if (!decrypted) {
      // Fallback: check remaining active slots in case frame arrived on Base Pipe 1
      for (uint8_t s = 0; s < MAX_UNIFYING_SLOTS; s++) {
        if (hubState.slots[s].active && decryptUnifyingKeyboardFrame(hubState.slots[s].aesKey, buf, decKbd)) {
          slotIdx = static_cast<int8_t>(s);
          decrypted = true;
          break;
        }
      }
    }

    if (decrypted && slotIdx >= 0) {
      slotKbdModifiers[slotIdx] = decKbd[0];
      memcpy(slotKbdKeys[slotIdx], &decKbd[2], 6);
      emitMergedKeyboardReport();
    }
  } else if (frameType == UNIFYING_FRAME_UNENC_KBD && len >= 10) {
    uint8_t target = (slotIdx >= 0 && hubState.slots[slotIdx].active) ? static_cast<uint8_t>(slotIdx) : 0;
    slotKbdModifiers[target] = buf[2];
    memcpy(slotKbdKeys[target], &buf[3], 6);
    emitMergedKeyboardReport();
  } else if (frameType == UNIFYING_FRAME_MOUSE_12BIT && len >= 10) {
    uint8_t target = (slotIdx >= 0 && hubState.slots[slotIdx].active) ? static_cast<uint8_t>(slotIdx) : 0;
    slotMouseButtons[target] = buf[2] & 0x1F; // 5-Button mask: L, R, M, Back, Forward

    uint8_t mergedButtons = 0;
    for (uint8_t s = 0; s < MAX_UNIFYING_SLOTS; s++) {
      if (hubState.slots[s].active) mergedButtons |= slotMouseButtons[s];
    }
    if (hubState.pairedCount == 0) mergedButtons = slotMouseButtons[target];

    int16_t rawDx = static_cast<int16_t>(buf[4] | ((buf[5] & 0x0F) << 8));
    if (rawDx & 0x0800) rawDx |= 0xF000;
    int16_t rawDy = static_cast<int16_t>((buf[5] >> 4) | (buf[6] << 4));
    if (rawDy & 0x0800) rawDy |= 0xF000;
    int8_t rawWheel = static_cast<int8_t>(buf[7]);

    float pointerScale = isStandaloneMouseDevice(hubState.slots[target].devType)
                           ? MOUSE_SPEED_SCALE
                           : TRACKPAD_SPEED_SCALE;

    HidBridgePacket pkt = {};
    pkt.reportId   = REPORT_ID_MOUSE;
    pkt.length     = 4;
    pkt.payload[0] = mergedButtons;
    pkt.payload[1] = static_cast<uint8_t>(clampHidAxis(rawDx * pointerScale));
    pkt.payload[2] = static_cast<uint8_t>(clampHidAxis(rawDy * pointerScale));
    pkt.payload[3] = static_cast<uint8_t>(clampHidAxis(rawWheel * TRACKPAD_SCROLL_SCALE));
    xQueueSend(hidPacketQueue, &pkt, 0);
  } else if (frameType == UNIFYING_FRAME_MULTIMEDIA && len >= 10) {
    HidBridgePacket pkt = {};
    pkt.reportId   = REPORT_ID_CONSUMER;
    pkt.length     = 2;
    pkt.payload[0] = buf[2];
    pkt.payload[1] = buf[3];
    xQueueSend(hidPacketQueue, &pkt, 0);
  }
}

void nrf24MultiTaskCore1(void* pvParameters) {
  nrfSpi.begin(NRF_SCK_GPIO, NRF_MISO_GPIO, NRF_MOSI_GPIO, NRF_CSN_GPIO);

  while (!radio.begin(&nrfSpi)) {
    nrfRadioReady = false;
    Serial.println("[NRF24] ERROR: radio.begin() FAILED! Check 3V3 (NOT 5V), GND, 10uF cap, and SPI pins.");
    for (int i = 0; i < 3; i++) {
      setStatusLed(RGB_MAX_BRIGHTNESS, 0, 0);
      vTaskDelay(pdMS_TO_TICKS(300));
      setStatusLed(0, 0, 0);
      vTaskDelay(pdMS_TO_TICKS(300));
    }
  }

  nrfRadioReady = true;
  Serial.println("[NRF24] OK: 6-Pipe MultiCeiver Unifying Hub online!");
  pinMode(NRF_IRQ_GPIO, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(NRF_IRQ_GPIO), onNrf24IrqFalling, FALLING);

  if (hubState.pairedCount > 0) {
    configureRadioForMultiLive();
    printPairedDevicesSummary();
    updateStatusLedForLink();
  } else {
    Serial.println("[HUB] 0 devices stored in NVS -> auto-starting initial Slot 1 pairing...");
    addDevicePairingReq = true;
  }

  uint8_t rxBuf[32];

  while (true) {
    if (forgetAllDevicesReq) {
      forgetAllDevicesReq = false;
      abortPairingNow     = false;
      addDevicePairingReq = false;

      radio.stopListening();
      forgetAllPairedDevicesInNvs();

      // Visual confirmation: 4 crisp Red / Amber flashes at 10-second mark
      for (int i = 0; i < 4; i++) {
        setStatusLed(RGB_MAX_BRIGHTNESS, 0, 0);
        vTaskDelay(pdMS_TO_TICKS(180));
        setStatusLed(RGB_MAX_BRIGHTNESS, 18, 0);
        vTaskDelay(pdMS_TO_TICKS(180));
      }
      Serial.println("[HUB] All paired Unifying devices forgotten! Opening fresh pairing for Slot 1...");
      addDevicePairingReq = true;
    }

    if (addDevicePairingReq) {
      addDevicePairingReq = false;
      if (runAddDevicePairingSequence()) {
        configureRadioForMultiLive();
        notifyKbdActivity();
      } else if (hubState.pairedCount > 0) {
        configureRadioForMultiLive();
      }
      updateStatusLedForLink();
    }

    if (hubState.pairedCount > 0) {
      uint8_t pipeNum = 0;
      if (xSemaphoreTake(nrfIrqSem, pdMS_TO_TICKS(2)) == pdTRUE || radio.available(&pipeNum)) {
        while (radio.available(&pipeNum)) {
          uint8_t len = radio.getDynamicPayloadSize();
          if (len == 0 || len > 32) { radio.flush_rx(); break; }
          radio.read(rxBuf, len);
          handleMultiUnifyingRfPayload(rxBuf, len, pipeNum);
        }
      }
    } else {
      vTaskDelay(pdMS_TO_TICKS(20));
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(ONBOARD_BOOT_BTN_GPIO, INPUT_PULLUP);
  setStatusLed(RGB_MAX_BRIGHTNESS, 14, 0);

  Serial.println("[BOOT] ESP32-S3-Zero + NRF24L01+ Multi-Device Unifying Bridge starting...");
  Serial.println("[CTRL] Hold B 2s (release <10s) = Add Unifying Device | Hold B 10s = Forget All Devices");

  hidPacketQueue = xQueueCreate(32, sizeof(HidBridgePacket));
  nrfIrqSem      = xSemaphoreCreateBinary();

  loadMultiHubFromNvs();
  initBleCompositeHid();
  updateStatusLedForLink();

  xTaskCreatePinnedToCore(
    nrf24MultiTaskCore1,
    "UnifyMultiCore1",
    8192,
    nullptr,
    22,
    nullptr,
    1
  );
}

void loop() {
  // Onboard 'B' (BOOT / GPIO 0) Multi-Device Button Controller:
  //  - Hold 2.0s .. 9.99s + Release : Add Another Unifying Device (Magenta LED cue at 2s)
  //  - Hold >= 10.0s                : Forget All Devices immediately (Red/Amber flash)
  //  - Short tap (< 2.0s)           : Toggle Smart BLE Wake / Standby
  static unsigned long btnDownMs = 0;
  static bool led2sCueShown      = false;
  static bool forget10sFired     = false;

  if (digitalRead(ONBOARD_BOOT_BTN_GPIO) == LOW) {
    unsigned long nowMs = millis();
    if (btnDownMs == 0) {
      btnDownMs      = nowMs;
      led2sCueShown  = false;
      forget10sFired = false;
    }
    unsigned long heldMs = nowMs - btnDownMs;

    if (!forget10sFired && heldMs >= BTN_FORGET_ALL_HOLD_MS) {
      forget10sFired      = true;
      addDevicePairingReq = false;
      abortPairingNow     = true;
      forgetAllDevicesReq = true;
      Serial.println("[BTN] B held 10 seconds -> FORGETTING ALL PAIRED UNIFYING DEVICES!");
    } else if (!led2sCueShown && heldMs >= BTN_ADD_DEVICE_HOLD_MS) {
      led2sCueShown = true;
      setStatusLed(RGB_MAX_BRIGHTNESS, 0, RGB_MAX_BRIGHTNESS); // Solid Magenta at 2s
      Serial.println("[BTN] 2s reached (Magenta LED) -> Release now to ADD device, or keep holding to 10s to FORGET ALL.");
    }
  } else if (btnDownMs > 0) {
    unsigned long totalHeldMs = millis() - btnDownMs;
    if (!forget10sFired) {
      if (totalHeldMs >= BTN_ADD_DEVICE_HOLD_MS) {
        if (nrfRadioReady) {
          addDevicePairingReq = true;
          Serial.println("[BTN] Released after 2s -> Starting Add-Device Unifying pairing!");
        } else {
          Serial.println("[BTN] Released after 2s, but NRF24L01+ is not detected! Check 3.3V & SPI wiring.");
          updateStatusLedForLink();
        }
      }
#if BLE_ONLY_WHEN_KBD_ACTIVE
      else if (totalHeldMs >= 40UL && !pairingActiveNow) {
        if (bleConnected || bleAdvertising || kbdLinkActive) {
          stopBleAndDisconnectNow("B button short-tap -> Standby");
        } else {
          notifyKbdActivity();
          startBleBroadcastNow("B button short-tap -> Manual Wake");
        }
      }
#endif
    }
    btnDownMs      = 0;
    led2sCueShown  = false;
    forget10sFired = false;
  }

#if BLE_ONLY_WHEN_KBD_ACTIVE
  if (bleWakeRequested) {
    bleWakeRequested = false;
    startBleBroadcastNow("Unifying RF activity");
  }
  if (kbdLinkActive && !pairingActiveNow && (millis() - lastKbdRxMs >= KBD_IDLE_DISCONNECT_MS)) {
    stopBleAndDisconnectNow("All Unifying devices idle timeout");
  }
#endif

  HidBridgePacket pkt;
  if (xQueueReceive(hidPacketQueue, &pkt, pdMS_TO_TICKS(5)) == pdTRUE) {
    if (bleConnected) {
      setStatusLed(0, RGB_MAX_BRIGHTNESS, RGB_MAX_BRIGHTNESS);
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
