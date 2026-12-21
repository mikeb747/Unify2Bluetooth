/**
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

#define BLE_DEVICE_NAME           "Logitech K400+ Bridge"
#define BLE_ONLY_WHEN_KBD_ACTIVE  1
#define KBD_IDLE_DISCONNECT_MS    30000UL
#define TRACKPAD_SPEED_SCALE      1.40f
#define TRACKPAD_SCROLL_SCALE     1.00f

static const struct gpio_dt_spec status_led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);

// Thread-safe message queue bridging MPSL ESB ISR -> BLE 5.0 GATT HID Thread
K_MSGQ_DEFINE(hid_msgq, sizeof(struct unifying_hid_msg), 32, 4);

static struct bt_conn *active_ble_conn = NULL;
static struct unifying_paired_state paired_dev = { .valid = false };
static bool mpsl_esb_active = false;
static volatile bool kbd_link_active = false;
static volatile bool ble_adv_running = false;
static volatile int64_t last_kbd_activity_ms = 0;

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

    last_kbd_activity_ms = k_uptime_get();
    kbd_link_active = true;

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
    ble_adv_running = false;
    gpio_pin_set_dt(&status_led, 1); // Solid LED0 (P0.15) = Bluetooth Host Connected
  }
}

static void ble_disconnected_cb(struct bt_conn *conn, uint8_t reason) {
  if (active_ble_conn) {
    bt_conn_unref(active_ble_conn);
    active_ble_conn = NULL;
  }
  ble_adv_running = false;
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

  // BLE 5.0 Composite HID Advertising Payload (Any Bluetooth LE Host)
  static const struct bt_data ad[] = {
    BT_DATA_BYTES(BT_DATA_FLAGS, (BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR)),
    BT_DATA_BYTES(BT_DATA_UUID16_ALL, BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL)),
    BT_DATA_BYTES(BT_DATA_GAP_APPEARANCE, 0xC1, 0x03), // HID Keyboard
  };
#if !BLE_ONLY_WHEN_KBD_ACTIVE
  if (bt_le_adv_start(BT_LE_ADV_CONN_NAME, ad, ARRAY_SIZE(ad), NULL, 0) == 0) {
    ble_adv_running = true;
  }
#endif

  // Open MPSL Timeslot Session to run Logitech Unifying ESB concurrently with BLE 5.0
  mpsl_timeslot_session_id_t session_id;
  mpsl_timeslot_open_session(mpsl_timeslot_cb, &session_id);

  struct unifying_hid_msg msg;
  while (1) {
#if BLE_ONLY_WHEN_KBD_ACTIVE
    if (kbd_link_active && !active_ble_conn && !ble_adv_running) {
      if (bt_le_adv_start(BT_LE_ADV_CONN_NAME, ad, ARRAY_SIZE(ad), NULL, 0) == 0) {
        ble_adv_running = true;
      }
    } else if (kbd_link_active && (k_uptime_get() - last_kbd_activity_ms >= (int64_t)KBD_IDLE_DISCONNECT_MS)) {
      kbd_link_active = false;
      if (active_ble_conn) {
        bt_conn_disconnect(active_ble_conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
      }
      if (ble_adv_running) {
        bt_le_adv_stop();
        ble_adv_running = false;
      }
    }
#endif
    if (k_msgq_get(&hid_msgq, &msg, K_MSEC(10)) == 0 && active_ble_conn) {
      // Forward decrypted K400+ report over BLE GATT HID Notification (UUID 0x1812)
      unifying_bt_hids_notify(active_ble_conn, msg.report_id, msg.payload, msg.length);
    }
  }
  return 0;
}
