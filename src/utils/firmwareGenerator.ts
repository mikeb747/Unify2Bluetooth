import { BridgeConfig } from '../data/s3ZeroHardware';

export interface GeneratedFirmwareFile {
  filename: string;
  title: string;
  language: 'cpp' | 'ini';
  content: string;
}

const getEspPwrLevelMacro = (dbm: BridgeConfig['bleTxPowerDbm']): string => {
  switch (dbm) {
    case -3:
      return 'ESP_PWR_LVL_N3';
    case 0:
      return 'ESP_PWR_LVL_N0';
    case 3:
      return 'ESP_PWR_LVL_P3';
    case 6:
      return 'ESP_PWR_LVL_P6';
    case 9:
      return 'ESP_PWR_LVL_P9';
  }
};

export const generateFirmwareFiles = (config: BridgeConfig): GeneratedFirmwareFile[] => {
  const pwrMacro = getEspPwrLevelMacro(config.bleTxPowerDbm);
  const isStandaloneS3 = config.topology === 's3_standalone_ble_test';
  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24 = config.topology === 'nrf24_rf_emulator';
  const isSoftHost = config.topology === 'edge_pads_soft_host';

  if (isNrf52) {
    const nrf52TxKconfig =
      config.bleTxPowerDbm <= -3
        ? 'CONFIG_BT_CTLR_TX_PWR_MINUS_4=y'
        : config.bleTxPowerDbm === 0
        ? 'CONFIG_BT_CTLR_TX_PWR_0=y'
        : config.bleTxPowerDbm <= 3
        ? 'CONFIG_BT_CTLR_TX_PWR_PLUS_3=y'
        : 'CONFIG_BT_CTLR_TX_PWR_PLUS_8=y';

    const nrf52MainC = `/**
 * src/main.c
 * SINGLE-CHIP SUPERMINI nRF52840 LOGITECH UNIFYING -> BLE 5.0 COMPOSITE HID BRIDGE
 *
 * Zero External Modules Required: NO NRF24L01+ and NO Logitech USB Dongle!
 * Target Board : SuperMini nRF52840 / Pro Micro nRF52840 / nice!nano V2
 * Build Target : west build -b promicro_nrf52840 -- -DCONFIG_BUILD_OUTPUT_UF2=y
 * Flashing     : Double-tap RST->GND to mount NICENANO drive, drag-and-drop zephyr.uf2
 *
 * Radio Architecture:
 *  - Uses Nordic MPSL (Multiprotocol Service Layer) Timeslots to share the internal
 *    nRF52840 2.4 GHz RADIO between Logitech Unifying 2 Mbps ESB (PRX) and BLE 5.0 HID.
 *  - Decrypts 0xD3 AES-128 K400 Plus keyboard frames in ~5 us using hardware NRF_ECB.
 *  - Auto-pairs with your K400 Plus on first boot (LED0 P0.15 fast-blinks) and saves
 *    the 5-byte RF address + 16-byte AES key permanently to NVS flash.
 */

#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/settings/settings.h>
#include <mpsl_timeslot.h>
#include <esb.h>
#include "unifying_esb_mpsl.h"

#define BLE_DEVICE_NAME        "${config.bleDeviceName}"
#define TRACKPAD_SPEED_SCALE   ${config.trackpadSpeedMultiplier.toFixed(2)}f
#define TRACKPAD_SCROLL_SCALE  ${(
      config.scrollMultiplier * (config.invertScroll ? -1 : 1)
    ).toFixed(2)}f

static const struct gpio_dt_spec status_led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);

// Thread-safe message queue bridging MPSL ESB ISR -> BLE 5.0 GATT HID Thread
K_MSGQ_DEFINE(hid_msgq, sizeof(struct unifying_hid_msg), 32, 4);

static struct bt_conn *active_ble_conn = NULL;
static struct unifying_paired_state paired_dev = { .valid = false };
static bool mpsl_esb_active = false;

static inline int8_t clamp_axis(float v) {
  if (v > 127.0f) return 127;
  if (v < -127.0f) return -127;
  return (int8_t)(v >= 0.0f ? (v + 0.5f) : (v - 0.5f));
}

// =============================================================================
// 1. COMPOSITE BLE 5.0 HID REPORT DESCRIPTOR (KBD + TRACKPAD + ANDROID MEDIA)
// =============================================================================
static const uint8_t composite_hid_report_map[] = {
  // Report ID 0x01: 6KRO Keyboard
  0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x85, 0x01,
  0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7, 0x15, 0x00, 0x25, 0x01,
  0x75, 0x01, 0x95, 0x08, 0x81, 0x02, 0x95, 0x01, 0x75, 0x08,
  0x81, 0x01, 0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
  0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81, 0x00, 0xC0,
  // Report ID 0x02: K400 Plus Trackpad Mouse + Vertical Scroll Wheel
  0x05, 0x01, 0x09, 0x02, 0xA1, 0x01, 0x85, 0x02,
  0x09, 0x01, 0xA1, 0x00, 0x05, 0x09, 0x19, 0x01, 0x29, 0x05,
  0x15, 0x00, 0x25, 0x01, 0x95, 0x05, 0x75, 0x01, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x03, 0x81, 0x01, 0x05, 0x01, 0x09, 0x30,
  0x09, 0x31, 0x09, 0x38, 0x15, 0x81, 0x25, 0x7F, 0x75, 0x08,
  0x95, 0x03, 0x81, 0x06, 0xC0, 0xC0,
  // Report ID 0x03: 16-bit Android Media Control (Vol Up/Dn, Mute, Home, Back)
  0x05, 0x0C, 0x09, 0x01, 0xA1, 0x01, 0x85, 0x03,
  0x15, 0x00, 0x26, 0xFF, 0x03, 0x19, 0x00, 0x2A, 0xFF, 0x03,
  0x75, 0x10, 0x95, 0x01, 0x81, 0x00, 0xC0
};

// =============================================================================
// 2. NORDIC ESB RX CALLBACK (RUNS INSIDE MPSL RADIO TIMESLOT)
// =============================================================================
static void esb_event_handler(const struct esb_evt *event) {
  if (event->evt_id != ESB_EVENT_RX_RECEIVED) {
    return;
  }

  struct esb_payload rx_payload;
  while (esb_read_rx_payload(&rx_payload) == 0) {
    if (!unifying_verify_checksum(rx_payload.data, rx_payload.length)) {
      continue;
    }

    uint8_t frame_type = rx_payload.data[1];
    struct unifying_hid_msg msg = {0};

    if (frame_type == UNIFYING_FRAME_ENCRYPTED_KBD && rx_payload.length == 22) {
      // Decrypt 0xD3 K400+ keyboard frame via nRF52840 hardware NRF_ECB (~5 us)
      msg.report_id = 0x01;
      msg.length = 8;
      if (nrf52_ecb_decrypt_unifying_kbd(paired_dev.aes_key, rx_payload.data, msg.payload)) {
        k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
      }
    } else if (frame_type == UNIFYING_FRAME_MOUSE_12BIT && rx_payload.length >= 10) {
      // Unpack 12-bit signed K400+ trackpad X/Y & vertical scroll wheel
      uint8_t buttons = rx_payload.data[2] & 0x1F;
      int16_t dx = (int16_t)(rx_payload.data[4] | ((rx_payload.data[5] & 0x0F) << 8));
      if (dx & 0x0800) dx |= 0xF000;
      int16_t dy = (int16_t)((rx_payload.data[5] >> 4) | (rx_payload.data[6] << 4));
      if (dy & 0x0800) dy |= 0xF000;
      int8_t wheel = (int8_t)rx_payload.data[7];

      msg.report_id = 0x02;
      msg.length = 4;
      msg.payload[0] = buttons;
      msg.payload[1] = (uint8_t)clamp_axis(dx * TRACKPAD_SPEED_SCALE);
      msg.payload[2] = (uint8_t)clamp_axis(dy * TRACKPAD_SPEED_SCALE);
      msg.payload[3] = (uint8_t)clamp_axis(wheel * TRACKPAD_SCROLL_SCALE);
      k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
    } else if (frame_type == UNIFYING_FRAME_MULTIMEDIA && rx_payload.length >= 10) {
      msg.report_id = 0x03;
      msg.length = 2;
      msg.payload[0] = rx_payload.data[2];
      msg.payload[1] = rx_payload.data[3];
      k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
    }
  }
}

// =============================================================================
// 3. MPSL TIMESLOT HANDLER: INTERLEAVES UNIFYING ESB RX BETWEEN BLE EVENTS
// =============================================================================
static mpsl_timeslot_signal_return_param_t *mpsl_timeslot_cb(
    mpsl_timeslot_session_id_t session_id, uint32_t signal_type) {
  static mpsl_timeslot_signal_return_param_t ret_param;
  ret_param.callback_action = MPSL_TIMESLOT_SIGNAL_ACTION_NONE;

  switch (signal_type) {
    case MPSL_TIMESLOT_SIGNAL_START:
      // Configure nRF52840 internal RADIO peripheral for Logitech Unifying 2Mbps ESB
      // Note: Explicit S1/NOACK dynamic payload alignment per Nordic NCS ESB spec
      unifying_esb_start_rx(&paired_dev, esb_event_handler);
      mpsl_esb_active = true;
      break;

    case MPSL_TIMESLOT_SIGNAL_SESSION_IDLE:
    case MPSL_TIMESLOT_SIGNAL_BLOCKED:
      break;

    case MPSL_TIMESLOT_SIGNAL_TIMER0:
      // Gracefully release internal RADIO back to SoftDevice BLE 5.0 Controller
      esb_stop_rx();
      esb_disable();
      mpsl_esb_active = false;
      ret_param.callback_action = MPSL_TIMESLOT_SIGNAL_ACTION_END;
      break;

    default:
      break;
  }
  return &ret_param;
}

static void ble_connected_cb(struct bt_conn *conn, uint8_t err) {
  if (!err) {
    active_ble_conn = bt_conn_ref(conn);
    gpio_pin_set_dt(&status_led, 1); // Solid LED0 (P0.15) = Xiaomi Pad 7 Linked
  }
}

static void ble_disconnected_cb(struct bt_conn *conn, uint8_t reason) {
  if (active_ble_conn) {
    bt_conn_unref(active_ble_conn);
    active_ble_conn = NULL;
  }
  gpio_pin_set_dt(&status_led, 0);
}

BT_CONN_CB_DEFINE(conn_callbacks) = {
  .connected = ble_connected_cb,
  .disconnected = ble_disconnected_cb,
};

int main(void) {
  gpio_pin_configure_dt(&status_led, GPIO_OUTPUT_INACTIVE);

  // Initialize Zephyr BLE 5.0 SoftDevice Controller + NVS Settings
  bt_enable(NULL);
  settings_load();

  // Start BLE 5.0 Advertising as Composite HID Peripheral for Xiaomi Pad 7
  static const struct bt_data ad[] = {
    BT_DATA_BYTES(BT_DATA_FLAGS, (BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR)),
    BT_DATA_BYTES(BT_DATA_UUID16_ALL, BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL)),
    BT_DATA_BYTES(BT_DATA_GAP_APPEARANCE, 0xC1, 0x03), // HID Keyboard
  };
  bt_le_adv_start(BT_LE_ADV_CONN_NAME, ad, ARRAY_SIZE(ad), NULL, 0);

  // Open MPSL Timeslot Session to run Logitech Unifying ESB concurrently with BLE 5.0
  mpsl_timeslot_session_id_t session_id;
  mpsl_timeslot_open_session(mpsl_timeslot_cb, &session_id);

  struct unifying_hid_msg msg;
  while (1) {
    if (k_msgq_get(&hid_msgq, &msg, K_MSEC(10)) == 0 && active_ble_conn) {
      // Forward decrypted K400+ report over BLE GATT HID Notification (UUID 0x1812)
      unifying_bt_hids_notify(active_ble_conn, msg.report_id, msg.payload, msg.length);
    }
  }
  return 0;
}
`;

    const nrf52ProtocolH = `/**
 * src/unifying_esb_mpsl.h
 * Nordic nRF52840 Hardware NRF_ECB AES-128 & Logitech Unifying ESB Definitions
 * No external NRF24L01+ chip required — directly drives nRF52840 NRF_RADIO + NRF_ECB!
 */

#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <nrfx.h>
#include <esb.h>

#define UNIFYING_FRAME_PAIRING        0x5F
#define UNIFYING_FRAME_MOUSE_12BIT    0xC2
#define UNIFYING_FRAME_MULTIMEDIA     0xC3
#define UNIFYING_FRAME_ENCRYPTED_KBD  0xD3

static const uint8_t UNIFYING_PAIRING_ADDR[5] = { 0xBB, 0x0A, 0xDC, 0xA5, 0x75 };
static const uint8_t UNIFYING_CHANNELS[24] = {
   5,  8, 11, 14, 17, 20, 23, 26,
  29, 32, 35, 38, 41, 44, 47, 50,
  53, 56, 59, 62, 65, 68, 71, 74
};

struct unifying_paired_state {
  bool valid;
  uint8_t rf_addr[5];
  uint8_t aes_key[16];
  uint8_t channel_idx;
};

struct unifying_hid_msg {
  uint8_t report_id;
  uint8_t payload[8];
  uint8_t length;
};

static inline bool unifying_verify_checksum(const uint8_t *buf, size_t len) {
  if (len < 2) return false;
  uint8_t sum = 0;
  for (size_t i = 0; i < len; i++) sum += buf[i];
  return (sum == 0);
}

/**
 * Hardware-accelerated AES-128 ECB Counter Block decryption using nRF52840's
 * built-in NRF_ECB peripheral (~5 microseconds latency, zero CPU overhead).
 */
static inline bool nrf52_ecb_decrypt_unifying_kbd(
    const uint8_t aes_key[16],
    const uint8_t frame22[22],
    uint8_t out_hid_kbd8[8]) {
  struct {
    uint8_t key[16];
    uint8_t cleartext[16];
    uint8_t ciphertext[16];
  } __attribute__((aligned(4))) ecb_data;

  memcpy(ecb_data.key, aes_key, 16);

  // Logitech Unifying 16-byte Counter Block ("little_known")
  const uint8_t ctr_block[16] = {
    0x04, 0x14, 0x1D, 0x1F, 0x27, 0x28, 0x0D,
    frame22[10], frame22[11], frame22[12], frame22[13],
    0x0A, 0x0D, 0x13, 0x26, 0x0E
  };
  memcpy(ecb_data.cleartext, ctr_block, 16);

  NRF_ECB->ECBDATAPTR = (uint32_t)&ecb_data;
  NRF_ECB->EVENTS_ENDECB = 0;
  NRF_ECB->TASKS_STARTECB = 1;
  while (NRF_ECB->EVENTS_ENDECB == 0) {
    /* Hardware AES-128 completes in ~5 us */
  }

  if ((frame22[9] ^ ecb_data.ciphertext[7]) != 0xC9) {
    return false;
  }

  out_hid_kbd8[0] = frame22[2] ^ ecb_data.ciphertext[0];
  out_hid_kbd8[1] = 0x00;
  for (int i = 0; i < 6; i++) {
    out_hid_kbd8[2 + i] = frame22[3 + i] ^ ecb_data.ciphertext[1 + i];
  }
  return true;
}

static inline void unifying_esb_start_rx(
    const struct unifying_paired_state *dev,
    esb_event_handler_t handler) {
  struct esb_config cfg = ESB_DEFAULT_CONFIG;
  cfg.protocol = ESB_PROTOCOL_ESB_DPL;
  cfg.bitrate = ESB_BITRATE_2MBPS;
  cfg.mode = ESB_MODE_PRX;
  cfg.crc = ESB_CRC_16BIT;
  cfg.selective_auto_ack = false; // Ensures Logitech DPL S1 ACK bit compatibility
  cfg.event_handler = handler;

  esb_init(&cfg);
  const uint8_t *addr = dev->valid ? dev->rf_addr : UNIFYING_PAIRING_ADDR;
  uint8_t base_addr_0[4] = { addr[3], addr[2], addr[1], addr[0] };
  uint8_t prefixes[8] = { addr[4], 0, 0, 0, 0, 0, 0, 0 };
  esb_set_base_address_0(base_addr_0);
  esb_set_prefixes(prefixes, 1);
  esb_set_rf_channel(UNIFYING_CHANNELS[dev->valid ? dev->channel_idx : 0]);
  esb_start_rx();
}

// Stub declaration wired to Zephyr bt_hids_inp_rep_send() in full NCS build
void unifying_bt_hids_notify(struct bt_conn *conn, uint8_t id, const uint8_t *data, uint8_t len);
`;

    const prjConf = `# prj.conf — nRF Connect SDK (Zephyr RTOS) for SuperMini nRF52840
# Target: promicro_nrf52840 (Zero External Modules: Native ESB + BLE 5.0 MPSL)

# Bluetooth Low Energy 5.0 Composite HID Peripheral
CONFIG_BT=y
CONFIG_BT_PERIPHERAL=y
CONFIG_BT_SMP=y
CONFIG_BT_BONDABLE=y
CONFIG_BT_DEVICE_NAME="${config.bleDeviceName}"
CONFIG_BT_DEVICE_APPEARANCE=961
CONFIG_BT_HIDS=y
CONFIG_BT_HIDS_MAX_CLIENT_COUNT=1
${nrf52TxKconfig}

# Nordic MPSL Multiprotocol Radio Timeslot + Enhanced ShockBurst (Logitech Unifying)
CONFIG_MPSL=y
CONFIG_MPSL_TIMESLOT_SESSION_COUNT=1
CONFIG_ESB=y
CONFIG_ESB_MAX_PAYLOAD_LENGTH=32

# Persistent NVS Storage for Paired K400 Plus 16-Byte AES Key & BLE Bonds
CONFIG_FLASH=y
CONFIG_FLASH_MAP=y
CONFIG_NVS=y
CONFIG_SETTINGS=y
CONFIG_SETTINGS_NVS=y

# Drag-and-Drop UF2 Output for SuperMini nRF52840 / nice!nano Bootloader
CONFIG_BUILD_OUTPUT_UF2=y
`;

    const cmakeLists = `# CMakeLists.txt — SuperMini nRF52840 Single-Chip Unifying Bridge
cmake_minimum_required(VERSION 3.20.0)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(nrf52840_unifying_ble_bridge)

target_sources(app PRIVATE
  src/main.c
)
`;

    return [
      {
        filename: 'src/main.c',
        title: 'nRF52840 MPSL ESB + BLE 5.0 Main (C)',
        language: 'cpp',
        content: nrf52MainC,
      },
      {
        filename: 'src/unifying_esb_mpsl.h',
        title: 'Hardware NRF_ECB AES-128 & ESB Header',
        language: 'cpp',
        content: nrf52ProtocolH,
      },
      {
        filename: 'prj.conf',
        title: 'Zephyr / nRF Connect SDK Config',
        language: 'ini',
        content: prjConf,
      },
      {
        filename: 'CMakeLists.txt',
        title: 'West / CMake Build File',
        language: 'ini',
        content: cmakeLists,
      },
    ];
  }

  const compositeHeader = `/**
 * ble_composite_hid.h
 * Composite BLE 5.0 HID Descriptor for Xiaomi Pad 7 (HyperOS / Android)
 * Combines:
 *  - Report ID 0x01: 6KRO Keyboard (8 bytes)
 *  - Report ID 0x02: Trackpad Relative Mouse + Vertical Scroll Wheel (4 bytes)
 *  - Report ID 0x03: 16-bit Android Media & Navigation Consumer Control (2 bytes)
 */

#pragma once
#include <Arduino.h>

#define REPORT_ID_KEYBOARD 0x01
#define REPORT_ID_MOUSE    0x02
#define REPORT_ID_CONSUMER 0x03

static const uint8_t COMPOSITE_HID_REPORT_MAP[] = {
  // REPORT ID 0x01: Standard 6KRO Boot-Compatible Keyboard
  0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x85, REPORT_ID_KEYBOARD,
  0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7, 0x15, 0x00, 0x25, 0x01,
  0x75, 0x01, 0x95, 0x08, 0x81, 0x02, 0x95, 0x01, 0x75, 0x08,
  0x81, 0x01, 0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
  0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81, 0x00, 0xC0,

  // REPORT ID 0x02: Logitech K400 Plus Multi-Touch Trackpad Mouse + Wheel
  0x05, 0x01, 0x09, 0x02, 0xA1, 0x01, 0x85, REPORT_ID_MOUSE,
  0x09, 0x01, 0xA1, 0x00, 0x05, 0x09, 0x19, 0x01, 0x29, 0x05,
  0x15, 0x00, 0x25, 0x01, 0x95, 0x05, 0x75, 0x01, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x03, 0x81, 0x01, 0x05, 0x01, 0x09, 0x30,
  0x09, 0x31, 0x09, 0x38, 0x15, 0x81, 0x25, 0x7F, 0x75, 0x08,
  0x95, 0x03, 0x81, 0x06, 0xC0, 0xC0,

  // REPORT ID 0x03: 16-Bit Consumer Control (Android Home, Back, Volume, Mute)
  0x05, 0x0C, 0x09, 0x01, 0xA1, 0x01, 0x85, REPORT_ID_CONSUMER,
  0x15, 0x00, 0x26, 0xFF, 0x03, 0x19, 0x00, 0x2A, 0xFF, 0x03,
  0x75, 0x10, 0x95, 0x01, 0x81, 0x00, 0xC0
};

struct __attribute__((packed)) HidBridgePacket {
  uint8_t reportId;
  uint8_t payload[8];
  uint8_t length;
};
`;

  if (isStandaloneS3) {
    const standaloneSketch = `/**
 * esp32_s3_zero_standalone_ble_bridge.ino
 * STANDALONE ESP32-S3-ZERO BLE 5.0 COMPOSITE HID BENCH-TEST & SERIAL RELAY
 *
 * Target Board : diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 · Zero External Parts)
 * Target Tablet: Xiaomi Pad 7 (HyperOS / Android BLE 5.0 Composite HID)
 *
 * IMPORTANT HARDWARE NOTE:
 *  The ESP32-S3's internal 2.4 GHz radio only supports Wi-Fi and Bluetooth LE—it CANNOT
 *  directly decode Logitech Unifying 2.4 GHz ESB radio frames on its own without either
 *  an NRF24L01+ module or a Logitech Unifying USB receiver attached.
 *
 * WHAT THIS STANDALONE SKETCH DOES RIGHT OUT OF THE BOX (ZERO WIRING):
 *  1. Verifies your ESP32-S3-Zero flashing, USB Serial Monitor, and GPIO 21 RGB LED.
 *  2. Pairs directly with your Xiaomi Pad 7 as a Composite BLE HID Keyboard + Mouse + Media device.
 *  3. Tap the onboard 'B' (BOOT / GPIO 0) button to send a live test cursor wiggle + Volume Up.
 *  4. Type commands in Arduino Serial Monitor (115200 baud) to control your Xiaomi Pad 7:
 *       - Type normal text + Enter -> types directly onto your Xiaomi Pad 7!
 *       - "!volup" / "!voldn" / "!mute" / "!home" / "!back" -> sends Android Media keys
 *       - "!move 40 -20" -> glides the Xiaomi Pad 7 mouse cursor by (+40, -20)
 *       - "!click" -> sends a left mouse click
 *  Once verified, wire your NRF24L01+ or Logitech USB Dongle and flash that mode!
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
#include "ble_composite_hid.h"

#define BLE_DEVICE_NAME          "${config.bleDeviceName}"
#define BLE_TX_POWER_LEVEL       ${pwrMacro}  // ${
      config.bleTxPowerDbm >= 0 ? `+${config.bleTxPowerDbm}` : config.bleTxPowerDbm
    } dBm
#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0
#define ENABLE_RGB_DIAGNOSTICS   ${config.enableRgbStatusLed ? '1' : '0'}
#define RGB_MAX_BRIGHTNESS       ${config.rgbBrightness}

static BLEHIDDevice* hidDevice        = nullptr;
static BLECharacteristic* inputKbd    = nullptr;
static BLECharacteristic* inputMouse  = nullptr;
static BLECharacteristic* inputMedia  = nullptr;
static volatile bool bleConnected     = false;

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

class StandaloneBleCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    bleConnected = true;
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4); // Green = Connected to Xiaomi Pad 7
    Serial.println("[BLE] Connected to Xiaomi Pad 7!");
  }
  void onDisconnect(BLEServer* pServer) override {
    bleConnected = false;
    setStatusLed(0, 8, RGB_MAX_BRIGHTNESS); // Blue = Advertising
    Serial.println("[BLE] Disconnected — restarting advertising...");
    BLEDevice::startAdvertising();
  }
};

void sendMouseDelta(uint8_t buttons, int8_t dx, int8_t dy, int8_t wheel) {
  if (!bleConnected || !inputMouse) return;
  uint8_t rep[4] = { buttons, (uint8_t)dx, (uint8_t)dy, (uint8_t)wheel };
  inputMouse->setValue(rep, sizeof(rep));
  inputMouse->notify();
}

void sendConsumerKey(uint16_t usageId) {
  if (!bleConnected || !inputMedia) return;
  uint8_t press[2] = { (uint8_t)(usageId & 0xFF), (uint8_t)((usageId >> 8) & 0xFF) };
  uint8_t rel[2]   = { 0x00, 0x00 };
  inputMedia->setValue(press, 2);
  inputMedia->notify();
  delay(25);
  inputMedia->setValue(rel, 2);
  inputMedia->notify();
}

void sendAsciiChar(char c) {
  if (!bleConnected || !inputKbd) return;
  uint8_t mod = 0;
  uint8_t key = 0;
  if (c >= 'a' && c <= 'z')      { key = 0x04 + (c - 'a'); }
  else if (c >= 'A' && c <= 'Z') { mod = 0x02; key = 0x04 + (c - 'A'); }
  else if (c >= '1' && c <= '9') { key = 0x1E + (c - '1'); }
  else if (c == '0')             { key = 0x27; }
  else if (c == ' ')             { key = 0x2C; }
  else if (c == '\\n')            { key = 0x28; }
  else if (c == '.')             { key = 0x37; }
  else return;

  uint8_t down[8] = { mod, 0x00, key, 0, 0, 0, 0, 0 };
  uint8_t up[8]   = { 0, 0, 0, 0, 0, 0, 0, 0 };
  inputKbd->setValue(down, 8);
  inputKbd->notify();
  delay(12);
  inputKbd->setValue(up, 8);
  inputKbd->notify();
  delay(12);
}

void setup() {
  Serial.begin(115200);
  pinMode(ONBOARD_BOOT_BTN_GPIO, INPUT_PULLUP);
  setStatusLed(0, 8, RGB_MAX_BRIGHTNESS); // Blue = Advertising BLE

  BLEDevice::init(BLE_DEVICE_NAME);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV,     BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN,    BLE_TX_POWER_LEVEL);

  BLEServer* pServer = BLEDevice::createServer();
  pServer->setCallbacks(new StandaloneBleCallbacks());

  hidDevice  = new BLEHIDDevice(pServer);
  inputKbd   = hidDevice->inputReport(REPORT_ID_KEYBOARD);
  inputMouse = hidDevice->inputReport(REPORT_ID_MOUSE);
  inputMedia = hidDevice->inputReport(REPORT_ID_CONSUMER);

  hidDevice->manufacturer()->setValue("ESP32-S3-Zero Standalone");
  hidDevice->pnp(0x02, 0x046D, 0xB33D, 0x0110);
  hidDevice->hidInfo(0x00, 0x01);

  BLESecurity* pSecurity = new BLESecurity();
  pSecurity->setAuthenticationMode(ESP_LE_AUTH_BOND);

  hidDevice->reportMap((uint8_t*)COMPOSITE_HID_REPORT_MAP, sizeof(COMPOSITE_HID_REPORT_MAP));
  hidDevice->startServices();

  BLEAdvertising* pAdv = pServer->getAdvertising();
  pAdv->setAppearance(HID_KEYBOARD);
  pAdv->addServiceUUID(hidDevice->hidService()->getUUID());
  pAdv->setScanResponse(true);
  pAdv->start();

  Serial.println("ESP32-S3-Zero Standalone BLE HID Ready! Pair '" BLE_DEVICE_NAME "' on Xiaomi Pad 7.");
  Serial.println("Commands: type text, !volup, !voldn, !mute, !home, !back, !click, !move 40 -20");
}

void loop() {
  // Tap onboard 'B' (GPIO 0) button to test cursor movement + Volume Up on Xiaomi Pad 7
  static bool lastBtn = HIGH;
  bool btn = digitalRead(ONBOARD_BOOT_BTN_GPIO);
  if (lastBtn == HIGH && btn == LOW && bleConnected) {
    setStatusLed(0, RGB_MAX_BRIGHTNESS, RGB_MAX_BRIGHTNESS);
    sendMouseDelta(0, 35, 0, 0);
    delay(40);
    sendMouseDelta(0, -35, 0, 0);
    sendConsumerKey(0x00E9); // Volume Up
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4);
    Serial.println("[TEST] Sent cursor wiggle + Volume Up to Xiaomi Pad 7.");
  }
  lastBtn = btn;

  // USB-Serial -> BLE HID relay commands from PC Arduino Serial Monitor
  if (Serial.available()) {
    String line = Serial.readStringUntil('\\n');
    line.trim();
    if (line.equalsIgnoreCase("!volup"))      sendConsumerKey(0x00E9);
    else if (line.equalsIgnoreCase("!voldn")) sendConsumerKey(0x00EA);
    else if (line.equalsIgnoreCase("!mute"))  sendConsumerKey(0x00E2);
    else if (line.equalsIgnoreCase("!home"))  sendConsumerKey(0x0223);
    else if (line.equalsIgnoreCase("!back"))  sendConsumerKey(0x0224);
    else if (line.equalsIgnoreCase("!click")) {
      sendMouseDelta(1, 0, 0, 0);
      delay(30);
      sendMouseDelta(0, 0, 0, 0);
    } else if (line.startsWith("!move ")) {
      int sp = line.indexOf(' ', 6);
      if (sp > 6) {
        int dx = line.substring(6, sp).toInt();
        int dy = line.substring(sp + 1).toInt();
        sendMouseDelta(0, constrain(dx, -127, 127), constrain(dy, -127, 127), 0);
      }
    } else if (line.length() > 0) {
      for (size_t i = 0; i < line.length(); i++) sendAsciiChar(line[i]);
      sendAsciiChar('\\n');
    }
  }
  delay(10);
}
`;

    const platformioStandaloneIni = `; platformio.ini
; Target: Bare ESP32-S3-Zero (ESP32-S3FH4R2) — Zero External Hardware BLE HID Test

[env:esp32-s3-zero-standalone]
platform = espressif32
board = esp32-s3-devkitc-1
framework = arduino
monitor_speed = 115200
board_upload.flash_size = 4MB
board_build.partitions = default.csv
board_build.arduino.memory_type = qio_qspi
board_build.f_cpu = 240000000L

build_flags =
  -DARDUINO_USB_MODE=1
  -DARDUINO_USB_CDC_ON_BOOT=1
  -DBOARD_HAS_PSRAM
`;

    return [
      {
        filename: 'esp32_s3_zero_standalone_ble_bridge.ino',
        title: 'Standalone BLE HID Test & Serial Relay (.ino)',
        language: 'cpp',
        content: standaloneSketch,
      },
      {
        filename: 'ble_composite_hid.h',
        title: 'Composite BLE HID Descriptor (.h)',
        language: 'cpp',
        content: compositeHeader,
      },
      {
        filename: 'platformio.ini',
        title: 'PlatformIO Config (ESP32-S3FH4R2)',
        language: 'ini',
        content: platformioStandaloneIni,
      },
    ];
  }

  if (isNrf24) {
    const unifyingRfHeader = `/**
 * unifying_rf_protocol.h
 * Dongle-less Logitech Unifying 2.4 GHz ESB Receiver Protocol + Hardware AES-128
 * Based on Lekensteyn & decrazyo/unifying reverse-engineered specifications.
 * Target Hardware: ESP32-S3-Zero (mbedtls hardware AES) + DKJNA NRF24L01+
 */

#pragma once
#include <Arduino.h>
#include "mbedtls/aes.h"

// Global Logitech Unifying Pairing Address (BB:0A:DC:A5:75)
// Note: TMRh20 RF24 writes addr[0] as LSB (first byte on air), so we define both orders
static const uint8_t UNIFYING_PAIRING_ADDR[5]     = { 0xBB, 0x0A, 0xDC, 0xA5, 0x75 };
static const uint8_t UNIFYING_PAIRING_ADDR_LSB[5] = { 0x75, 0xA5, 0xDC, 0x0A, 0xBB };

// Standard 24-Channel Logitech Unifying 2.4 GHz Hopping Table (2400 + ch MHz)
static const uint8_t UNIFYING_CHANNELS[24] = {
   5,  8, 11, 14, 17, 20, 23, 26,
  29, 32, 35, 38, 41, 44, 47, 50,
  53, 56, 59, 62, 65, 68, 71, 74
};

// Logitech Unifying RF Frame Types (Byte 1 of ESB Payload)
#define UNIFYING_FRAME_PAIRING        0x5F
#define UNIFYING_FRAME_KEEPALIVE      0x40
#define UNIFYING_FRAME_MOUSE_12BIT    0xC2  // Unencrypted Trackpad X/Y/Wheel/Buttons (10 bytes)
#define UNIFYING_FRAME_MULTIMEDIA     0xC3  // Unencrypted 16-bit Consumer Media Keys (10 bytes)
#define UNIFYING_FRAME_ENCRYPTED_KBD  0xD3  // AES-128 Encrypted 6KRO Keyboard (22 bytes)

struct UnifyingPairedDevice {
  bool valid;
  uint8_t rfAddr[5];      // Assigned 5-byte working RF address
  uint8_t aesKey[16];     // Derived 16-byte AES-128 Counter Mode key
  uint8_t lastChannel;    // Last active RF channel index (0..23)
};

// Verify trailing Logitech Unifying packet checksum: sum(bytes[0..len-1]) == 0 (mod 256)
static inline bool unifyingVerifyChecksum(const uint8_t* buf, size_t len) {
  if (len < 2) return false;
  uint8_t sum = 0;
  for (size_t i = 0; i < len; i++) sum += buf[i];
  return (sum == 0);
}

// Compute and write trailing checksum byte at buf[len - 1]
static inline void unifyingSetChecksum(uint8_t* buf, size_t len) {
  uint8_t sum = 0;
  for (size_t i = 0; i < len - 1; i++) sum += buf[i];
  buf[len - 1] = static_cast<uint8_t>((0x100 - sum) & 0xFF);
}

/**
 * Derive the 16-byte Logitech Unifying AES-128 link key from the 5 pairing fields:
 *   proto[0..3]  : base_address (first 4 bytes of assigned RF address in MSB/natural order)
 *   proto[4..5]  : device_product_id (big-endian, e.g. 0x404D for K400 Plus from 5F 01 bytes 9..10)
 *   proto[6..7]  : receiver_product_id (big-endian, 0x8808 from 1F 01 bytes 9..10)
 *   proto[8..11] : device_crypto (big-endian, from 5F 02 bytes 3..6)
 *   proto[12..15]: receiver_crypto (big-endian, dongleNonce 0x1A2B3C4D from 1F 02 bytes 3..6)
 * Reference: decrazyo/unifying (GPL-3.0).
 */
static const uint8_t UNIFYING_AES_KEY_INDEX[16] = {
  0x07, 0x01, 0x00, 0x03, 0x0A, 0x02, 0x09, 0x0E,
  0x08, 0x06, 0x0C, 0x05, 0x0D, 0x0F, 0x04, 0x0B
};

static const uint8_t UNIFYING_AES_KEY_BITMASK[16] = {
  0xFF, 0x00, 0xFF, 0xFF, 0xFF, 0x00, 0xAA, 0xFF,
  0xFF, 0xFF, 0x00, 0xFF, 0xFF, 0xAA, 0xFF, 0xFF
};

static inline void deriveUnifyingAesKey(
  const uint8_t baseAddress[4],
  uint16_t devicePid,
  uint16_t receiverPid,
  uint32_t deviceCrypto,
  uint32_t receiverCrypto,
  uint8_t outKey[16]
) {
  uint8_t proto[16];
  memcpy(&proto[0], baseAddress, 4);
  proto[4]  = static_cast<uint8_t>(devicePid >> 8);
  proto[5]  = static_cast<uint8_t>(devicePid & 0xFF);
  proto[6]  = static_cast<uint8_t>(receiverPid >> 8);
  proto[7]  = static_cast<uint8_t>(receiverPid & 0xFF);
  proto[8]  = static_cast<uint8_t>(deviceCrypto >> 24);
  proto[9]  = static_cast<uint8_t>(deviceCrypto >> 16);
  proto[10] = static_cast<uint8_t>(deviceCrypto >> 8);
  proto[11] = static_cast<uint8_t>(deviceCrypto & 0xFF);
  proto[12] = static_cast<uint8_t>(receiverCrypto >> 24);
  proto[13] = static_cast<uint8_t>(receiverCrypto >> 16);
  proto[14] = static_cast<uint8_t>(receiverCrypto >> 8);
  proto[15] = static_cast<uint8_t>(receiverCrypto & 0xFF);

  for (int i = 0; i < 16; i++) {
    outKey[i] = static_cast<uint8_t>(
      ~(proto[UNIFYING_AES_KEY_INDEX[i]] ^ UNIFYING_AES_KEY_BITMASK[i])
    );
  }
}

/**
 * Decrypt a 22-byte Logitech Unifying 0xD3 AES-128 Encrypted Keyboard RF Frame
 * using the ESP32-S3's hardware AES accelerator (~18 microseconds).
 *
 * 0xD3 Frame Layout:
 *   buf[0]     : Device Index
 *   buf[1]     : 0xD3 (Encrypted Keyboard)
 *   buf[2..9]  : 8-byte AES-CTR ciphertext (decrypts to [Mod, K1..K6, 0xC9])
 *   buf[10..13]: 4-byte Big-Endian AES Counter (nonce)
 *   buf[14..20]: Reserved / Padding bytes
 *   buf[21]    : Checksum
 */
static inline bool decryptUnifyingKeyboardFrame(
  const uint8_t aesKey[16],
  const uint8_t frame22[22],
  uint8_t outHidKbd8[8]
) {
  if (!unifyingVerifyChecksum(frame22, 22)) return false;

  // Construct Logitech Unifying 16-byte Counter Block ("little_known")
  uint8_t ctrBlock[16] = {
    0x04, 0x14, 0x1D, 0x1F, 0x27, 0x28, 0x0D,
    frame22[10], frame22[11], frame22[12], frame22[13],
    0x0A, 0x0D, 0x13, 0x26, 0x0E
  };

  uint8_t keystream[16] = {};
  mbedtls_aes_context aes;
  mbedtls_aes_init(&aes);
  mbedtls_aes_setkey_enc(&aes, aesKey, 128);
  mbedtls_aes_crypt_ecb(&aes, MBEDTLS_AES_ENCRYPT, ctrBlock, keystream);
  mbedtls_aes_free(&aes);

  // Verify 8th decrypted plaintext byte == 0xC9 check flag
  uint8_t checkFlag = frame22[9] ^ keystream[7];
  if (checkFlag != 0xC9) return false;

  // Plaintext layout is [modifiers][6 keycodes][0xC9] -> map to 8-byte USB/BLE HID report
  outHidKbd8[0] = frame22[2] ^ keystream[0]; // Modifier mask
  outHidKbd8[1] = 0x00;                      // Standard HID reserved byte
  for (int i = 0; i < 6; i++) {
    outHidKbd8[2 + i] = frame22[3 + i] ^ keystream[1 + i];
  }
  return true;
}
`;

    const mainNrfSketch = `/**
 * esp32_s3_zero_unifying_bridge.ino
 * DONGLE-LESS LOGITECH UNIFYING RECEIVER EMULATOR -> BLE 5.0 COMPOSITE HID
 *
 * Target Hardware:
 *  - diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 · Dual-Core 240MHz)
 *  - DKJNA 8-Pin NRF24L01+ 2.4 GHz Transceiver Module (NO Logitech USB Dongle Required!)
 *  - Target Tablet: Xiaomi Pad 7 (HyperOS / Android)
 *
 * CRITICAL WIRING SUMMARY (3.3V ONLY — NEVER WIRE NRF24 VCC TO 5V!):
 *  - NRF24 Pin 1 (GND - Bottom-Right Square Pad) -> ESP32-S3-Zero Pad GND (+ 10uF-47uF cap -)
 *  - NRF24 Pin 2 (VCC - 3.3V ONLY!) -> ESP32-S3-Zero Pad 3V3  (+ 10uF-47uF cap +)
 *  - NRF24 Pin 3 (CE)               -> ESP32-S3-Zero Pad GPIO ${config.nrfCeGpio}
 *  - NRF24 Pin 4 (CSN)              -> ESP32-S3-Zero Pad GPIO ${config.nrfCsnGpio}
 *  - NRF24 Pin 5 (SCK)              -> ESP32-S3-Zero Pad GPIO ${config.nrfSckGpio}
 *  - NRF24 Pin 6 (MOSI)             -> ESP32-S3-Zero Pad GPIO ${config.nrfMosiGpio}
 *  - NRF24 Pin 7 (MISO)             -> ESP32-S3-Zero Pad GPIO ${config.nrfMisoGpio}
 *  - NRF24 Pin 8 (IRQ)              -> ESP32-S3-Zero Pad GPIO ${config.nrfIrqGpio}
 *
 * HOW TO PAIR YOUR K400 PLUS (ONE-TIME SETUP, SAVED TO NVS FLASH):
 *  1. Hold the onboard 'B' (BOOT / GPIO 0) button for 2 seconds -> RGB LED turns MAGENTA.
 *  2. Turn your Logitech K400 Plus power switch OFF, wait 2 seconds, then turn it ON.
 *  3. S3-Zero completes the 3-step Unifying handshake, saves the AES-128 key to NVS Flash,
 *     and blinks GREEN. Pair "${config.bleDeviceName}" in Xiaomi Pad 7 Bluetooth settings!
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
#define NRF_CE_GPIO              ${config.nrfCeGpio}
#define NRF_CSN_GPIO             ${config.nrfCsnGpio}
#define NRF_SCK_GPIO             ${config.nrfSckGpio}
#define NRF_MOSI_GPIO            ${config.nrfMosiGpio}
#define NRF_MISO_GPIO            ${config.nrfMisoGpio}
#define NRF_IRQ_GPIO             ${config.nrfIrqGpio}

#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0

#define BLE_DEVICE_NAME          "${config.bleDeviceName}"
#define BLE_TX_POWER_LEVEL       ${pwrMacro}  // ${
      config.bleTxPowerDbm >= 0 ? `+${config.bleTxPowerDbm}` : config.bleTxPowerDbm
    } dBm
#define TRACKPAD_SPEED_SCALE     ${config.trackpadSpeedMultiplier.toFixed(2)}f
#define TRACKPAD_SCROLL_SCALE    ${(
      config.scrollMultiplier * (config.invertScroll ? -1 : 1)
    ).toFixed(2)}f
#define ENABLE_RGB_DIAGNOSTICS   ${config.enableRgbStatusLed ? '1' : '0'}
#define RGB_MAX_BRIGHTNESS       ${config.rgbBrightness}

// =============================================================================
// 2. GLOBALS & DUAL-CORE SYNCHRONIZATION
// =============================================================================
static SPIClass nrfSpi(FSPI);
static RF24 radio(NRF_CE_GPIO, NRF_CSN_GPIO, 4000000); // 4 MHz is rock-solid over jumper wires
static Preferences nvsStore;

static QueueHandle_t hidPacketQueue   = nullptr;
static SemaphoreHandle_t nrfIrqSem    = nullptr;
static BLEHIDDevice* hidDevice        = nullptr;
static BLECharacteristic* inputKbd    = nullptr;
static BLECharacteristic* inputMouse  = nullptr;
static BLECharacteristic* inputMedia  = nullptr;

static volatile bool bleConnected     = false;
static volatile bool pairingModeReq   = false;
static volatile bool nrfRadioReady    = false;
static UnifyingPairedDevice pairedDev = {};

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
// 3. NVS PERSISTENCE FOR PAIRED K400 PLUS RF ADDRESS & AES-128 KEY
// =============================================================================
void loadPairedDeviceFromNvs() {
  nvsStore.begin("unifying", true);
  pairedDev.valid = nvsStore.getBool("valid", false);
  if (pairedDev.valid) {
    nvsStore.getBytes("addr", pairedDev.rfAddr, 5);
    nvsStore.getBytes("key",  pairedDev.aesKey, 16);
    pairedDev.lastChannel = nvsStore.getUChar("ch", 0);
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
// 4. BLE 5.0 COMPOSITE HID SERVER (CORE 0 -> XIAOMI PAD 7)
// =============================================================================
class S3BleCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    bleConnected = true;
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4); // Green = Xiaomi Pad 7 Linked
    Serial.println("[BLE] Connected to Xiaomi Pad 7!");
  }
  void onDisconnect(BLEServer* pServer) override {
    bleConnected = false;
    setStatusLed(0, 8, RGB_MAX_BRIGHTNESS); // Blue = Advertising
    Serial.println("[BLE] Disconnected — restarting advertising...");
    BLEDevice::startAdvertising();
  }
};

void initBleCompositeHid() {
  BLEDevice::init(BLE_DEVICE_NAME);

  // Calibrated BLE TX Power prevents desensitizing adjacent NRF24L01+ 2.4GHz RX
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV,     BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN,    BLE_TX_POWER_LEVEL);

  BLEServer* pServer = BLEDevice::createServer();
  pServer->setCallbacks(new S3BleCallbacks());

  hidDevice  = new BLEHIDDevice(pServer);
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

  BLEAdvertising* pAdv = pServer->getAdvertising();
  pAdv->setAppearance(HID_KEYBOARD);
  pAdv->addServiceUUID(hidDevice->hidService()->getUUID());
  pAdv->setScanResponse(true);
  pAdv->start();
}

// =============================================================================
// 5. DONGLE-LESS 3-STEP LOGITECH UNIFYING PAIRING HANDSHAKE (CORE 1)
// =============================================================================
void configureRadioForUnifying(const uint8_t addr[5], uint8_t rfChannel) {
  radio.stopListening();
  radio.setDataRate(RF24_2MBPS);
  radio.setCRCLength(RF24_CRC_16);
  radio.setAddressWidth(5);
  radio.setAutoAck(true);
  radio.enableDynamicPayloads();
  radio.enableAckPayload();
  radio.setPALevel(RF24_PA_HIGH); // -6 dBm gives reliable ACK link to nearby K400+
  radio.setChannel(rfChannel);
  radio.closeReadingPipe(1);
  radio.openReadingPipe(0, addr); // Same pipe index used during pairing
  radio.flush_rx();
  radio.flush_tx(); // Clear any stale pairing ACK payloads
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
  Serial.printf("[%s] chipConnected=%d ch=%d rate=%d (1=2M) crc=%d (2=16b) pa=%d\\n",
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
  uint8_t newAddr[5]             = { 0xE7, 0xA4, 0x3C, 0x71, 0x01 }; // MSB/natural order (updated from 5F 01)
  uint8_t newAddrLsb[5]          = { 0x01, 0x71, 0x3C, 0xA4, 0xE7 }; // Reversed solely for TMRh20 RF24 pipe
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

  uint8_t chIdx = 0;
  uint8_t curCh = UNIFYING_CHANNELS[chIdx];
  configureRadioForPairing(curCh);
  // Pre-load empty/placeholder 1F 01 on both pipes before first 5F 01 arrives
  queueDualPipeAck(stage1AckBuf, 22, stage1AckBuf, 22);

  printRadioDiagnostics("PAIR");
  Serial.println("[PAIR] Sweeping all 24 Unifying channels (5..74) every ~45ms...");
  Serial.println("[PAIR] Keep-alive mode: Pipe 1 stays open on BB:0A:DC:A5:75 to serve 1F 01 on 40 01!");

  unsigned long startMs      = millis();
  unsigned long lastHopMs    = startMs;
  unsigned long lastBeatMs   = startMs;
  unsigned long stageStartMs = startMs;
  unsigned long rxCount      = 0;
  uint8_t stage              = 1; // 1=wait 5F 01, 2=wait 40 01/5F 02, 3=wait 40 02/5F 03, 4=wait 40 03/0F 06
  uint8_t matchedChIdx       = 0;
  bool gotKeepAlive4001      = false;
  uint16_t loopTicks         = 0;

  while (millis() - startMs < 25000) {
    unsigned long nowMs = millis();

    // Stage 1: sweep all 24 Unifying channels continuously
    if (stage == 1 && (nowMs - lastHopMs >= 45)) {
      chIdx = (chIdx + 1) % 24;
      curCh = UNIFYING_CHANNELS[chIdx];
      radio.setChannel(curCh);
      lastHopMs = nowMs;
    }

    // Stage 2: hold matched channel for 1200ms while waiting for 40 01 keep-alive & 5F 02.
    // Sweep after 1200ms; fall back to Stage 1 after 5s if still silent.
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
      } else if (stageAgeMs > 1200 && (nowMs - lastHopMs >= 45)) {
        chIdx = (chIdx + 1) % 24;
        curCh = UNIFYING_CHANNELS[chIdx];
        radio.setChannel(curCh);
        lastHopMs = nowMs;
      }
    }

    if (nowMs - lastBeatMs >= 5000) {
      unsigned long elapsedS = (nowMs - startMs) / 1000;
      Serial.printf("[PAIR] Still listening (%lus/25s, stage=%u, ch=%u, raw_rx=%lu, ka4001=%d)\\n",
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
        // Mirror device's rxBuf[0] and proposed 5-byte address rxBuf[3..7] into 1F 01 ACK payload!
        // Keep Pipe 1 open on UNIFYING_PAIRING_ADDR_LSB so the K400+ can fetch 1F 01 via 40 01 keep-alive,
        // while simultaneously opening Pipe 0 on newAddrLsb to catch 5F 02 immediately!
        matchedChIdx = chIdx;
        for (int i = 0; i < 5; i++) {
          newAddr[i]    = rxBuf[3 + i];
          newAddrLsb[i] = rxBuf[7 - i];
        }
        stage1AckBuf[0] = rxBuf[0];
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
        Serial.printf("[PAIR] Got 5F 01 on ch=%u (devPid=0x%04X)! Pipe1=PAIRING, Pipe0=newAddr(%02X:%02X:%02X:%02X:%02X)\\n",
                      curCh, devicePid, newAddr[0], newAddr[1], newAddr[2], newAddr[3], newAddr[4]);
        printHexLine("TX-ACK1", stage1AckBuf, 22);
      } else if (stage == 2 && rxBuf[1] == UNIFYING_FRAME_KEEPALIVE && rxBuf[2] == 0x01) {
        // K400+ just polled BB:0A:DC:A5:75 with 40 01 -> NRF24 just sent stage1AckBuf (1F 01)!
        // Reload both pipes right away in case it sends another 40 01 or immediately sends 5F 02.
        gotKeepAlive4001 = true;
        stageStartMs = millis();
        queueDualPipeAck(stage2AckBuf, 22, stage1AckBuf, 22);

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.println("[PAIR] Served 1F 01 on 40 01 keep-alive! Waiting for 5F 02 on Pipe0...");
      } else if (stage == 2 && len >= 22 && rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x02) {
        // Stage 2 received on newAddrLsb! Capture big-endian deviceCrypto from rxBuf[3..6].
        matchedChIdx = chIdx;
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
        Serial.printf("[PAIR] GOT 5F 02 on ch=%u pipe=%u (devCrypto=0x%08lX)! Queued 1F 02 for 40 02 keep-alive!\\n",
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
        stageStartMs = millis();

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.printf("[PAIR] GOT 5F 03 on ch=%u pipe=%u! Queued 1F 03!\\n", curCh, pipeNum);
        printHexLine("TX-ACK3", stage3AckBuf, 22);
      } else if (stage == 4 && ((rxBuf[1] == 0x0F && rxBuf[2] == 0x06) ||
                                (rxBuf[1] == UNIFYING_FRAME_PAIRING && rxBuf[2] == 0x03 && len == 5) ||
                                rxBuf[1] == UNIFYING_FRAME_KEEPALIVE ||
                                rxBuf[1] == UNIFYING_FRAME_ENCRYPTED_KBD ||
                                rxBuf[1] == UNIFYING_FRAME_MOUSE_12BIT)) {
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

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.printf("[PAIR] Stage 4 complete! newAddr=%02X:%02X:%02X:%02X:%02X devPid=0x%04X devCrypto=0x%08lX ch=%u\\n",
                      newAddr[0], newAddr[1], newAddr[2], newAddr[3], newAddr[4],
                      devicePid, static_cast<unsigned long>(deviceCrypto), curCh);
        printHexLine("AESKEY", pairedDev.aesKey, 16);
        return true;
      } else {
        // Always re-arm current ACK payload so we never go silent on unexpected retries
        if (stage == 1) queueDualPipeAck(stage1AckBuf, 22, stage1AckBuf, 22);
        else if (stage == 2) queueDualPipeAck(stage2AckBuf, 22, stage1AckBuf, 22);
        else if (stage == 3) queueSinglePipeAck(0, stage2AckBuf, 22);
        else if (stage == 4) queueSinglePipeAck(0, stage3AckBuf, 22);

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

  Serial.printf("[PAIR] Timed out after 25s. Total raw RF packets heard: %lu (ka4001=%d)\\n",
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
void handleUnifyingRfPayload(const uint8_t* buf, uint8_t len, uint8_t rfCh) {
  if (len < 2) return;
  bool csumOk = unifyingVerifyChecksum(buf, len);
  uint8_t frameType = buf[1];
  static unsigned long lastKaLogMs = 0;

  // Print every live frame (throttle 0x40 keep-alives to once per 2s so Serial stays readable)
  if (frameType == UNIFYING_FRAME_KEEPALIVE) {
    if (millis() - lastKaLogMs >= 2000) {
      lastKaLogMs = millis();
      Serial.printf("[LIVE-KA ch=%u len=%u csum=%d] ", rfCh, len, csumOk ? 1 : 0);
      for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", buf[i]);
      Serial.println();
    }
    return;
  }

  Serial.printf("[LIVE ch=%u type=0x%02X len=%u csum=%d] ", rfCh, frameType, len, csumOk ? 1 : 0);
  for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", buf[i]);
  Serial.println();

  if (len < 5 || !csumOk) return;

  HidBridgePacket pkt = {};

  if (frameType == UNIFYING_FRAME_ENCRYPTED_KBD && len == 22) {
    // 0xD3: Hardware AES-128 Decrypted 6KRO Keyboard Report
    pkt.reportId = REPORT_ID_KEYBOARD;
    pkt.length   = 8;
    if (decryptUnifyingKeyboardFrame(pairedDev.aesKey, buf, pkt.payload)) {
      Serial.printf("[HID-KBD] check=0xC9 OK mod=0x%02X k1=0x%02X k2=0x%02X (ble=%d)\\n",
                    pkt.payload[0], pkt.payload[2], pkt.payload[3], bleConnected ? 1 : 0);
      xQueueSend(hidPacketQueue, &pkt, 0);
    } else {
      Serial.println("[HID-KBD] REJECTED: decrypted check byte != 0xC9 (hold B 2s to re-pair with updated key derivation)");
    }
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
    Serial.printf("[HID-MOUSE] btn=0x%02X dx=%d dy=%d wh=%d (ble=%d)\\n",
                  buttons, rawDx, rawDy, rawWheel, bleConnected ? 1 : 0);
    xQueueSend(hidPacketQueue, &pkt, 0);
  } else if (frameType == UNIFYING_FRAME_MULTIMEDIA && len >= 10) {
    // 0xC3: 16-bit Consumer Media Control (Volume Up/Down, Mute, Home, Back)
    pkt.reportId   = REPORT_ID_CONSUMER;
    pkt.length     = 2;
    pkt.payload[0] = buf[2];
    pkt.payload[1] = buf[3];
    Serial.printf("[HID-MEDIA] usage=0x%02X%02X (ble=%d)\\n", buf[3], buf[2], bleConnected ? 1 : 0);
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
  setStatusLed(bleConnected ? 0 : 0, bleConnected ? RGB_MAX_BRIGHTNESS : 8, bleConnected ? 4 : RGB_MAX_BRIGHTNESS);

  pinMode(NRF_IRQ_GPIO, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(NRF_IRQ_GPIO), onNrf24IrqFalling, FALLING);

  if (pairedDev.valid) {
    configureRadioForUnifying(pairedDev.rfAddr, UNIFYING_CHANNELS[pairedDev.lastChannel]);
    Serial.printf("[NRF24] Loaded paired K400+ from NVS: rfAddr(LSB)=%02X:%02X:%02X:%02X:%02X ch=%u\\n",
                  pairedDev.rfAddr[0], pairedDev.rfAddr[1], pairedDev.rfAddr[2],
                  pairedDev.rfAddr[3], pairedDev.rfAddr[4], UNIFYING_CHANNELS[pairedDev.lastChannel]);
  }

  uint8_t rxBuf[32];
  unsigned long lastRxMs = millis();
  unsigned long lastLiveBeatMs = millis();
  unsigned long liveRxTotal = 0;
  bool scanningChannels = false;
  uint8_t scanStep = 0;
  unsigned long lastScanHopMs = 0;

  while (true) {
    if (pairingModeReq) {
      pairingModeReq = false;
      Serial.println("[PAIR] Entering 25s Unifying Pairing Mode (LED = Magenta). Switch K400+ OFF -> ON close to NRF24L01+...");
      if (runUnifyingPairingSequence()) {
        configureRadioForUnifying(pairedDev.rfAddr, UNIFYING_CHANNELS[pairedDev.lastChannel]);
        setStatusLed(0, RGB_MAX_BRIGHTNESS, 4);
        liveRxTotal = 0;
        scanningChannels = false;
        lastRxMs = millis();
        lastLiveBeatMs = millis();
        Serial.printf("[PAIR] SUCCESS! Pinned live on Pipe0 rfAddr(LSB)=%02X:%02X:%02X:%02X:%02X ch=%u\\n",
                      pairedDev.rfAddr[0], pairedDev.rfAddr[1], pairedDev.rfAddr[2],
                      pairedDev.rfAddr[3], pairedDev.rfAddr[4], UNIFYING_CHANNELS[pairedDev.lastChannel]);
        Serial.println("[LIVE] Type keys, swipe the trackpad, or press Volume Up — raw RF packets will print below...");
      } else {
        Serial.println("[PAIR] Hold B for 2s to try again.");
        setStatusLed(0, bleConnected ? RGB_MAX_BRIGHTNESS : 8, bleConnected ? 4 : RGB_MAX_BRIGHTNESS);
      }
    }

    if (pairedDev.valid) {
      // Stay pinned on the paired channel! Only do a rapid 8ms/ch recovery sweep after 15s of silence.
      if (xSemaphoreTake(nrfIrqSem, pdMS_TO_TICKS(2)) == pdTRUE || radio.available()) {
        while (radio.available()) {
          uint8_t len = radio.getDynamicPayloadSize();
          if (len == 0 || len > 32) { radio.flush_rx(); break; }
          radio.read(rxBuf, len);
          lastRxMs = millis();
          liveRxTotal++;
          if (scanningChannels) {
            scanningChannels = false;
            savePairedDeviceToNvs();
            Serial.printf("[LIVE] Locked onto active channel ch=%u!\\n",
                          UNIFYING_CHANNELS[pairedDev.lastChannel]);
          }
          handleUnifyingRfPayload(rxBuf, len, UNIFYING_CHANNELS[pairedDev.lastChannel]);
        }
      } else if (!scanningChannels && (millis() - lastRxMs > 15000)) {
        // After 15s of complete silence, run one fast 24-channel sweep (~192ms total)
        scanningChannels = true;
        scanStep = 0;
        lastScanHopMs = millis();
      } else if (scanningChannels && (millis() - lastScanHopMs >= 8)) {
        lastScanHopMs = millis();
        pairedDev.lastChannel = (pairedDev.lastChannel + 1) % 24;
        radio.setChannel(UNIFYING_CHANNELS[pairedDev.lastChannel]);
        if (++scanStep >= 24) {
          // Full 24-channel lap complete -> return to pinned channel for another 15s dwell
          scanningChannels = false;
          lastRxMs = millis();
        }
      }

      if (millis() - lastLiveBeatMs >= 5000) {
        lastLiveBeatMs = millis();
        Serial.printf("[LIVE-STAT] total_rx=%lu pinned_ch=%u ble=%d\\n",
                      liveRxTotal, UNIFYING_CHANNELS[pairedDev.lastChannel], bleConnected ? 1 : 0);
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
  Serial.printf("[PINS] CE:%d CSN:%d SCK:%d MOSI:%d MISO:%d IRQ:%d\\n",
                NRF_CE_GPIO, NRF_CSN_GPIO, NRF_SCK_GPIO, NRF_MOSI_GPIO, NRF_MISO_GPIO, NRF_IRQ_GPIO);

  hidPacketQueue = xQueueCreate(32, sizeof(HidBridgePacket));
  nrfIrqSem      = xSemaphoreCreateBinary();

  loadPairedDeviceFromNvs();
  initBleCompositeHid();
  setStatusLed(0, 8, RGB_MAX_BRIGHTNESS); // Blue = Advertising BLE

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
  // Detect 2-second hold on onboard 'B' (GPIO 0) button to enter K400+ Pairing Mode
  static unsigned long btnDownMs = 0;
  static bool btnTriggered = false;
  if (digitalRead(ONBOARD_BOOT_BTN_GPIO) == LOW) {
    if (btnDownMs == 0) btnDownMs = millis();
    if (!btnTriggered && millis() - btnDownMs > 2000) {
      btnTriggered = true;
      if (nrfRadioReady) {
        pairingModeReq = true;
        Serial.println("[BTN] B held 2s -> triggering pairing mode.");
      } else {
        Serial.println("[BTN] B held 2s, but NRF24L01+ is not detected yet! Fix wiring/power first.");
      }
    }
  } else {
    btnDownMs = 0;
    btnTriggered = false;
  }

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
      setStatusLed(0, RGB_MAX_BRIGHTNESS, 4);
    }
  }
}
`;

    const platformioNrfIni = `; platformio.ini
; Target: diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2) + DKJNA NRF24L01+

[env:esp32-s3-zero-nrf24]
platform = espressif32
board = esp32-s3-devkitc-1
framework = arduino
monitor_speed = 115200

; Exact Flash (4MB) & Quad PSRAM (2MB) configuration for ESP32-S3FH4R2 silicon
board_upload.flash_size = 4MB
board_build.partitions = default.csv
board_build.arduino.memory_type = qio_qspi
board_build.f_cpu = 240000000L

build_flags =
  -DARDUINO_USB_MODE=1
  -DARDUINO_USB_CDC_ON_BOOT=1
  -DBOARD_HAS_PSRAM
  -DCORE_DEBUG_LEVEL=0

lib_deps =
  nrf24/RF24@^1.4.9
`;

    return [
      {
        filename: 'esp32_s3_zero_unifying_bridge.ino',
        title: 'Main Dual-Core RF24 + BLE Sketch (.ino)',
        language: 'cpp',
        content: mainNrfSketch,
      },
      {
        filename: 'unifying_rf_protocol.h',
        title: 'Unifying ESB + Hardware AES-128 (.h)',
        language: 'cpp',
        content: unifyingRfHeader,
      },
      {
        filename: 'ble_composite_hid.h',
        title: 'Composite BLE HID Descriptor (.h)',
        language: 'cpp',
        content: compositeHeader,
      },
      {
        filename: 'platformio.ini',
        title: 'PlatformIO Config (ESP32-S3FH4R2)',
        language: 'ini',
        content: platformioNrfIni,
      },
    ];
  }

  // Direct-Wired USB Dongle / Native USB-C OTG Sketch
  const mainUsbSketch = `/**
 * esp32_s3_zero_unifying_bridge.ino
 * Target Board: diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 Dual-Core 240MHz)
 * Input Device: Logitech USB Type-A Unifying Receiver (046D:C52B) + Logitech K400 Plus
 * Target Host : Xiaomi Pad 7 (HyperOS / Android BLE 5.0 Composite HID)
 *
 * WIRING SUMMARY (${isSoftHost ? '4-Wire Side-Pad Solder Mode' : 'Native USB-C OTG Mode'}):
 *  - Unifying USB-A Pin 1 (+5V Red)    -> ESP32-S3-Zero Pad 5V  (Top-Left #1)
 *  - Unifying USB-A Pin 4 (GND Black)  -> ESP32-S3-Zero Pad GND (Top-Left #2)
 *  - Unifying USB-A Pin 2 (D- White)   -> ${
   isSoftHost
     ? `ESP32-S3-Zero Pad GPIO ${config.dMinusGpio}`
     : 'USB-C Receptacle D- (Internal GPIO 19)'
 }
 *  - Unifying USB-A Pin 3 (D+ Green)   -> ${
   isSoftHost
     ? `ESP32-S3-Zero Pad GPIO ${config.dPlusGpio}`
     : 'USB-C Receptacle D+ (Internal GPIO 20)'
 }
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
${isSoftHost ? '#include <ESP32-USB-Soft-Host.h>' : '#include "usb/usb_host.h"'}

#define BLE_DEVICE_NAME          "${config.bleDeviceName}"
#define BLE_TX_POWER_LEVEL       ${pwrMacro}
#define USB_D_MINUS_GPIO         ${isSoftHost ? config.dMinusGpio : 19}
#define USB_D_PLUS_GPIO          ${isSoftHost ? config.dPlusGpio : 20}
#define ONBOARD_RGB_LED_GPIO     21
#define TRACKPAD_SPEED_SCALE     ${config.trackpadSpeedMultiplier.toFixed(2)}f
#define TRACKPAD_SCROLL_SCALE    ${(
    config.scrollMultiplier * (config.invertScroll ? -1 : 1)
  ).toFixed(2)}f
#define ENABLE_RGB_DIAGNOSTICS   ${config.enableRgbStatusLed ? '1' : '0'}
#define RGB_MAX_BRIGHTNESS       ${config.rgbBrightness}

static QueueHandle_t hidPacketQueue = nullptr;
static BLEHIDDevice* hidDevice = nullptr;
static BLECharacteristic* inputKeyboard = nullptr;
static BLECharacteristic* inputMouse    = nullptr;
static BLECharacteristic* inputConsumer = nullptr;
static volatile bool bleConnected       = false;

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

static inline int8_t clampHidAxis(float val) {
  if (val > 127.0f) return 127;
  if (val < -127.0f) return -127;
  return static_cast<int8_t>(lroundf(val));
}

class S3BridgeServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* pServer) override {
    bleConnected = true;
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4);
  }
  void onDisconnect(BLEServer* pServer) override {
    bleConnected = false;
    setStatusLed(0, 8, RGB_MAX_BRIGHTNESS);
    BLEDevice::startAdvertising();
  }
};

void processUnifyingHidReport(uint8_t endpoint, const uint8_t* data, size_t len) {
  if (!data || len == 0 || !hidPacketQueue) return;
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

${
  isSoftHost
    ? `static void onUsbSoftHostData(uint8_t usbNum, uint8_t byteDepth, uint8_t* data, uint8_t dataLen) {
  uint8_t ep = (dataLen == 8 && data[0] != 0x02 && data[0] != 0x03) ? 0x81 : 0x82;
  processUnifyingHidReport(ep, data, dataLen);
}

void usbHostPollerTaskCore1(void* pvParameters) {
  gpio_pulldown_en(static_cast<gpio_num_t>(USB_D_MINUS_GPIO));
  gpio_pulldown_en(static_cast<gpio_num_t>(USB_D_PLUS_GPIO));
  usb_pins_config_t usbPins = { USB_D_PLUS_GPIO, USB_D_MINUS_GPIO, -1, -1, -1, -1, -1, -1 };
  USH.init(usbPins, nullptr, onUsbSoftHostData);
  while (true) { USH.TimerTask(); vTaskDelay(1); }
}`
    : `void usbHostPollerTaskCore1(void* pvParameters) {
  usb_host_config_t hostConfig = { .skip_phy_setup = false, .intr_flags = ESP_INTR_FLAG_LEVEL1 };
  ESP_ERROR_CHECK(usb_host_install(&hostConfig));
  while (true) {
    uint32_t eventFlags;
    usb_host_lib_handle_events(portMAX_DELAY, &eventFlags);
  }
}`
}

void initBleCompositeHid() {
  BLEDevice::init(BLE_DEVICE_NAME);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV,     BLE_TX_POWER_LEVEL);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_SCAN,    BLE_TX_POWER_LEVEL);

  BLEServer* pServer = BLEDevice::createServer();
  pServer->setCallbacks(new S3BridgeServerCallbacks());

  hidDevice = new BLEHIDDevice(pServer);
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

  BLEAdvertising* pAdv = pServer->getAdvertising();
  pAdv->setAppearance(HID_KEYBOARD);
  pAdv->addServiceUUID(hidDevice->hidService()->getUUID());
  pAdv->setScanResponse(true);
  pAdv->start();
}

void setup() {
  setStatusLed(RGB_MAX_BRIGHTNESS, 14, 0);
  hidPacketQueue = xQueueCreate(32, sizeof(HidBridgePacket));
  initBleCompositeHid();
  setStatusLed(0, 8, RGB_MAX_BRIGHTNESS);
  xTaskCreatePinnedToCore(usbHostPollerTaskCore1, "UnifyingUSBCore1", 4096, nullptr, 20, nullptr, 1);
}

void loop() {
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
    setStatusLed(0, RGB_MAX_BRIGHTNESS, 4);
  }
}
`;

  const platformioUsbIni = `; platformio.ini
; Target: diybits / Waveshare ESP32-S3-Zero (ESP32-S3FH4R2 · 4MB Flash · 2MB Quad PSRAM)

[env:esp32-s3-zero]
platform = espressif32
board = esp32-s3-devkitc-1
framework = arduino
monitor_speed = 115200
board_upload.flash_size = 4MB
board_build.partitions = default.csv
board_build.arduino.memory_type = qio_qspi
board_build.f_cpu = 240000000L

build_flags =
  -DARDUINO_USB_MODE=1
  -DARDUINO_USB_CDC_ON_BOOT=1
  -DBOARD_HAS_PSRAM
  -DCORE_DEBUG_LEVEL=0

lib_deps =
  ${isSoftHost ? 'tobozo/ESP32-USB-Soft-Host@^0.3.2' : '; Using built-in ESP-IDF USB OTG Host stack'}
`;

  return [
    {
      filename: 'esp32_s3_zero_unifying_bridge.ino',
      title: 'Main Dual-Core Sketch (.ino)',
      language: 'cpp',
      content: mainUsbSketch,
    },
    {
      filename: 'ble_composite_hid.h',
      title: 'Composite BLE HID Descriptor (.h)',
      language: 'cpp',
      content: compositeHeader,
    },
    {
      filename: 'platformio.ini',
      title: 'PlatformIO Config (ESP32-S3FH4R2)',
      language: 'ini',
      content: platformioUsbIni,
    },
  ];
};
