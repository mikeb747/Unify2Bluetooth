/**
 * esp32_s3_zero_unifying_bridge.ino
 * Target Board: diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 Dual-Core 240MHz)
 * Input Device: Logitech USB Type-A Unifying Receiver (046D:C52B) + Logitech K400 Plus
 * Target Host : Any Bluetooth LE 5.0 HID Device (Android, iOS/iPadOS, Windows, macOS, Linux)
 *
 * WIRING SUMMARY (Native USB-C OTG Mode — Powered USB-C OTG Y-Splitter, Zero Soldering):
 *  - Y-Splitter USB-C Male Plug -> ESP32-S3-Zero USB-C Port (5V Power + GPIO 19/20 Full-Speed Host)
 *  - Y-Splitter USB-A Female    -> Logitech Unifying USB-A Receiver (046D:C52B · 12 Mbps)
 *  - Y-Splitter Power-In Port   -> 5V Wall Charger / Power Bank (feeds BOTH S3-Zero and dongle)
 *  - Output to Bluetooth Host   -> 100% Wireless Bluetooth LE 5.0 Composite HID
 */

#include <Arduino.h>
#if !defined(ESP32)
#error "Wrong board selected! Install 'esp32 by Espressif Systems' (v3.x) in Boards Manager, then select Tools -> Board -> esp32 -> ESP32S3 Dev Module."
#endif
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 4
#error "esp32 Core v4.0+ removed BLEDevice.h! Open Boards Manager -> 'esp32 by Espressif Systems', pick the latest 3.x version (e.g. 3.3.x) from the dropdown, and click Install."
#endif
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLEHIDDevice.h>
#include "esp_bt.h"
#include "driver/gpio.h"
#include "ble_composite_hid.h"
#include "usb/usb_host.h"

#define BLE_DEVICE_NAME          "Logitech K400+ Bridge"
#define BLE_TX_POWER_LEVEL       ESP_PWR_LVL_P3
#define BLE_ONLY_WHEN_KBD_ACTIVE 1
#define KBD_IDLE_DISCONNECT_MS   30000UL
#define USB_D_MINUS_GPIO         19
#define USB_D_PLUS_GPIO          20
#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0
#define TRACKPAD_SPEED_SCALE     1.40f
#define TRACKPAD_SCROLL_SCALE    1.00f
#define ENABLE_RGB_DIAGNOSTICS   1
#define RGB_MAX_BRIGHTNESS       24

static QueueHandle_t hidPacketQueue = nullptr;
static BLEServer* bleServer         = nullptr;
static BLEHIDDevice* hidDevice      = nullptr;
static BLECharacteristic* inputKeyboard = nullptr;
static BLECharacteristic* inputMouse    = nullptr;
static BLECharacteristic* inputConsumer = nullptr;
static volatile bool bleConnected          = false;
static volatile bool bleAdvertising        = false;
static volatile uint16_t bleConnId         = 0;
static volatile bool kbdLinkActive         = false;
static volatile unsigned long lastKbdRxMs  = 0;
static volatile bool bleWakeRequested      = false;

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
  if (bleConnected) setStatusLed(0, RGB_MAX_BRIGHTNESS, 4);
  else if (bleAdvertising) setStatusLed(0, 8, RGB_MAX_BRIGHTNESS);
  else setStatusLed(10, 4, 0);
}

static inline int8_t clampHidAxis(float val) {
  if (val > 127.0f) return 127;
  if (val < -127.0f) return -127;
  return static_cast<int8_t>(lroundf(val));
}

class S3BridgeServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    bleConnected   = true;
    bleAdvertising = false;
    bleConnId      = pServer->getConnId();
    updateStatusLedForLink();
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
    }
#else
    BLEDevice::getAdvertising()->start();
    bleAdvertising = true;
#endif
    updateStatusLedForLink();
  }
};

void processUnifyingHidReport(uint8_t endpoint, const uint8_t* data, size_t len) {
  if (!data || len == 0 || !hidPacketQueue) return;
  lastKbdRxMs = millis();
  if (!kbdLinkActive) {
    kbdLinkActive = true;
    bleWakeRequested = true;
  }
  HidBridgePacket pkt = {};

  if (len == 8 && endpoint == 0x81) {
    pkt.reportId = REPORT_ID_KEYBOARD;
    pkt.length   = 8;
    memcpy(pkt.payload, data, 8);
    xQueueSendFromISR(hidPacketQueue, &pkt, nullptr);
    return;
  }

  uint8_t reportType = data[0];
  if (reportType == 0x02 && len >= 7) {
    uint8_t buttons = data[1] & 0x1F;
    int16_t rawDx = static_cast<int16_t>(data[2] | ((data[3] & 0x0F) << 8));
    if (rawDx & 0x0800) rawDx |= 0xF000;
    int16_t rawDy = static_cast<int16_t>((data[3] >> 4) | (data[4] << 4));
    if (rawDy & 0x0800) rawDy |= 0xF000;
    int8_t rawWheel = static_cast<int8_t>(data[5]);

    pkt.reportId   = REPORT_ID_MOUSE;
    pkt.length     = 4;
    pkt.payload[0] = buttons;
    pkt.payload[1] = static_cast<uint8_t>(clampHidAxis(rawDx * TRACKPAD_SPEED_SCALE));
    pkt.payload[2] = static_cast<uint8_t>(clampHidAxis(rawDy * TRACKPAD_SPEED_SCALE));
    pkt.payload[3] = static_cast<uint8_t>(clampHidAxis(rawWheel * TRACKPAD_SCROLL_SCALE));
    xQueueSendFromISR(hidPacketQueue, &pkt, nullptr);
  } else if (reportType == 0x03 && len >= 3) {
    pkt.reportId   = REPORT_ID_CONSUMER;
    pkt.length     = 2;
    pkt.payload[0] = data[1];
    pkt.payload[1] = data[2];
    xQueueSendFromISR(hidPacketQueue, &pkt, nullptr);
  }
}

void usbHostPollerTaskCore1(void* pvParameters) {
  usb_host_config_t hostConfig = { .skip_phy_setup = false, .intr_flags = ESP_INTR_FLAG_LEVEL1 };
  ESP_ERROR_CHECK(usb_host_install(&hostConfig));
  while (true) {
    uint32_t eventFlags;
    usb_host_lib_handle_events(portMAX_DELAY, &eventFlags);
  }
}

void initBleCompositeHid() {
  BLEDevice::init(BLE_DEVICE_NAME);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV,     BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN,    BLE_TX_POWER_LEVEL);

  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new S3BridgeServerCallbacks());

  hidDevice = new BLEHIDDevice(bleServer);
  inputKeyboard = hidDevice->inputReport(REPORT_ID_KEYBOARD);
  inputMouse    = hidDevice->inputReport(REPORT_ID_MOUSE);
  inputConsumer = hidDevice->inputReport(REPORT_ID_CONSUMER);

  hidDevice->manufacturer()->setValue("Logitech Bridge");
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
#if !BLE_ONLY_WHEN_KBD_ACTIVE
  pAdv->start();
  bleAdvertising = true;
#endif
}

void setup() {
  pinMode(ONBOARD_BOOT_BTN_GPIO, INPUT_PULLUP);
  setStatusLed(RGB_MAX_BRIGHTNESS, 14, 0);
  hidPacketQueue = xQueueCreate(32, sizeof(HidBridgePacket));
  initBleCompositeHid();
  updateStatusLedForLink();
  xTaskCreatePinnedToCore(usbHostPollerTaskCore1, "UnifyingUSBCore1", 4096, nullptr, 20, nullptr, 1);
}

void loop() {
#if BLE_ONLY_WHEN_KBD_ACTIVE
  static bool lastBtn = HIGH;
  bool btn = digitalRead(ONBOARD_BOOT_BTN_GPIO);
  if (lastBtn == HIGH && btn == LOW) {
    if (bleConnected || bleAdvertising || kbdLinkActive) {
      kbdLinkActive = false;
      bleWakeRequested = false;
      if (bleAdvertising) { BLEDevice::getAdvertising()->stop(); bleAdvertising = false; }
      if (bleConnected && bleServer) bleServer->disconnect(bleConnId);
      updateStatusLedForLink();
    } else {
      lastKbdRxMs = millis();
      kbdLinkActive = true;
      bleWakeRequested = true;
    }
  }
  lastBtn = btn;

  if (bleWakeRequested) {
    bleWakeRequested = false;
    if (!bleConnected && !bleAdvertising) {
      BLEDevice::getAdvertising()->start();
      bleAdvertising = true;
      updateStatusLedForLink();
    }
  }
  if (kbdLinkActive && (millis() - lastKbdRxMs >= KBD_IDLE_DISCONNECT_MS)) {
    kbdLinkActive = false;
    if (bleAdvertising) { BLEDevice::getAdvertising()->stop(); bleAdvertising = false; }
    if (bleConnected && bleServer) bleServer->disconnect(bleConnId);
    updateStatusLedForLink();
  }
#endif

  HidBridgePacket pkt;
  if (xQueueReceive(hidPacketQueue, &pkt, pdMS_TO_TICKS(5)) == pdTRUE && bleConnected) {
    setStatusLed(0, RGB_MAX_BRIGHTNESS, RGB_MAX_BRIGHTNESS);
    if (pkt.reportId == REPORT_ID_KEYBOARD && inputKeyboard) {
      inputKeyboard->setValue(pkt.payload, pkt.length); inputKeyboard->notify();
    } else if (pkt.reportId == REPORT_ID_MOUSE && inputMouse) {
      inputMouse->setValue(pkt.payload, pkt.length); inputMouse->notify();
    } else if (pkt.reportId == REPORT_ID_CONSUMER && inputConsumer) {
      inputConsumer->setValue(pkt.payload, pkt.length); inputConsumer->notify();
    }
    updateStatusLedForLink();
  }
}
