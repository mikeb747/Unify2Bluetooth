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
  const isNrf52 = config.topology === 'nrf52840_single_chip';
  const isNrf24 = config.topology === 'nrf24_rf_emulator';
  const isNrf24Multi = config.topology === 'nrf24_multi_device';

  if (isNrf52) {
    const nrf52TxKconfig =
      config.bleTxPowerDbm <= -3
        ? 'CONFIG_BT_CTLR_TX_PWR_MINUS_4=y'
        : config.bleTxPowerDbm === 0
        ? 'CONFIG_BT_CTLR_TX_PWR_0=y'
        : config.bleTxPowerDbm <= 3
        ? 'CONFIG_BT_CTLR_TX_PWR_PLUS_3=y'
        : 'CONFIG_BT_CTLR_TX_PWR_PLUS_8=y';

    const pairPinNum =
      config.nrf52PairTriggerPin === 'P0.06'
        ? 6
        : config.nrf52PairTriggerPin === 'P0.20'
        ? 20
        : 17;

    const nrf52MainC = `/**
 * src/main.c
 * SINGLE-CHIP SUPERMINI nRF52840 LOGITECH UNIFYING -> BLE 5.0 COMPOSITE HID BRIDGE
 *
 * Zero External Modules Required: NO NRF24L01+ and NO Logitech USB Dongle!
 * Target Board : SuperMini nRF52840 / Pro Micro nRF52840 / nice!nano V2
 * Build Target : west build -p always -b promicro_nrf52840/nrf52840/uf2 --no-sysbuild
 * Flashing     : Double-tap RST->GND to mount NICENANO drive, drag-and-drop zephyr.uf2
 *
 * Complete Firmware Features:
 *  - Full 4-stage Logitech Unifying pairing handshake (5F 01/02/03 -> 1F 01/02/03)
 *    across all 11 official pairing anchor channels + 25 live RF channels.
 *  - Full 5-field AES-128 key derivation + hardware NRF_ECB decryption of 0xD3
 *    encrypted keyboard frames (~5 us inside active MPSL timeslot, zero BLE clash).
 *  - Decodes 0xC1 unencrypted keyboard, 0xC2 12-bit trackpad/mouse + wheel,
 *    0xC3 16-bit consumer media keys, and 0x50/0x51 receiver-base wake-up frames.
 *  - Persistent NVS flash storage (Zephyr Settings API: "unify/dev") for paired
 *    address, RF channel index, device PID, and 16-byte AES-128 key.
 *  - Registered Zephyr/Nordic BLE 5.0 Composite HID Service (BT_HIDS_DEF +
 *    bt_hids_init + bt_hids_inp_rep_send) for Keyboard (0x01), Mouse (0x02),
 *    and Consumer Media (0x03).
 *  - Complete MPSL Timeslot lifecycle (mpsl_timeslot_session_open, earliest +
 *    normal requests, TIMER0 safety margin, auto re-arm on IDLE/BLOCKED/CANCELLED).
 *  - Re-pair trigger button on ${config.nrf52PairTriggerPin} (hold to GND for 2s).
 *    Also auto-enters pairing on first boot when NVS has no paired device.
 */

#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/bluetooth/bluetooth.h>
#include <zephyr/bluetooth/conn.h>
#include <zephyr/bluetooth/gatt.h>
#include <zephyr/bluetooth/uuid.h>
#include <zephyr/settings/settings.h>
#include <zephyr/sys/printk.h>
#include <bluetooth/services/hids.h>
#include <mpsl_timeslot.h>
#include "unifying_esb_mpsl.h"

#define BLE_DEVICE_NAME           "${config.bleDeviceName}"
#define BLE_ONLY_WHEN_KBD_ACTIVE  ${config.bleOnlyWhenDeviceActive ? '1' : '0'}
#define KBD_IDLE_DISCONNECT_MS    ${config.bleIdleDisconnectSec * 1000}UL
#define TRACKPAD_SPEED_SCALE      ${config.trackpadSpeedMultiplier.toFixed(2)}f
#define TRACKPAD_SCROLL_SCALE     ${(
      config.scrollMultiplier * (config.invertScroll ? -1 : 1)
    ).toFixed(2)}f

/* Re-pair trigger pin (${config.nrf52PairTriggerPin}, internal pull-up, short to GND for 2s) */
#define PAIR_TRIGGER_PIN          ${pairPinNum}
#define PAIR_HOLD_MS              2000
#define PAIR_TIMEOUT_MS           25000
#define PAIR_CH_HOP_MS            40
#define PAIR_STAGE2_HOLD_MS       1500
#define PAIR_STAGE2_RETRY_MS      5000
#define PAIR_STAGE4_GRACE_MS      400

/* MPSL timeslot timing parameters (microseconds) */
#define TIMESLOT_LENGTH_US        10000U   /* 10 ms ESB RX window per slot */
#define TIMESLOT_DISTANCE_US      15000U   /* 15 ms nominal spacing between slots */
#define TIMESLOT_TIMEOUT_US       100000U  /* 100 ms max wait for earliest slot */
#define TIMESLOT_SAFETY_MARGIN_US 400U     /* Release RADIO 400 us before slot ends */

/* Composite HID input report indices (must match registration order in hids_init) */
#define INPUT_REP_KBD_IDX         0
#define INPUT_REP_MOUSE_IDX       1
#define INPUT_REP_MEDIA_IDX       2

#define INPUT_REP_KBD_ID          0x01
#define INPUT_REP_MOUSE_ID        0x02
#define INPUT_REP_MEDIA_ID        0x03

#define INPUT_REP_KBD_LEN         8
#define INPUT_REP_MOUSE_LEN       4
#define INPUT_REP_MEDIA_LEN       2

static const struct gpio_dt_spec status_led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const struct device *gpio0_dev = DEVICE_DT_GET(DT_NODELABEL(gpio0));

/* Composite BLE HID service instance (3 input reports: KBD, Mouse, Media) */
BT_HIDS_DEF(hids_obj,
            INPUT_REP_KBD_LEN,
            INPUT_REP_MOUSE_LEN,
            INPUT_REP_MEDIA_LEN);

/* Thread-safe queues bridging MPSL ESB ISR -> Main Thread */
K_MSGQ_DEFINE(hid_msgq, sizeof(struct unifying_hid_msg), 32, 4);
K_MSGQ_DEFINE(pair_evt_msgq, sizeof(struct unifying_pair_evt), 16, 4);

static struct bt_conn *active_ble_conn = NULL;
static struct unifying_paired_state paired_dev = {
  .magic = UNIFYING_NVS_MAGIC,
  .valid = 0,
};
static struct unifying_pair_ctx pair_ctx;

static mpsl_timeslot_session_id_t mpsl_session_id = 0xFFu;
static mpsl_timeslot_request_t next_slot_req;
static volatile bool timeslot_rearm_needed = false;
static volatile bool mpsl_esb_active = false;

static volatile bool pairing_mode = false;
static volatile uint8_t active_rf_channel = 5;

static volatile bool kbd_link_active = false;
static volatile bool ble_adv_running = false;
static volatile int64_t last_kbd_activity_ms = 0;

static inline int8_t clamp_axis(float v) {
  if (v > 127.0f) return 127;
  if (v < -127.0f) return -127;
  return (int8_t)(v >= 0.0f ? (v + 0.5f) : (v - 0.5f));
}

static inline void push_pair_evt(uint8_t type, uint8_t stage, uint8_t ch, uint8_t len, const uint8_t *raw) {
  struct unifying_pair_evt evt = {
    .evt_type = type,
    .stage = stage,
    .rf_channel = ch,
    .len = (len <= 22) ? len : 22,
  };
  if (raw && evt.len > 0) {
    memcpy(evt.data, raw, evt.len);
  }
  k_msgq_put(&pair_evt_msgq, &evt, K_NO_WAIT);
}

/* =============================================================================
 * 1. NVS PERSISTENT STORAGE (ZEPHYR SETTINGS API: "unify/dev")
 * ============================================================================= */
static int unifying_settings_set(const char *name, size_t len,
                                 settings_read_cb read_cb, void *cb_arg) {
  const char *next;
  if (settings_name_steq(name, "dev", &next) && !next) {
    if (len != sizeof(struct unifying_paired_state)) {
      return -EINVAL;
    }
    struct unifying_paired_state tmp;
    int rc = read_cb(cb_arg, &tmp, sizeof(tmp));
    if (rc >= 0 && tmp.magic == UNIFYING_NVS_MAGIC && tmp.valid) {
      if (tmp.channel_idx >= UNIFYING_CHANNEL_COUNT) {
        tmp.channel_idx = 0;
      }
      paired_dev = tmp;
      active_rf_channel = UNIFYING_CHANNELS[paired_dev.channel_idx];
      printk("[NVS] Loaded paired device PID=0x%04X ch=%u addr=%02X:%02X:%02X:%02X:%02X\\n",
             paired_dev.device_pid, active_rf_channel,
             paired_dev.rf_addr[0], paired_dev.rf_addr[1], paired_dev.rf_addr[2],
             paired_dev.rf_addr[3], paired_dev.rf_addr[4]);
    }
    return 0;
  }
  return -ENOENT;
}

SETTINGS_STATIC_HANDLER_DEFINE(unifying_store, "unify", NULL,
                               unifying_settings_set, NULL, NULL);

static void unifying_save_paired_to_nvs(void) {
  paired_dev.magic = UNIFYING_NVS_MAGIC;
  int err = settings_save_one("unify/dev", &paired_dev, sizeof(paired_dev));
  if (err) {
    printk("[NVS] Save failed: %d\\n", err);
  } else {
    printk("[NVS] Saved paired device + 16-byte AES-128 key to flash.\\n");
  }
}

/* =============================================================================
 * 2. COMPOSITE BLE 5.0 HID SERVICE (KBD + 5-BTN TRACKPAD + CONSUMER MEDIA)
 * ============================================================================= */
static const uint8_t composite_hid_report_map[] = {
  /* Report ID 0x01: 6KRO Keyboard (8 bytes) */
  0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x85, 0x01,
  0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7, 0x15, 0x00, 0x25, 0x01,
  0x75, 0x01, 0x95, 0x08, 0x81, 0x02, 0x95, 0x01, 0x75, 0x08,
  0x81, 0x01, 0x95, 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
  0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81, 0x00, 0xC0,
  /* Report ID 0x02: K400 Plus Trackpad / Mouse + Vertical Scroll Wheel (4 bytes) */
  0x05, 0x01, 0x09, 0x02, 0xA1, 0x01, 0x85, 0x02,
  0x09, 0x01, 0xA1, 0x00, 0x05, 0x09, 0x19, 0x01, 0x29, 0x05,
  0x15, 0x00, 0x25, 0x01, 0x95, 0x05, 0x75, 0x01, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x03, 0x81, 0x01, 0x05, 0x01, 0x09, 0x30,
  0x09, 0x31, 0x09, 0x38, 0x15, 0x81, 0x25, 0x7F, 0x75, 0x08,
  0x95, 0x03, 0x81, 0x06, 0xC0, 0xC0,
  /* Report ID 0x03: 16-bit Consumer Media Control (2 bytes) */
  0x05, 0x0C, 0x09, 0x01, 0xA1, 0x01, 0x85, 0x03,
  0x15, 0x00, 0x26, 0xFF, 0x03, 0x19, 0x00, 0x2A, 0xFF, 0x03,
  0x75, 0x10, 0x95, 0x01, 0x81, 0x00, 0xC0
};

static int hid_service_init(void) {
  struct bt_hids_init_param hids_init_obj = { 0 };
  struct bt_hids_inp_rep *inp_rep;

  /* Report Map descriptor */
  hids_init_obj.rep_map.data = composite_hid_report_map;
  hids_init_obj.rep_map.size = sizeof(composite_hid_report_map);

  /* HID Information characteristic (v1.11, remote wake, normally connectable) */
  hids_init_obj.info.bcd_hid = 0x0111;
  hids_init_obj.info.b_country_code = 0x00;
  hids_init_obj.info.flags = BT_HIDS_REMOTE_WAKE | BT_HIDS_NORMALLY_CONNECTABLE;

  /* Input Report 0: Keyboard (Report ID 0x01, 8 bytes) */
  inp_rep = &hids_init_obj.inp_rep_group_init.reports[INPUT_REP_KBD_IDX];
  inp_rep->size = INPUT_REP_KBD_LEN;
  inp_rep->id = INPUT_REP_KBD_ID;
  hids_init_obj.inp_rep_group_init.cnt++;

  /* Input Report 1: Trackpad / Mouse (Report ID 0x02, 4 bytes) */
  inp_rep = &hids_init_obj.inp_rep_group_init.reports[INPUT_REP_MOUSE_IDX];
  inp_rep->size = INPUT_REP_MOUSE_LEN;
  inp_rep->id = INPUT_REP_MOUSE_ID;
  hids_init_obj.inp_rep_group_init.cnt++;

  /* Input Report 2: Consumer Media (Report ID 0x03, 2 bytes) */
  inp_rep = &hids_init_obj.inp_rep_group_init.reports[INPUT_REP_MEDIA_IDX];
  inp_rep->size = INPUT_REP_MEDIA_LEN;
  inp_rep->id = INPUT_REP_MEDIA_ID;
  hids_init_obj.inp_rep_group_init.cnt++;

  /* Permissions enforced globally via CONFIG_BT_HIDS_DEFAULT_PERM_RW_ENCRYPT=y */
  hids_init_obj.is_kb = true;
  hids_init_obj.is_mouse = true;

  return bt_hids_init(&hids_obj, &hids_init_obj);
}

void unifying_bt_hids_notify(struct bt_conn *conn, uint8_t report_id,
                             const uint8_t *data, uint8_t len) {
  if (!conn || !data || len == 0) {
    return;
  }

  uint8_t idx = INPUT_REP_KBD_IDX;
  if (report_id == INPUT_REP_MOUSE_ID) {
    idx = INPUT_REP_MOUSE_IDX;
  } else if (report_id == INPUT_REP_MEDIA_ID) {
    idx = INPUT_REP_MEDIA_IDX;
  }

  (void)bt_hids_inp_rep_send(&hids_obj, conn, idx, data, len, NULL);
}

/* =============================================================================
 * 3. NORDIC ESB RX CALLBACK (RUNS INSIDE MPSL RADIO TIMESLOT)
 *    Handles sub-millisecond pairing ACK payloads and hardware NRF_ECB decrypt.
 * ============================================================================= */
static void handle_pairing_rx_isr(const uint8_t *rx, uint8_t len) {
  int64_t now_ms = k_uptime_get();
  uint8_t cmd = rx[1];
  uint8_t sub = (len > 2) ? rx[2] : 0;

  if (pair_ctx.stage == 1 && len >= 22 && cmd == UNIFYING_FRAME_PAIRING && sub == 0x01) {
    /* Capture device PID and build Stage 1 ACK (1F 01) echoing request ID */
    pair_ctx.matched_ch_idx = unifying_channel_to_index(pair_ctx.cur_ch);
    pair_ctx.device_pid = ((uint16_t)rx[9] << 8) | rx[10];
    pair_ctx.stage1_ack[0] = rx[0];
    pair_ctx.stage1_ack[8] = rx[8] ? rx[8] : 0x08;
    memcpy(&pair_ctx.stage1_ack[3], UNIFYING_NEW_SLOT1_ADDR, 5);
    unifying_set_checksum(pair_ctx.stage1_ack, 22);

    /* Open Pipe 0 on Slot 1 (1F 02 ACK) + Pipe 1 on Pairing Addr (1F 01 ACK) */
    unifying_esb_apply_pairing_pipes(2, pair_ctx.cur_ch,
                                     pair_ctx.stage2_ack, pair_ctx.stage1_ack);
    pair_ctx.stage = 2;
    pair_ctx.got_ka_4001 = false;
    pair_ctx.stage_start_ms = now_ms;
    push_pair_evt(UNIFYING_PEVT_STAGE, 2, pair_ctx.cur_ch, len, rx);
    return;
  }

  if (pair_ctx.stage == 2 && cmd == UNIFYING_FRAME_KEEPALIVE && sub == 0x01) {
    pair_ctx.got_ka_4001 = true;
    pair_ctx.stage_start_ms = now_ms;
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(1, pair_ctx.stage1_ack, 22);
    unifying_radio_queue_ack(0, pair_ctx.stage2_ack, 22);
    push_pair_evt(UNIFYING_PEVT_KA, 2, pair_ctx.cur_ch, len, rx);
    return;
  }

  if (pair_ctx.stage == 2 && len >= 22 && cmd == UNIFYING_FRAME_PAIRING && sub == 0x02) {
    pair_ctx.matched_ch_idx = unifying_channel_to_index(pair_ctx.cur_ch);
    pair_ctx.device_crypto = ((uint32_t)rx[3] << 24) |
                             ((uint32_t)rx[4] << 16) |
                             ((uint32_t)rx[5] << 8)  |
                             ((uint32_t)rx[6]);
    pair_ctx.stage2_ack[0] = rx[0];
    unifying_set_checksum(pair_ctx.stage2_ack, 22);
    unifying_esb_apply_pairing_pipes(3, pair_ctx.cur_ch,
                                     pair_ctx.stage2_ack, NULL);
    pair_ctx.stage = 3;
    pair_ctx.stage_start_ms = now_ms;
    push_pair_evt(UNIFYING_PEVT_STAGE, 3, pair_ctx.cur_ch, len, rx);
    return;
  }

  if (pair_ctx.stage == 3 && cmd == UNIFYING_FRAME_KEEPALIVE && sub == 0x02) {
    pair_ctx.stage_start_ms = now_ms;
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(0, pair_ctx.stage2_ack, 22);
    push_pair_evt(UNIFYING_PEVT_KA, 3, pair_ctx.cur_ch, len, rx);
    return;
  }

  if (pair_ctx.stage == 3 && cmd == UNIFYING_FRAME_PAIRING && sub == 0x03) {
    pair_ctx.stage3_ack[0] = rx[0];
    unifying_set_checksum(pair_ctx.stage3_ack, 22);
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(0, pair_ctx.stage3_ack, 22);
    pair_ctx.stage = 4;
    pair_ctx.got_ka_4003 = false;
    pair_ctx.stage_start_ms = now_ms;
    push_pair_evt(UNIFYING_PEVT_STAGE, 4, pair_ctx.cur_ch, len, rx);
    return;
  }

  if (pair_ctx.stage == 4 && cmd == UNIFYING_FRAME_KEEPALIVE && sub == 0x03) {
    /* Flush TX ACK so upcoming 4F 06 / 0F 06 gets a bare Auto-ACK */
    pair_ctx.got_ka_4003 = true;
    pair_ctx.ka_4003_ms = now_ms;
    unifying_radio_flush_acks();
    push_pair_evt(UNIFYING_PEVT_KA, 4, pair_ctx.cur_ch, len, rx);
    return;
  }

  if (pair_ctx.stage == 4 &&
      (((cmd == UNIFYING_FRAME_PAIR_COMPLETE || cmd == UNIFYING_FRAME_SET_TIMEOUT) && sub == 0x06) ||
       cmd == UNIFYING_FRAME_WAKEUP_SHORT ||
       cmd == UNIFYING_FRAME_WAKEUP_LONG ||
       cmd == UNIFYING_FRAME_ENCRYPTED_KBD ||
       cmd == UNIFYING_FRAME_UNENC_KBD ||
       cmd == UNIFYING_FRAME_MOUSE_12BIT ||
       cmd == UNIFYING_FRAME_MULTIMEDIA)) {
    pair_ctx.ready_to_finalize = true;
    push_pair_evt(UNIFYING_PEVT_DONE, 4, pair_ctx.cur_ch, len, rx);
    return;
  }

  /* Keep the active stage ACK armed on any other unexpected frame */
  if (pair_ctx.stage == 1) {
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(0, pair_ctx.stage1_ack, 22);
  } else if (pair_ctx.stage == 2) {
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(1, pair_ctx.stage1_ack, 22);
    unifying_radio_queue_ack(0, pair_ctx.stage2_ack, 22);
  } else if (pair_ctx.stage == 3) {
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(0, pair_ctx.stage2_ack, 22);
  } else if (pair_ctx.stage == 4 && !pair_ctx.got_ka_4003) {
    unifying_radio_flush_acks();
    unifying_radio_queue_ack(0, pair_ctx.stage3_ack, 22);
  }
}

static void process_unifying_rx_frame(const uint8_t *data, uint8_t length) {
  if (!unifying_verify_checksum(data, length)) {
    return;
  }

  if (pairing_mode) {
    handle_pairing_rx_isr(data, length);
    return;
  }

  last_kbd_activity_ms = k_uptime_get();
  kbd_link_active = true;

  uint8_t frame_type = data[1];
  struct unifying_hid_msg msg = { 0 };

  if (frame_type == UNIFYING_FRAME_ENCRYPTED_KBD && length == 22 && paired_dev.valid) {
    /* Decrypt 0xD3 AES-128 frame using nRF52840 hardware NRF_ECB (~5 us).
     * Safe inside MPSL timeslot where the app owns NRF_ECB exclusively. */
    msg.report_id = INPUT_REP_KBD_ID;
    msg.length = INPUT_REP_KBD_LEN;
    if (nrf52_ecb_decrypt_unifying_kbd(paired_dev.aes_key, data, msg.payload)) {
      k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
    }
  } else if (frame_type == UNIFYING_FRAME_UNENC_KBD && length >= 10) {
    msg.report_id = INPUT_REP_KBD_ID;
    msg.length = INPUT_REP_KBD_LEN;
    msg.payload[0] = data[2];
    msg.payload[1] = 0x00;
    memcpy(&msg.payload[2], &data[3], 6);
    k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
  } else if (frame_type == UNIFYING_FRAME_MOUSE_12BIT && length >= 10) {
    /* Unpack 12-bit signed K400+ trackpad X/Y & vertical scroll wheel */
    uint8_t buttons = data[2] & 0x1F;
    int16_t dx = (int16_t)(data[4] | ((data[5] & 0x0F) << 8));
    if (dx & 0x0800) dx |= (int16_t)0xF000;
    int16_t dy = (int16_t)((data[5] >> 4) | (data[6] << 4));
    if (dy & 0x0800) dy |= (int16_t)0xF000;
    int8_t wheel = (int8_t)data[7];

    msg.report_id = INPUT_REP_MOUSE_ID;
    msg.length = INPUT_REP_MOUSE_LEN;
    msg.payload[0] = buttons;
    msg.payload[1] = (uint8_t)clamp_axis(dx * TRACKPAD_SPEED_SCALE);
    msg.payload[2] = (uint8_t)clamp_axis(dy * TRACKPAD_SPEED_SCALE);
    msg.payload[3] = (uint8_t)clamp_axis(wheel * TRACKPAD_SCROLL_SCALE);
    k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
  } else if (frame_type == UNIFYING_FRAME_MULTIMEDIA && length >= 10) {
    msg.report_id = INPUT_REP_MEDIA_ID;
    msg.length = INPUT_REP_MEDIA_LEN;
    msg.payload[0] = data[2];
    msg.payload[1] = data[3];
    k_msgq_put(&hid_msgq, &msg, K_NO_WAIT);
  } else if (frame_type == UNIFYING_FRAME_WAKEUP_SHORT || frame_type == UNIFYING_FRAME_WAKEUP_LONG) {
    /* Activity marker already updated above to wake BLE in Smart Broadcast mode */
  }
}

/* =============================================================================
 * 4. MPSL TIMESLOT LIFECYCLE: DIRECT NRF_RADIO ESB + BLE 5.0 COEXISTENCE
 * ============================================================================= */
static void mpsl_request_earliest_timeslot(void) {
  if (mpsl_session_id == 0xFFu) {
    return;
  }
  mpsl_timeslot_request_t req = {
    .request_type = MPSL_TIMESLOT_REQ_TYPE_EARLIEST,
    .params.earliest = {
      .hfclk = MPSL_TIMESLOT_HFCLK_CFG_XTAL_GUARANTEED,
      .priority = MPSL_TIMESLOT_PRIORITY_NORMAL,
      .length_us = TIMESLOT_LENGTH_US,
      .timeout_us = TIMESLOT_TIMEOUT_US,
    },
  };
  (void)mpsl_timeslot_request(mpsl_session_id, &req);
}

static void start_esb_for_current_mode(void) {
  uint8_t ch = pairing_mode ? pair_ctx.cur_ch : active_rf_channel;
  unifying_radio_init_prx();

  if (pairing_mode) {
    const uint8_t *p1_ack = (pair_ctx.stage == 2) ? pair_ctx.stage1_ack : NULL;
    const uint8_t *p0_ack = (pair_ctx.stage == 1) ? pair_ctx.stage1_ack
                          : (pair_ctx.stage == 2 || pair_ctx.stage == 3) ? pair_ctx.stage2_ack
                          : (!pair_ctx.got_ka_4003) ? pair_ctx.stage3_ack
                          : NULL;
    unifying_esb_apply_pairing_pipes(pair_ctx.stage, ch, p0_ack, p1_ack);
  } else if (paired_dev.valid) {
    unifying_esb_apply_live_pipes(&paired_dev, ch);
  } else {
    unifying_esb_apply_pairing_pipes(1, ch, NULL, NULL);
  }
  unifying_radio_start_rx();
}

static void handle_radio_end_in_timeslot(void) {
  if (!NRF_RADIO->EVENTS_END) {
    return;
  }
  NRF_RADIO->EVENTS_END = 0;
  NRF_RADIO->INTENCLR = RADIO_INTENCLR_END_Msk;

  if (NRF_RADIO->CRCSTATUS == 1) {
    uint8_t len = g_unifying_rx_buf[0] & 0x3FU;
    uint8_t s1 = g_unifying_rx_buf[1] & 0x07U;
    uint8_t pipe = (uint8_t)(NRF_RADIO->RXMATCH & 0x07U);
    uint8_t pid = (s1 >> 1) & 0x03U;
    uint8_t noack = s1 & 0x01U;

    /* Copy RX payload locally before TX ACK reuses radio pipeline */
    uint8_t rx_copy[32];
    if (len > 32) {
      len = 32;
    }
    if (len > 0) {
      memcpy(rx_copy, (const void *)&g_unifying_rx_buf[2], len);
    }

    /* Send immediate hardware Auto-ACK (+ pre-queued ACK payload if armed) */
    if (!noack) {
      unifying_radio_send_ack_now(pipe, pid);
    }

    /* Process received Unifying packet and update next ACK / pipe config */
    if (len >= 2) {
      process_unifying_rx_frame(rx_copy, len);
    }
  }

  /* Resume PRX listening immediately for the remainder of the timeslot */
  unifying_radio_start_rx();
}

static mpsl_timeslot_signal_return_param_t *mpsl_timeslot_cb(
    mpsl_timeslot_session_id_t session_id, uint32_t signal_type) {
  static mpsl_timeslot_signal_return_param_t ret_param;
  ARG_UNUSED(session_id);
  ret_param.callback_action = MPSL_TIMESLOT_SIGNAL_ACTION_NONE;

  switch (signal_type) {
    case MPSL_TIMESLOT_SIGNAL_START:
      /* Arm TIMER0 compare safety interrupt before releasing RADIO back to BLE */
      NRF_TIMER0->INTENCLR = 0xFFFFFFFFUL;
      NRF_TIMER0->EVENTS_COMPARE[0] = 0;
      NRF_TIMER0->CC[0] = TIMESLOT_LENGTH_US - TIMESLOT_SAFETY_MARGIN_US;
      NRF_TIMER0->INTENSET = TIMER_INTENSET_COMPARE0_Msk;

      start_esb_for_current_mode();
      mpsl_esb_active = true;
      break;

    case MPSL_TIMESLOT_SIGNAL_TIMER0:
      NRF_TIMER0->EVENTS_COMPARE[0] = 0;
      if (mpsl_esb_active) {
        unifying_radio_stop();
        mpsl_esb_active = false;
      }

      /* Schedule next normal ESB RX timeslot immediately after releasing RADIO */
      next_slot_req.request_type = MPSL_TIMESLOT_REQ_TYPE_NORMAL;
      next_slot_req.params.normal.hfclk = MPSL_TIMESLOT_HFCLK_CFG_XTAL_GUARANTEED;
      next_slot_req.params.normal.priority = MPSL_TIMESLOT_PRIORITY_NORMAL;
      next_slot_req.params.normal.distance_us = TIMESLOT_DISTANCE_US;
      next_slot_req.params.normal.length_us = TIMESLOT_LENGTH_US;
      ret_param.params.request.p_next = &next_slot_req;
      ret_param.callback_action = MPSL_TIMESLOT_SIGNAL_ACTION_REQUEST;
      break;

    case MPSL_TIMESLOT_SIGNAL_SESSION_IDLE:
    case MPSL_TIMESLOT_SIGNAL_BLOCKED:
    case MPSL_TIMESLOT_SIGNAL_CANCELLED:
      timeslot_rearm_needed = true;
      break;

    case MPSL_TIMESLOT_SIGNAL_OVERSTAYED:
      if (mpsl_esb_active) {
        unifying_radio_stop();
        mpsl_esb_active = false;
      }
      timeslot_rearm_needed = true;
      ret_param.callback_action = MPSL_TIMESLOT_SIGNAL_ACTION_END;
      break;

    case MPSL_TIMESLOT_SIGNAL_RADIO:
      if (mpsl_esb_active) {
        handle_radio_end_in_timeslot();
      }
      break;

    default:
      break;
  }
  return &ret_param;
}

/* =============================================================================
 * 5. PAIRING STATE MACHINE CONTROL (MAIN THREAD)
 * ============================================================================= */
static void start_pairing_mode(void) {
  unsigned int key = irq_lock();
  unifying_pair_ctx_init(&pair_ctx);
  active_rf_channel = pair_ctx.cur_ch;
  pairing_mode = true;
  irq_unlock(key);

  printk("[PAIR] Scanning 11 official Unifying anchor channels for up to 25s...\\n");
  printk("[PAIR] Turn K400 Plus OFF then ON (or hold pairing button) to pair.\\n");
}

static void finalize_pairing_from_main(const char *reason) {
  unsigned int key = irq_lock();
  pairing_mode = false;

  paired_dev.magic = UNIFYING_NVS_MAGIC;
  paired_dev.valid = 1;
  memcpy(paired_dev.rf_addr, UNIFYING_NEW_SLOT1_ADDR, 5);
  paired_dev.channel_idx = pair_ctx.matched_ch_idx;
  paired_dev.device_pid = pair_ctx.device_pid;

  unifying_derive_aes_key(UNIFYING_NEW_SLOT1_ADDR,
                          pair_ctx.device_pid,
                          UNIFYING_RECEIVER_PID,
                          pair_ctx.device_crypto,
                          UNIFYING_RECEIVER_CRYPTO,
                          paired_dev.aes_key);

  active_rf_channel = UNIFYING_CHANNELS[paired_dev.channel_idx];
  irq_unlock(key);

  unifying_save_paired_to_nvs();
  kbd_link_active = true;
  last_kbd_activity_ms = k_uptime_get();

  printk("[PAIR] Complete (%s)! PID=0x%04X ch=%u addr=%02X:%02X:%02X:%02X:%02X\\n",
         reason, paired_dev.device_pid, active_rf_channel,
         paired_dev.rf_addr[0], paired_dev.rf_addr[1], paired_dev.rf_addr[2],
         paired_dev.rf_addr[3], paired_dev.rf_addr[4]);
}

/* =============================================================================
 * 6. BLE 5.0 CONNECTION & LED STATUS CALLBACKS
 * ============================================================================= */
static void ble_connected_cb(struct bt_conn *conn, uint8_t err) {
  if (err) {
    printk("[BLE] Connection failed (err %u)\\n", err);
    return;
  }
  active_ble_conn = bt_conn_ref(conn);
  ble_adv_running = false;
  (void)bt_hids_connected(&hids_obj, conn);
  printk("[BLE] Host connected.\\n");
}

static void ble_disconnected_cb(struct bt_conn *conn, uint8_t reason) {
  (void)bt_hids_disconnected(&hids_obj, conn);
  if (active_ble_conn) {
    bt_conn_unref(active_ble_conn);
    active_ble_conn = NULL;
  }
  ble_adv_running = false;
  printk("[BLE] Host disconnected (reason 0x%02X).\\n", reason);
}

BT_CONN_CB_DEFINE(conn_callbacks) = {
  .connected = ble_connected_cb,
  .disconnected = ble_disconnected_cb,
};

static const struct bt_data ble_ad[] = {
  BT_DATA_BYTES(BT_DATA_FLAGS, (BT_LE_AD_GENERAL | BT_LE_AD_NO_BREDR)),
  BT_DATA_BYTES(BT_DATA_UUID16_ALL, BT_UUID_16_ENCODE(BT_UUID_HIDS_VAL)),
  BT_DATA_BYTES(BT_DATA_GAP_APPEARANCE, 0xC1, 0x03), /* HID Keyboard */
};

static const struct bt_data ble_sd[] = {
  BT_DATA(BT_DATA_NAME_COMPLETE, BLE_DEVICE_NAME, sizeof(BLE_DEVICE_NAME) - 1),
};

static void ble_start_advertising(void) {
  if (ble_adv_running || active_ble_conn) {
    return;
  }
#ifdef BT_LE_ADV_CONN_FAST_1
  int err = bt_le_adv_start(BT_LE_ADV_CONN_FAST_1, ble_ad, ARRAY_SIZE(ble_ad),
                            ble_sd, ARRAY_SIZE(ble_sd));
#else
  int err = bt_le_adv_start(BT_LE_ADV_CONN, ble_ad, ARRAY_SIZE(ble_ad),
                            ble_sd, ARRAY_SIZE(ble_sd));
#endif
  if (err == 0) {
    ble_adv_running = true;
    printk("[BLE] Advertising as \\"%s\\"\\n", BLE_DEVICE_NAME);
  }
}

static void update_status_led(int64_t now_ms) {
  static int64_t last_blink_ms = 0;
  static bool led_on = false;

  if (pairing_mode) {
    /* Fast blink (100 ms): Pairing Mode */
    if (now_ms - last_blink_ms >= 100) {
      last_blink_ms = now_ms;
      led_on = !led_on;
      gpio_pin_set_dt(&status_led, led_on ? 1 : 0);
    }
  } else if (active_ble_conn) {
    /* Solid ON: BLE Host Connected */
    led_on = true;
    gpio_pin_set_dt(&status_led, 1);
  } else if (ble_adv_running) {
    /* Slow pulse (600 ms): BLE Advertising */
    if (now_ms - last_blink_ms >= 600) {
      last_blink_ms = now_ms;
      led_on = !led_on;
      gpio_pin_set_dt(&status_led, led_on ? 1 : 0);
    }
  } else {
    /* OFF: Idle / Smart BLE Standby */
    led_on = false;
    gpio_pin_set_dt(&status_led, 0);
  }
}

int main(void) {
  int err;

  gpio_pin_configure_dt(&status_led, GPIO_OUTPUT_INACTIVE);
  if (device_is_ready(gpio0_dev)) {
    gpio_pin_configure(gpio0_dev, PAIR_TRIGGER_PIN, GPIO_INPUT | GPIO_PULL_UP);
  }

  err = hid_service_init();
  if (err) {
    printk("[HID] bt_hids_init failed: %d\\n", err);
    return err;
  }

  err = bt_enable(NULL);
  if (err) {
    printk("[BLE] bt_enable failed: %d\\n", err);
    return err;
  }
  settings_load();

#if !BLE_ONLY_WHEN_KBD_ACTIVE
  ble_start_advertising();
#endif

  /* Open MPSL Timeslot session to share nRF52840 RADIO with BLE 5.0 Controller */
  err = mpsl_timeslot_session_open(mpsl_timeslot_cb, &mpsl_session_id);
  if (err) {
    printk("[MPSL] mpsl_timeslot_session_open failed: %d\\n", err);
    return err;
  }

  if (!paired_dev.valid) {
    printk("[BOOT] No paired device in NVS -> starting automatic pairing!\\n");
    start_pairing_mode();
  } else {
    active_rf_channel = UNIFYING_CHANNELS[paired_dev.channel_idx];
  }

  mpsl_request_earliest_timeslot();

  int64_t pair_btn_down_ms = 0;
  int64_t last_hop_ms = k_uptime_get();
  struct unifying_hid_msg msg;
  struct unifying_pair_evt pevt;

  while (1) {
    int64_t now_ms = k_uptime_get();

    /* 1. Re-arm MPSL timeslot session if idle, blocked, cancelled, or overstayed */
    if (timeslot_rearm_needed) {
      timeslot_rearm_needed = false;
      mpsl_request_earliest_timeslot();
    }

    /* 2. Detect 2-second hold on ${config.nrf52PairTriggerPin} -> GND to re-pair */
    if (device_is_ready(gpio0_dev) && !pairing_mode) {
      bool pressed = (gpio_pin_get(gpio0_dev, PAIR_TRIGGER_PIN) == 0);
      if (pressed) {
        if (pair_btn_down_ms == 0) {
          pair_btn_down_ms = now_ms;
        } else if (now_ms - pair_btn_down_ms >= PAIR_HOLD_MS) {
          pair_btn_down_ms = 0;
          start_pairing_mode();
          last_hop_ms = now_ms;
        }
      } else {
        pair_btn_down_ms = 0;
      }
    }

    /* 3. Drain pairing diagnostic events emitted from ISR */
    while (k_msgq_get(&pair_evt_msgq, &pevt, K_NO_WAIT) == 0) {
      if (pevt.evt_type == UNIFYING_PEVT_STAGE) {
        printk("[PAIR] Entered stage %u on ch=%u (len=%u)\\n",
               pevt.stage, pevt.rf_channel, pevt.len);
      } else if (pevt.evt_type == UNIFYING_PEVT_KA) {
        printk("[PAIR] Keep-alive stage %u served on ch=%u\\n",
               pevt.stage, pevt.rf_channel);
      } else if (pevt.evt_type == UNIFYING_PEVT_DONE) {
        printk("[PAIR] Got final 4F 06 / 0F 06 / live frame on ch=%u\\n",
               pevt.rf_channel);
      }
    }

    /* 4. Drive pairing channel sweep, retries, grace completion, and timeout */
    if (pairing_mode) {
      if (pair_ctx.ready_to_finalize) {
        finalize_pairing_from_main("got 4F 06 / live frame");
      } else if (pair_ctx.stage == 4 && pair_ctx.got_ka_4003 &&
                 (now_ms - pair_ctx.ka_4003_ms >= PAIR_STAGE4_GRACE_MS)) {
        finalize_pairing_from_main("40 03 + 400ms grace");
      } else if (now_ms - pair_ctx.pair_start_ms >= PAIR_TIMEOUT_MS) {
        unsigned int key = irq_lock();
        pairing_mode = false;
        active_rf_channel = paired_dev.valid
          ? UNIFYING_CHANNELS[paired_dev.channel_idx]
          : UNIFYING_CHANNELS[0];
        irq_unlock(key);
        printk("[PAIR] Timed out after 25s (hold ${config.nrf52PairTriggerPin}->GND for 2s to retry).\\n");
      } else if (pair_ctx.stage == 1 && (now_ms - last_hop_ms >= PAIR_CH_HOP_MS)) {
        last_hop_ms = now_ms;
        unsigned int key = irq_lock();
        pair_ctx.pair_ch_idx = (pair_ctx.pair_ch_idx + 1) % UNIFYING_PAIRING_CHANNEL_COUNT;
        pair_ctx.cur_ch = UNIFYING_PAIRING_CHANNELS[pair_ctx.pair_ch_idx];
        active_rf_channel = pair_ctx.cur_ch;
        irq_unlock(key);
      } else if (pair_ctx.stage == 2) {
        int64_t stage_age = now_ms - pair_ctx.stage_start_ms;
        if (stage_age > PAIR_STAGE2_RETRY_MS) {
          printk("[PAIR] No 40 01 / 5F 02 after 5s -> resuming Stage 1 sweep.\\n");
          unsigned int key = irq_lock();
          pair_ctx.stage = 1;
          pair_ctx.got_ka_4001 = false;
          pair_ctx.stage_start_ms = now_ms;
          last_hop_ms = now_ms;
          irq_unlock(key);
        } else if (stage_age > PAIR_STAGE2_HOLD_MS && (now_ms - last_hop_ms >= PAIR_CH_HOP_MS)) {
          last_hop_ms = now_ms;
          unsigned int key = irq_lock();
          pair_ctx.pair_ch_idx = (pair_ctx.pair_ch_idx + 1) % UNIFYING_PAIRING_CHANNEL_COUNT;
          pair_ctx.cur_ch = UNIFYING_PAIRING_CHANNELS[pair_ctx.pair_ch_idx];
          active_rf_channel = pair_ctx.cur_ch;
          irq_unlock(key);
        }
      }
    }

    /* 5. Smart BLE Broadcast on-demand advertising & idle disconnect */
#if BLE_ONLY_WHEN_KBD_ACTIVE
    if (kbd_link_active && !active_ble_conn && !ble_adv_running) {
      ble_start_advertising();
    } else if (kbd_link_active &&
               (now_ms - last_kbd_activity_ms >= (int64_t)KBD_IDLE_DISCONNECT_MS)) {
      kbd_link_active = false;
      if (active_ble_conn) {
        bt_conn_disconnect(active_ble_conn, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
      }
      if (ble_adv_running) {
        bt_le_adv_stop();
        ble_adv_running = false;
      }
    }
#else
    if (!active_ble_conn && !ble_adv_running) {
      ble_start_advertising();
    }
#endif

    /* 6. Forward decrypted K400+ reports over BLE GATT HID Notifications */
    if (k_msgq_get(&hid_msgq, &msg, K_MSEC(10)) == 0 && active_ble_conn) {
      unifying_bt_hids_notify(active_ble_conn, msg.report_id, msg.payload, msg.length);
    }

    update_status_led(now_ms);
  }
  return 0;
}
`;

    const nrf52ProtocolH = `/**
 * src/unifying_esb_mpsl.h
 * Nordic nRF52840 Logitech Unifying ESB, 4-Stage Pairing & Hardware NRF_ECB AES-128
 *
 * No external NRF24L01+ chip required — directly drives nRF52840 NRF_RADIO + NRF_ECB!
 *
 * IMPORTANT ADDRESS BYTE ORDER NOTE:
 *  Nordic ESB's addr_conv() passes base_addr[0..3] in MSB-first natural order
 *  (matching Logitech sniffer dumps like BB:0A:DC:A5:75 -> base={0xBB,0x0A,0xDC,0xA5},
 *  prefix=0x75). Do NOT reverse the bytes as Arduino TMRh20 RF24 requires.
 */

#pragma once
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <nrfx.h>
#include <zephyr/kernel.h>

#define UNIFYING_NVS_MAGIC            0x554E4931UL  /* "UNI1" */
#define UNIFYING_RECEIVER_PID         0x8808U
#define UNIFYING_RECEIVER_CRYPTO      0x1A2B3C4DUL

/* Logitech Unifying RF Frame Types (Byte 1 of ESB Payload) */
#define UNIFYING_FRAME_PAIR_COMPLETE  0x0F
#define UNIFYING_FRAME_KEEPALIVE      0x40
#define UNIFYING_FRAME_SET_TIMEOUT    0x4F
#define UNIFYING_FRAME_WAKEUP_SHORT   0x50
#define UNIFYING_FRAME_WAKEUP_LONG    0x51
#define UNIFYING_FRAME_PAIRING        0x5F
#define UNIFYING_FRAME_UNENC_KBD      0xC1
#define UNIFYING_FRAME_MOUSE_12BIT    0xC2
#define UNIFYING_FRAME_MULTIMEDIA     0xC3
#define UNIFYING_FRAME_ENCRYPTED_KBD  0xD3

/* Pairing diagnostic event types pushed from ISR -> main thread */
#define UNIFYING_PEVT_STAGE           1
#define UNIFYING_PEVT_KA              2
#define UNIFYING_PEVT_DONE            3

/* Natural MSB-first Unifying addresses for Nordic ESB */
static const uint8_t UNIFYING_PAIRING_ADDR[5]   = { 0xBB, 0x0A, 0xDC, 0xA5, 0x75 };
static const uint8_t UNIFYING_NEW_SLOT1_ADDR[5] = { 0xE7, 0xA4, 0x3C, 0x71, 0x01 };

/* Official 25-Channel Logitech Unifying 2.4 GHz Table (2400 + ch MHz) */
#define UNIFYING_CHANNEL_COUNT         25
#define UNIFYING_PAIRING_CHANNEL_COUNT 11

static const uint8_t UNIFYING_CHANNELS[UNIFYING_CHANNEL_COUNT] = {
   5,  8, 11, 14, 17, 20, 23, 26, 29,
  32, 35, 38, 41, 44, 47, 50, 53, 56,
  59, 62, 65, 68, 71, 74, 77
};

/* Official 11 Primary Pairing / Anchor Channels used by Unifying Receivers */
static const uint8_t UNIFYING_PAIRING_CHANNELS[UNIFYING_PAIRING_CHANNEL_COUNT] = {
   5,  8, 17, 32, 35, 41, 44, 62, 65, 71, 74
};

/* Official Logitech Unifying AES-128 Key Derivation Tables (decrazyo/unifying) */
static const uint8_t UNIFYING_AES_KEY_INDEX[16] = {
  0x07, 0x01, 0x00, 0x03, 0x0A, 0x02, 0x09, 0x0E,
  0x08, 0x06, 0x0C, 0x05, 0x0D, 0x0F, 0x04, 0x0B
};

static const uint8_t UNIFYING_AES_KEY_BITMASK[16] = {
  0xFF, 0x00, 0xFF, 0xFF, 0xFF, 0x00, 0xAA, 0xFF,
  0xFF, 0xFF, 0x00, 0xFF, 0xFF, 0xAA, 0xFF, 0xFF
};

struct unifying_paired_state {
  uint32_t magic;
  uint8_t valid;
  uint8_t rf_addr[5];   /* Assigned MSB-first 5-byte working RF address */
  uint8_t aes_key[16];  /* Derived 16-byte AES-128 Counter Mode key */
  uint8_t channel_idx;  /* Index 0..24 into UNIFYING_CHANNELS */
  uint16_t device_pid;  /* e.g. 0x404D for Logitech K400 Plus */
};

struct unifying_hid_msg {
  uint8_t report_id;
  uint8_t payload[8];
  uint8_t length;
};

struct unifying_pair_evt {
  uint8_t evt_type;
  uint8_t stage;
  uint8_t rf_channel;
  uint8_t len;
  uint8_t data[22];
};

struct unifying_pair_ctx {
  uint8_t stage;
  uint8_t pair_ch_idx;
  uint8_t cur_ch;
  uint8_t matched_ch_idx;
  uint16_t device_pid;
  uint32_t device_crypto;
  bool got_ka_4001;
  bool got_ka_4003;
  volatile bool ready_to_finalize;
  int64_t pair_start_ms;
  int64_t stage_start_ms;
  int64_t ka_4003_ms;
  uint8_t stage1_ack[22];
  uint8_t stage2_ack[22];
  uint8_t stage3_ack[22];
};

static inline uint8_t unifying_channel_to_index(uint8_t rf_ch) {
  for (uint8_t i = 0; i < UNIFYING_CHANNEL_COUNT; i++) {
    if (UNIFYING_CHANNELS[i] == rf_ch) {
      return i;
    }
  }
  return 0;
}

static inline bool unifying_verify_checksum(const uint8_t *buf, size_t len) {
  if (len < 2) return false;
  uint8_t sum = 0;
  for (size_t i = 0; i < len; i++) {
    sum += buf[i];
  }
  return (sum == 0);
}

static inline void unifying_set_checksum(uint8_t *buf, size_t len) {
  if (len < 2) return;
  uint8_t sum = 0;
  for (size_t i = 0; i < len - 1; i++) {
    sum += buf[i];
  }
  buf[len - 1] = (uint8_t)((0x100U - sum) & 0xFFU);
}

/**
 * Derive the 16-byte Logitech Unifying AES-128 key from the 5 pairing fields.
 *   proto[0..3]  : base_address (first 4 bytes of assigned RF address, MSB-first)
 *   proto[4..5]  : device_pid (big-endian, e.g. 0x404D for K400 Plus)
 *   proto[6..7]  : receiver_pid (big-endian, 0x8808)
 *   proto[8..11] : device_crypto (big-endian, from 5F 02 bytes 3..6)
 *   proto[12..15]: receiver_crypto (big-endian, 0x1A2B3C4D from 1F 02 bytes 3..6)
 */
static inline void unifying_derive_aes_key(
    const uint8_t base_address[4],
    uint16_t device_pid,
    uint16_t receiver_pid,
    uint32_t device_crypto,
    uint32_t receiver_crypto,
    uint8_t out_key[16]) {
  uint8_t proto[16];
  memcpy(&proto[0], base_address, 4);
  proto[4]  = (uint8_t)(device_pid >> 8);
  proto[5]  = (uint8_t)(device_pid & 0xFF);
  proto[6]  = (uint8_t)(receiver_pid >> 8);
  proto[7]  = (uint8_t)(receiver_pid & 0xFF);
  proto[8]  = (uint8_t)(device_crypto >> 24);
  proto[9]  = (uint8_t)(device_crypto >> 16);
  proto[10] = (uint8_t)(device_crypto >> 8);
  proto[11] = (uint8_t)(device_crypto & 0xFF);
  proto[12] = (uint8_t)(receiver_crypto >> 24);
  proto[13] = (uint8_t)(receiver_crypto >> 16);
  proto[14] = (uint8_t)(receiver_crypto >> 8);
  proto[15] = (uint8_t)(receiver_crypto & 0xFF);

  for (int i = 0; i < 16; i++) {
    out_key[i] = (uint8_t)(~(proto[UNIFYING_AES_KEY_INDEX[i]] ^ UNIFYING_AES_KEY_BITMASK[i]));
  }
}

static inline void unifying_pair_ctx_init(struct unifying_pair_ctx *ctx) {
  memset(ctx, 0, sizeof(*ctx));
  ctx->stage = 1;
  ctx->pair_ch_idx = 0;
  ctx->cur_ch = UNIFYING_PAIRING_CHANNELS[0];
  ctx->matched_ch_idx = unifying_channel_to_index(ctx->cur_ch);
  ctx->pair_start_ms = k_uptime_get();
  ctx->stage_start_ms = ctx->pair_start_ms;

  /* Pre-build Stage 1 ACK (1F 01) */
  ctx->stage1_ack[0]  = 0x00;
  ctx->stage1_ack[1]  = 0x1F;
  ctx->stage1_ack[2]  = 0x01;
  memcpy(&ctx->stage1_ack[3], UNIFYING_NEW_SLOT1_ADDR, 5);
  ctx->stage1_ack[8]  = 0x08;
  ctx->stage1_ack[9]  = (uint8_t)(UNIFYING_RECEIVER_PID >> 8);
  ctx->stage1_ack[10] = (uint8_t)(UNIFYING_RECEIVER_PID & 0xFF);
  ctx->stage1_ack[11] = 0x04;
  ctx->stage1_ack[12] = 0x01;
  ctx->stage1_ack[13] = 0x01;
  ctx->stage1_ack[14] = 0x0D;
  unifying_set_checksum(ctx->stage1_ack, 22);

  /* Pre-build Stage 2 ACK (1F 02) */
  ctx->stage2_ack[0] = 0x00;
  ctx->stage2_ack[1] = 0x1F;
  ctx->stage2_ack[2] = 0x02;
  ctx->stage2_ack[3] = (uint8_t)(UNIFYING_RECEIVER_CRYPTO >> 24);
  ctx->stage2_ack[4] = (uint8_t)(UNIFYING_RECEIVER_CRYPTO >> 16);
  ctx->stage2_ack[5] = (uint8_t)(UNIFYING_RECEIVER_CRYPTO >> 8);
  ctx->stage2_ack[6] = (uint8_t)(UNIFYING_RECEIVER_CRYPTO & 0xFF);
  unifying_set_checksum(ctx->stage2_ack, 22);

  /* Pre-build Stage 3 ACK (1F 03) */
  ctx->stage3_ack[0] = 0x00;
  ctx->stage3_ack[1] = 0x1F;
  ctx->stage3_ack[2] = 0x03;
  unifying_set_checksum(ctx->stage3_ack, 22);
}

/**
 * Hardware-accelerated AES-128 ECB Counter Block decryption using nRF52840's
 * built-in NRF_ECB peripheral (~5 us latency). Must run inside an active MPSL
 * timeslot so NRF_ECB does not collide with BLE link-layer encryption.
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

  /* Logitech Unifying 16-byte Counter Block ("little_known") */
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

/* Direct NRF_RADIO 2 Mbps Enhanced ShockBurst DPL PRX buffers & ACK queues.
 * Runs exclusively inside MPSL timeslots (zero CONFIG_ESB / RADIO_IRQn conflict). */
static uint8_t g_unifying_rx_buf[36] __attribute__((aligned(4)));
static uint8_t g_unifying_tx_buf[36] __attribute__((aligned(4)));
static uint8_t g_unifying_ack_data[2][32];
static uint8_t g_unifying_ack_len[2];

static inline uint8_t unifying_bit_rev8(uint8_t b) {
  b = (uint8_t)(((b & 0xF0U) >> 4) | ((b & 0x0FU) << 4));
  b = (uint8_t)(((b & 0xCCU) >> 2) | ((b & 0x33U) << 2));
  b = (uint8_t)(((b & 0xAAU) >> 1) | ((b & 0x55U) << 1));
  return b;
}

static inline uint32_t unifying_bswap32(uint32_t v) {
  return ((v & 0xFF000000UL) >> 24) |
         ((v & 0x00FF0000UL) >> 8)  |
         ((v & 0x0000FF00UL) << 8)  |
         ((v & 0x000000FFUL) << 24);
}

/* Matches Nordic nrf_esb.c addr_conv() bit-for-bit for nRF24L01+ on-air order */
static inline uint32_t unifying_addr_conv(const uint8_t base4[4]) {
  uint32_t inp = ((uint32_t)base4[3] << 24) | ((uint32_t)base4[2] << 16) |
                 ((uint32_t)base4[1] << 8)  | ((uint32_t)base4[0]);
  inp = (inp & 0xF0F0F0F0UL) >> 4 | (inp & 0x0F0F0F0FUL) << 4;
  inp = (inp & 0xCCCCCCCCUL) >> 2 | (inp & 0x33333333UL) << 2;
  inp = (inp & 0xAAAAAAAAUL) >> 1 | (inp & 0x55555555UL) << 1;
  return unifying_bswap32(inp);
}

static inline void unifying_radio_flush_acks(void) {
  g_unifying_ack_len[0] = 0;
  g_unifying_ack_len[1] = 0;
}

static inline void unifying_radio_queue_ack(uint8_t pipe, const uint8_t *data, uint8_t len) {
  if (pipe > 1 || !data || len == 0 || len > 32) {
    return;
  }
  memcpy(g_unifying_ack_data[pipe], data, len);
  g_unifying_ack_len[pipe] = len;
}

static inline void unifying_radio_stop(void) {
  NRF_RADIO->INTENCLR = 0xFFFFFFFFUL;
  NRF_RADIO->SHORTS = 0;
  NRF_RADIO->EVENTS_DISABLED = 0;
  NRF_RADIO->TASKS_DISABLE = 1;
  uint32_t guard = 4000U;
  while (NRF_RADIO->EVENTS_DISABLED == 0 && --guard > 0U) {
    /* Wait for hardware radio disable */
  }
  NRF_RADIO->EVENTS_END = 0;
  NRF_RADIO->EVENTS_READY = 0;
  NRF_RADIO->EVENTS_DISABLED = 0;
}

static inline void unifying_radio_init_prx(void) {
  NRF_RADIO->POWER = 1;
  unifying_radio_stop();

  NRF_RADIO->MODE = (RADIO_MODE_MODE_Nrf_2Mbit << RADIO_MODE_MODE_Pos);
  NRF_RADIO->MODECNF0 = (RADIO_MODECNF0_RU_Fast << RADIO_MODECNF0_RU_Pos) |
                        (RADIO_MODECNF0_DTX_Center << RADIO_MODECNF0_DTX_Pos);
  NRF_RADIO->TXPOWER = (RADIO_TXPOWER_TXPOWER_Pos4dBm << RADIO_TXPOWER_TXPOWER_Pos);
  NRF_RADIO->TIFS = 150U;

  /* Enhanced ShockBurst DPL framing: 6-bit LENGTH, 0-bit S0, 3-bit S1 (PID + NO_ACK) */
  NRF_RADIO->PCNF0 = (6UL << RADIO_PCNF0_LFLEN_Pos) |
                     (0UL << RADIO_PCNF0_S0LEN_Pos) |
                     (3UL << RADIO_PCNF0_S1LEN_Pos) |
                     (RADIO_PCNF0_S1INCL_Include << RADIO_PCNF0_S1INCL_Pos);

  /* 4-byte BASE + 1-byte PREFIX = 5-byte address, Big-Endian (nRF24L01+), no whitening */
  NRF_RADIO->PCNF1 = (32UL << RADIO_PCNF1_MAXLEN_Pos) |
                     (0UL << RADIO_PCNF1_STATLEN_Pos) |
                     (4UL << RADIO_PCNF1_BALEN_Pos) |
                     (RADIO_PCNF1_ENDIAN_Big << RADIO_PCNF1_ENDIAN_Pos) |
                     (RADIO_PCNF1_WHITEEN_Disabled << RADIO_PCNF1_WHITEEN_Pos);

  /* 16-bit CCITT CRC including address bytes (matching nRF24L01+ hardware CRC) */
  NRF_RADIO->CRCCNF = (RADIO_CRCCNF_LEN_Two << RADIO_CRCCNF_LEN_Pos) |
                      (RADIO_CRCCNF_SKIPADDR_Include << RADIO_CRCCNF_SKIPADDR_Pos);
  NRF_RADIO->CRCPOLY = 0x11021UL;
  NRF_RADIO->CRCINIT = 0xFFFFUL;
}

static inline void unifying_radio_start_rx(void) {
  NRF_RADIO->PACKETPTR = (uint32_t)g_unifying_rx_buf;
  NRF_RADIO->SHORTS = RADIO_SHORTS_READY_START_Msk | RADIO_SHORTS_END_DISABLE_Msk;
  NRF_RADIO->EVENTS_END = 0;
  NRF_RADIO->EVENTS_READY = 0;
  NRF_RADIO->EVENTS_DISABLED = 0;
  NRF_RADIO->INTENSET = RADIO_INTENSET_END_Msk;
  NRF_RADIO->TASKS_RXEN = 1;
}

static inline void unifying_radio_send_ack_now(uint8_t pipe, uint8_t pid) {
  uint8_t ack_len = (pipe <= 1) ? g_unifying_ack_len[pipe] : 0;
  g_unifying_tx_buf[0] = ack_len;
  g_unifying_tx_buf[1] = (uint8_t)((pid & 0x03U) << 1);
  if (ack_len > 0) {
    memcpy(&g_unifying_tx_buf[2], g_unifying_ack_data[pipe], ack_len);
  }

  uint32_t guard = 4000U;
  while (NRF_RADIO->EVENTS_DISABLED == 0 && --guard > 0U) {
    /* Wait for END_DISABLE shortcut to complete */
  }

  NRF_RADIO->TXADDRESS = pipe & 0x07U;
  NRF_RADIO->PACKETPTR = (uint32_t)g_unifying_tx_buf;
  NRF_RADIO->SHORTS = RADIO_SHORTS_READY_START_Msk | RADIO_SHORTS_END_DISABLE_Msk;
  NRF_RADIO->EVENTS_END = 0;
  NRF_RADIO->EVENTS_DISABLED = 0;
  NRF_RADIO->TASKS_TXEN = 1;

  guard = 25000U;
  while (NRF_RADIO->EVENTS_DISABLED == 0 && --guard > 0U) {
    /* Complete ACK TX (~150-240 us max) before re-entering PRX */
  }
  NRF_RADIO->EVENTS_END = 0;
  NRF_RADIO->EVENTS_DISABLED = 0;
}

static inline void unifying_esb_apply_pairing_pipes(
    uint8_t stage, uint8_t rf_ch,
    const uint8_t *pipe0_ack22, const uint8_t *pipe1_ack22) {
  uint32_t prefix0 = 0;

  if (stage == 1) {
    NRF_RADIO->BASE0 = unifying_addr_conv(UNIFYING_PAIRING_ADDR);
    prefix0 = unifying_bit_rev8(UNIFYING_PAIRING_ADDR[4]);
    NRF_RADIO->PREFIX0 = prefix0;
    NRF_RADIO->RXADDRESSES = (1UL << 0);
  } else if (stage == 2) {
    /* Pipe 0: assigned Slot 1 (E7:A4:3C:71:01); Pipe 1: Pairing addr (BB:0A:DC:A5:75) */
    NRF_RADIO->BASE0 = unifying_addr_conv(UNIFYING_NEW_SLOT1_ADDR);
    NRF_RADIO->BASE1 = unifying_addr_conv(UNIFYING_PAIRING_ADDR);
    prefix0 = unifying_bit_rev8(UNIFYING_NEW_SLOT1_ADDR[4]) |
              ((uint32_t)unifying_bit_rev8(UNIFYING_PAIRING_ADDR[4]) << 8);
    NRF_RADIO->PREFIX0 = prefix0;
    NRF_RADIO->RXADDRESSES = (1UL << 0) | (1UL << 1);
  } else {
    NRF_RADIO->BASE0 = unifying_addr_conv(UNIFYING_NEW_SLOT1_ADDR);
    prefix0 = unifying_bit_rev8(UNIFYING_NEW_SLOT1_ADDR[4]);
    NRF_RADIO->PREFIX0 = prefix0;
    NRF_RADIO->RXADDRESSES = (1UL << 0);
  }

  NRF_RADIO->FREQUENCY = rf_ch;

  unifying_radio_flush_acks();
  if (stage == 2 && pipe1_ack22) {
    unifying_radio_queue_ack(1, pipe1_ack22, 22);
  }
  if (pipe0_ack22) {
    unifying_radio_queue_ack(0, pipe0_ack22, 22);
  }
}

static inline void unifying_esb_apply_live_pipes(
    const struct unifying_paired_state *dev, uint8_t rf_ch) {
  uint32_t base_conv = unifying_addr_conv(dev->rf_addr);

  /* Pipe 0: Assigned Slot (:01); Pipe 1: Receiver Base wake-up (:00) */
  NRF_RADIO->BASE0 = base_conv;
  NRF_RADIO->BASE1 = base_conv;
  NRF_RADIO->PREFIX0 = unifying_bit_rev8(dev->rf_addr[4]) |
                       ((uint32_t)unifying_bit_rev8(0x00U) << 8);
  NRF_RADIO->RXADDRESSES = (1UL << 0) | (1UL << 1);
  NRF_RADIO->FREQUENCY = rf_ch;
  unifying_radio_flush_acks();
}

/* Implemented in src/main.c via bt_hids_inp_rep_send() */
void unifying_bt_hids_notify(struct bt_conn *conn, uint8_t report_id,
                             const uint8_t *data, uint8_t len);
`;

    const prjConf = `# prj.conf — nRF Connect SDK (Zephyr RTOS) for SuperMini nRF52840
# Target: promicro_nrf52840/nrf52840/uf2 (Zero External Modules: Native ESB + BLE 5.0 MPSL)
# Build : west build -p always -b promicro_nrf52840/nrf52840/uf2 --no-sysbuild

# Bluetooth Low Energy 5.0 Composite HID Peripheral (SoftDevice Controller)
CONFIG_BT=y
CONFIG_BT_PERIPHERAL=y
CONFIG_BT_LL_SOFTDEVICE=y
CONFIG_BT_SMP=y
CONFIG_BT_BONDABLE=y
CONFIG_BT_SETTINGS=y
CONFIG_BT_DEVICE_NAME="${config.bleDeviceName}"
CONFIG_BT_DEVICE_APPEARANCE=961
CONFIG_BT_CONN_CTX=y
CONFIG_BT_CONN_CTX_MEM_BUF_ALIGN=4
CONFIG_BT_HIDS=y
CONFIG_BT_HIDS_MAX_CLIENT_COUNT=1
CONFIG_BT_HIDS_INPUT_REP_MAX=3
CONFIG_BT_HIDS_OUTPUT_REP_MAX=0
CONFIG_BT_HIDS_FEATURE_REP_MAX=0
CONFIG_BT_HIDS_ATTR_MAX=50
CONFIG_BT_HIDS_DEFAULT_PERM_RW_ENCRYPT=y
CONFIG_BT_GATT_CHRC_POOL_SIZE=16
CONFIG_BT_DIS=y
CONFIG_BT_DIS_PNP=y
${nrf52TxKconfig}

# Nordic MPSL Multiprotocol Radio Timeslot (drives NRF_RADIO directly for Unifying 2 Mbps ESB;
# avoids CONFIG_ESB's MPSL_FEM_ONLY / mpsl_work_q / RADIO_IRQn conflict with BLE 5.0)
CONFIG_MPSL=y
CONFIG_MPSL_TIMESLOT_SESSION_COUNT=1

# Optional NCS coexistence tuning if you observe BLE/timeslot scheduling pressure:
# CONFIG_BT_CTLR_SDC_MAX_CONN_EVENT_LEN_DEFAULT=7500

# Persistent NVS Storage for Paired K400 Plus 16-Byte AES Key & BLE Bonds
CONFIG_FLASH=y
CONFIG_FLASH_MAP=y
CONFIG_NVS=y
CONFIG_SETTINGS=y
CONFIG_SETTINGS_NVS=y

# GPIO (LED0 P0.15 + Re-Pair Trigger ${config.nrf52PairTriggerPin}) & Diagnostics
CONFIG_GPIO=y
CONFIG_PRINTK=y
CONFIG_SERIAL=y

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
        title: 'Unifying Pairing, NRF_ECB AES-128 & ESB Header',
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
 * Composite BLE 5.0 HID Descriptor (Android, iOS/iPadOS, Windows, macOS, Linux)
 * Combines:
 *  - Report ID 0x01: 6KRO Keyboard (8 bytes)
 *  - Report ID 0x02: Trackpad Relative Mouse + Vertical Scroll Wheel (4 bytes)
 *  - Report ID 0x03: 16-bit Media & Navigation Consumer Control (2 bytes)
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

  if (isNrf24Multi) {
    const unifyingMultiRfHeader = `/**
 * unifying_multi_rf_protocol.h
 * Multi-Device Logitech Unifying 2.4 GHz 6-Pipe Hardware MultiCeiver + Per-Slot AES-128
 * Supports up to 5 simultaneous Logitech Unifying devices (Keyboards, Mice, Trackpads, Numpads)
 * on a single NRF24L01+ module alongside Pipe 1 (:00 Receiver Base Wake-Up Pipe).
 *
 * Target Hardware: ESP32-S3-Zero (mbedtls hardware AES) + 8-Pin NRF24L01+
 */

#pragma once
#include <Arduino.h>
#include "mbedtls/aes.h"

#define MAX_UNIFYING_SLOTS             5
#define UNIFYING_CHANNEL_COUNT         25
#define UNIFYING_PAIRING_CHANNEL_COUNT 11

// Global Logitech Unifying Pairing Address (BB:0A:DC:A5:75)
static const uint8_t UNIFYING_PAIRING_ADDR[5]     = { 0xBB, 0x0A, 0xDC, 0xA5, 0x75 };
static const uint8_t UNIFYING_PAIRING_ADDR_LSB[5] = { 0x75, 0xA5, 0xDC, 0x0A, 0xBB };

// Shared 4-Byte Receiver Base Address (MSB: E7:A4:3C:71)
// Devices 1..5 receive suffixes 0x01..0x05; Pipe 1 listens on Base 0x00 (LSB: 00:71:3C:A4:E7)
static const uint8_t UNIFYING_BASE_ADDR_MSB[4]    = { 0xE7, 0xA4, 0x3C, 0x71 };

static const uint8_t UNIFYING_CHANNELS[UNIFYING_CHANNEL_COUNT] = {
   5,  8, 11, 14, 17, 20, 23, 26, 29,
  32, 35, 38, 41, 44, 47, 50, 53, 56,
  59, 62, 65, 68, 71, 74, 77
};

static const uint8_t UNIFYING_PAIRING_CHANNELS[UNIFYING_PAIRING_CHANNEL_COUNT] = {
   5,  8, 17, 32, 35, 41, 44, 62, 65, 71, 74
};

static inline uint8_t unifyingChannelToIndex(uint8_t rfCh) {
  for (uint8_t i = 0; i < UNIFYING_CHANNEL_COUNT; i++) {
    if (UNIFYING_CHANNELS[i] == rfCh) return i;
  }
  return 2; // Default anchor index (ch 11 / 17 fallback)
}

// Logitech Unifying RF Frame Types (Byte 1 of ESB Payload)
#define UNIFYING_FRAME_PAIR_COMPLETE  0x0F
#define UNIFYING_FRAME_KEEPALIVE      0x40
#define UNIFYING_FRAME_SET_TIMEOUT    0x4F
#define UNIFYING_FRAME_WAKEUP_SHORT   0x50
#define UNIFYING_FRAME_WAKEUP_LONG    0x51
#define UNIFYING_FRAME_PAIRING        0x5F
#define UNIFYING_FRAME_UNENC_KBD      0xC1
#define UNIFYING_FRAME_MOUSE_12BIT    0xC2
#define UNIFYING_FRAME_MULTIMEDIA     0xC3
#define UNIFYING_FRAME_ENCRYPTED_KBD  0xD3

// Logitech Unifying Device Type nibble (from 5F 01 byte 13)
#define UNIFYING_DEV_UNKNOWN          0x00
#define UNIFYING_DEV_KEYBOARD         0x01
#define UNIFYING_DEV_MOUSE            0x02
#define UNIFYING_DEV_NUMPAD           0x03
#define UNIFYING_DEV_PRESENTER        0x04
#define UNIFYING_DEV_TRACKBALL        0x08
#define UNIFYING_DEV_TOUCHPAD         0x09

static inline bool isStandaloneMouseDevice(uint8_t devType) {
  return (devType == UNIFYING_DEV_MOUSE || devType == UNIFYING_DEV_TRACKBALL);
}

struct UnifyingDeviceSlot {
  bool active;
  uint8_t slotSuffix;    // 0x01 .. 0x05
  uint8_t devType;       // UNIFYING_DEV_KEYBOARD (0x01), UNIFYING_DEV_MOUSE (0x02), etc.
  uint16_t devicePid;    // e.g. 0x404D (K400 Plus), 0x4051 (M510), 0x101B (M705)
  uint32_t serial;       // 4-byte unique hardware serial from 5F 02 bytes 7..10
  uint8_t aesKey[16];    // Derived 16-byte AES-128 Counter Mode key
};

struct UnifyingMultiHubState {
  uint8_t anchorChIdx;   // Shared stationary Unifying channel index (0..24)
  uint8_t pairedCount;   // Number of active slots (0..5)
  UnifyingDeviceSlot slots[MAX_UNIFYING_SLOTS];
};

// Build 5-byte MSB or RF24 LSB address for a given suffix (0x00 = Base, 0x01..0x05 = Slots 1..5)
static inline void buildUnifyingAddrMsb(uint8_t suffix, uint8_t outMsb[5]) {
  outMsb[0] = UNIFYING_BASE_ADDR_MSB[0];
  outMsb[1] = UNIFYING_BASE_ADDR_MSB[1];
  outMsb[2] = UNIFYING_BASE_ADDR_MSB[2];
  outMsb[3] = UNIFYING_BASE_ADDR_MSB[3];
  outMsb[4] = suffix;
}

static inline void buildUnifyingAddrLsb(uint8_t suffix, uint8_t outLsb[5]) {
  outLsb[0] = suffix;
  outLsb[1] = UNIFYING_BASE_ADDR_MSB[3];
  outLsb[2] = UNIFYING_BASE_ADDR_MSB[2];
  outLsb[3] = UNIFYING_BASE_ADDR_MSB[1];
  outLsb[4] = UNIFYING_BASE_ADDR_MSB[0];
}

static inline bool unifyingVerifyChecksum(const uint8_t* buf, size_t len) {
  if (len < 2) return false;
  uint8_t sum = 0;
  for (size_t i = 0; i < len; i++) sum += buf[i];
  return (sum == 0);
}

static inline void unifyingSetChecksum(uint8_t* buf, size_t len) {
  uint8_t sum = 0;
  for (size_t i = 0; i < len - 1; i++) sum += buf[i];
  buf[len - 1] = static_cast<uint8_t>((0x100 - sum) & 0xFF);
}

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

static inline bool decryptUnifyingKeyboardFrame(
  const uint8_t aesKey[16],
  const uint8_t frame22[22],
  uint8_t outHidKbd8[8]
) {
  if (!unifyingVerifyChecksum(frame22, 22)) return false;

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

  if ((frame22[9] ^ keystream[7]) != 0xC9) return false;

  outHidKbd8[0] = frame22[2] ^ keystream[0];
  outHidKbd8[1] = 0x00;
  for (int i = 0; i < 6; i++) {
    outHidKbd8[2 + i] = frame22[3 + i] ^ keystream[1 + i];
  }
  return true;
}
`;

    const mainMultiNrfSketch = `/**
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
 *  - NRF24 Pin 3 (CE  - Orange)                         -> ESP32-S3-Zero Pad GPIO ${config.nrfCeGpio}
 *  - NRF24 Pin 4 (CSN - Yellow)                         -> ESP32-S3-Zero Pad GPIO ${config.nrfCsnGpio}
 *  - NRF24 Pin 5 (SCK - Green)                          -> ESP32-S3-Zero Pad GPIO ${config.nrfSckGpio}
 *  - NRF24 Pin 6 (MOSI - Blue)                          -> ESP32-S3-Zero Pad GPIO ${config.nrfMosiGpio}
 *  - NRF24 Pin 7 (MISO - Purple)                        -> ESP32-S3-Zero Pad GPIO ${config.nrfMisoGpio}
 *  - NRF24 Pin 8 (IRQ - White)                          -> ESP32-S3-Zero Pad GPIO ${config.nrfIrqGpio}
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
#define NRF_CE_GPIO              ${config.nrfCeGpio}
#define NRF_CSN_GPIO             ${config.nrfCsnGpio}
#define NRF_SCK_GPIO             ${config.nrfSckGpio}
#define NRF_MOSI_GPIO            ${config.nrfMosiGpio}
#define NRF_MISO_GPIO            ${config.nrfMisoGpio}
#define NRF_IRQ_GPIO             ${config.nrfIrqGpio}

#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0

#define BTN_ADD_DEVICE_HOLD_MS   2000UL   // 2-second press -> Add another Unifying device
#define BTN_FORGET_ALL_HOLD_MS   10000UL  // 10-second press -> Forget all paired devices
#define PAIRING_WINDOW_MS        60000UL  // 60-second window when adding a device

#define BLE_DEVICE_NAME          "${config.bleDeviceName}"
#define BLE_TX_POWER_LEVEL       ${pwrMacro}  // ${
      config.bleTxPowerDbm >= 0 ? `+${config.bleTxPowerDbm}` : config.bleTxPowerDbm
    } dBm
#define BLE_ONLY_WHEN_KBD_ACTIVE ${config.bleOnlyWhenDeviceActive ? '1' : '0'}
#define KBD_IDLE_DISCONNECT_MS   ${config.bleIdleDisconnectSec * 1000}UL
#define TRACKPAD_SPEED_SCALE     ${config.trackpadSpeedMultiplier.toFixed(2)}f
#define MOUSE_SPEED_SCALE        ${config.mouseSpeedMultiplier.toFixed(2)}f
#define TRACKPAD_SCROLL_SCALE    ${(
      config.scrollMultiplier * (config.invertScroll ? -1 : 1)
    ).toFixed(2)}f
#define ENABLE_RGB_DIAGNOSTICS   ${config.enableRgbStatusLed ? '1' : '0'}
#define RGB_MAX_BRIGHTNESS       ${config.rgbBrightness}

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
  Serial.printf("[HUB] Active Unifying devices: %u/%u | Anchor Channel: %u\\n",
                hubState.pairedCount, MAX_UNIFYING_SLOTS,
                UNIFYING_CHANNELS[hubState.anchorChIdx]);
  for (uint8_t i = 0; i < MAX_UNIFYING_SLOTS; i++) {
    if (hubState.slots[i].active) {
      const UnifyingDeviceSlot& s = hubState.slots[i];
      Serial.printf("  -> Slot %u (:%02X) | PID=0x%04X | Serial=0x%08lX | Kind=%s\\n",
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
    Serial.printf("[BLE] Advertising started (%s)\\n", reason);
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
    Serial.printf("[BLE] Disconnecting Bluetooth host (%s)\\n", reason);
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

  Serial.printf("[PAIR] 60s Add-Device window open for Slot %u (E7:A4:3C:71:%02X)! Switch Unifying device OFF -> ON...\\n",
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
          Serial.printf("[PAIR] Device serial 0x%08lX moved from Slot %u -> Slot %u\\n",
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

    Serial.printf("[PAIR] Slot %u PAIRED (%s)! Addr=E7:A4:3C:71:%02X PID=0x%04X Type=0x%02X (%s)\\n",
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
        Serial.printf("[PAIR] Stage 1 (5F 01) on ch=%u: PID=0x%04X devType=0x%02X -> Assigning Slot %u\\n",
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
`;

    const platformioMultiIni = `; platformio.ini
; Target: ESP32-S3-Zero (ESP32-S3FH4R2) + NRF24L01+ (Multi-Device Unifying Hub · Up to 5 Devices)

[env:esp32-s3-zero-nrf24-multi]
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
  nrf24/RF24@^1.4.9
`;

    return [
      {
        filename: 'esp32_s3_zero_nrf24_multi.ino',
        title: 'Multi-Device 6-Pipe RF24 + BLE Sketch (.ino)',
        language: 'cpp',
        content: mainMultiNrfSketch,
      },
      {
        filename: 'unifying_multi_rf_protocol.h',
        title: '5-Slot MultiCeiver + Per-Slot AES-128 (.h)',
        language: 'cpp',
        content: unifyingMultiRfHeader,
      },
      {
        filename: 'ble_composite_hid.h',
        title: '5-Button Composite BLE HID Descriptor (.h)',
        language: 'cpp',
        content: compositeHeader,
      },
      {
        filename: 'platformio.ini',
        title: 'PlatformIO Config (ESP32-S3FH4R2)',
        language: 'ini',
        content: platformioMultiIni,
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

// Official 25-Channel Logitech Unifying 2.4 GHz Table (2400 + ch MHz, decrazyo/unifying)
#define UNIFYING_CHANNEL_COUNT         25
#define UNIFYING_PAIRING_CHANNEL_COUNT 11

static const uint8_t UNIFYING_CHANNELS[UNIFYING_CHANNEL_COUNT] = {
   5,  8, 11, 14, 17, 20, 23, 26, 29,
  32, 35, 38, 41, 44, 47, 50, 53, 56,
  59, 62, 65, 68, 71, 74, 77
};

// Official 11 Primary Pairing / Anchor Channels used by Unifying Receivers
static const uint8_t UNIFYING_PAIRING_CHANNELS[UNIFYING_PAIRING_CHANNEL_COUNT] = {
   5,  8, 17, 32, 35, 41, 44, 62, 65, 71, 74
};

static inline uint8_t unifyingChannelToIndex(uint8_t rfCh) {
  for (uint8_t i = 0; i < UNIFYING_CHANNEL_COUNT; i++) {
    if (UNIFYING_CHANNELS[i] == rfCh) return i;
  }
  return 0;
}

// Logitech Unifying RF Frame Types (Byte 1 of ESB Payload)
#define UNIFYING_FRAME_PAIR_COMPLETE  0x0F
#define UNIFYING_FRAME_KEEPALIVE      0x40
#define UNIFYING_FRAME_SET_TIMEOUT    0x4F  // Also sent with step=0x06 on pairing completion
#define UNIFYING_FRAME_WAKEUP_SHORT   0x50  // Sent to base_address:0x00 on wake from idle
#define UNIFYING_FRAME_WAKEUP_LONG    0x51  // Long wake-up notification
#define UNIFYING_FRAME_PAIRING        0x5F
#define UNIFYING_FRAME_UNENC_KBD      0xC1  // Unencrypted 6KRO Keyboard (10 bytes)
#define UNIFYING_FRAME_MOUSE_12BIT    0xC2  // Unencrypted Trackpad X/Y/Wheel/Buttons (10 bytes)
#define UNIFYING_FRAME_MULTIMEDIA     0xC3  // Unencrypted 16-bit Consumer Media Keys (10 bytes)
#define UNIFYING_FRAME_ENCRYPTED_KBD  0xD3  // AES-128 Encrypted 6KRO Keyboard (22 bytes)

struct UnifyingPairedDevice {
  bool valid;
  uint8_t rfAddr[5];      // Assigned 5-byte working RF address (LSB-first for RF24)
  uint8_t aesKey[16];     // Derived 16-byte AES-128 Counter Mode key
  uint8_t lastChannel;    // Active RF channel index (0..24 in UNIFYING_CHANNELS)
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
 *  - Target Host : Any Bluetooth LE 5.0 HID Device (Android, iOS/iPadOS, Windows, macOS, Linux)
 *
 * CRITICAL WIRING SUMMARY (3.3V ONLY — NEVER WIRE NRF24 VCC TO 5V!):
 *  - NRF24 Pin 1 (GND - Black, Bottom-Right Square Pad) -> ESP32-S3-Zero Pad GND (+ 10uF-47uF cap -)
 *  - NRF24 Pin 2 (VCC - Red, 3.3V ONLY!)                -> ESP32-S3-Zero Pad 3V3  (+ 10uF-47uF cap +)
 *  - NRF24 Pin 3 (CE  - Orange)                         -> ESP32-S3-Zero Pad GPIO ${config.nrfCeGpio}
 *  - NRF24 Pin 4 (CSN - Yellow)                         -> ESP32-S3-Zero Pad GPIO ${config.nrfCsnGpio}
 *  - NRF24 Pin 5 (SCK - Green)                          -> ESP32-S3-Zero Pad GPIO ${config.nrfSckGpio}
 *  - NRF24 Pin 6 (MOSI - Blue)                          -> ESP32-S3-Zero Pad GPIO ${config.nrfMosiGpio}
 *  - NRF24 Pin 7 (MISO - Purple)                        -> ESP32-S3-Zero Pad GPIO ${config.nrfMisoGpio}
 *  - NRF24 Pin 8 (IRQ - White)                          -> ESP32-S3-Zero Pad GPIO ${config.nrfIrqGpio}
 *
 * HOW TO PAIR YOUR UNIFYING KEYBOARD (ONE-TIME SETUP, SAVED TO NVS FLASH):
 *  1. Hold the onboard 'B' (BOOT / GPIO 0) button for 2 seconds -> RGB LED turns MAGENTA.
 *  2. Turn your Logitech Unifying keyboard power switch OFF, wait 2 seconds, then turn it ON.
 *  3. S3-Zero completes the 4-stage Unifying handshake, saves the AES-128 key to NVS Flash,
 *     and wakes BLE. Pair "${config.bleDeviceName}" in your device's Bluetooth settings!${
   config.enableUsbMouseJiggler
     ? `
 *
 * USB HID MOUSE JIGGLER (PC KEEP-AWAKE):
 *  - Moves connected PC mouse (${config.usbJigglerDeltaX} px X, ${config.usbJigglerDeltaY} px Y) every ${config.usbJigglerIntervalSec}s via native USB-C.
 *  - REQUIRES Arduino IDE: Tools -> USB Mode -> USB-OTG (TinyUSB) + USB CDC On Boot -> Enabled.`
     : ''
 }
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

#define ENABLE_USB_MOUSE_JIGGLER ${config.enableUsbMouseJiggler ? '1' : '0'}
#define USB_JIGGLER_INTERVAL_MS  ${Math.max(5, config.usbJigglerIntervalSec) * 1000}UL
#define USB_JIGGLER_DX           ((int8_t)(${Math.max(-127, Math.min(127, Math.round(config.usbJigglerDeltaX)))}))  // Negative = left
#define USB_JIGGLER_DY           ((int8_t)(${Math.max(-127, Math.min(127, Math.round(config.usbJigglerDeltaY)))}))  // Negative = up

#if ENABLE_USB_MOUSE_JIGGLER
#if defined(ARDUINO_USB_MODE) && ARDUINO_USB_MODE == 1
#error "USB Mouse Jiggler requires Tools -> USB Mode -> USB-OTG (TinyUSB) (ARDUINO_USB_MODE=0)."
#endif
#include "USB.h"
#include "USBHIDMouse.h"
#endif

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
#define BLE_ONLY_WHEN_KBD_ACTIVE ${config.bleOnlyWhenDeviceActive ? '1' : '0'}  // 1 = BLE silent when K400+ is OFF/idle (keeps tablet on-screen keyboard!)
#define KBD_IDLE_DISCONNECT_MS   ${config.bleIdleDisconnectSec * 1000}UL // Auto-disconnect BLE after ${config.bleIdleDisconnectSec}s of K400+ silence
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
#if ENABLE_USB_MOUSE_JIGGLER
static USBHIDMouse usbMouse;
static unsigned long lastMouseJiggleMs     = 0;
#endif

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
    Serial.printf("[BLE] Advertising started (%s)\\n", reason);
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
    Serial.printf("[BLE] Disconnecting Bluetooth host (%s) -> on-screen keyboard returns!\\n", reason);
    bleServer->disconnect(bleConnId);
  } else {
    Serial.printf("[BLE] Standby / BLE silent (%s)\\n", reason);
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
  Serial.printf("[BLE] On-Demand Mode ON: BLE silent until K400+ wakes/types (idle off=%lus; short-tap B to toggle).\\n",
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

    Serial.printf("[PAIR] Stage 4 complete (%s)! newAddr=%02X:%02X:%02X:%02X:%02X devPid=0x%04X devCrypto=0x%08lX ch=%u\\n",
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
        Serial.printf("[PAIR] Got 5F 01 on ch=%u (devPid=0x%04X)! Assigning Slot 0x01 (%02X:%02X:%02X:%02X:%02X)\\n",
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
        gotKeepAlive4003 = false;
        stageStartMs = millis();

        Serial.printf("[RX #%lu ch=%u pipe=%u len=%u] ", rxCount, curCh, pipeNum, len);
        for (uint8_t i = 0; i < len; i++) Serial.printf("%02X ", rxBuf[i]);
        Serial.println();
        Serial.printf("[PAIR] GOT 5F 03 on ch=%u pipe=%u! Queued 1F 03!\\n", curCh, pipeNum);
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
      Serial.printf("[HID-KBD] check=0xC9 OK mod=0x%02X k1=0x%02X k2=0x%02X (ble=%d)\\n",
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
    Serial.printf("[HID-KBD-RAW] mod=0x%02X k1=0x%02X (ble=%d)\\n",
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
  updateStatusLedForLink();

  pinMode(NRF_IRQ_GPIO, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(NRF_IRQ_GPIO), onNrf24IrqFalling, FALLING);

  if (pairedDev.valid) {
    configureRadioForUnifying(pairedDev.rfAddr, UNIFYING_CHANNELS[pairedDev.lastChannel]);
    Serial.printf("[NRF24] Loaded paired K400+ from NVS: Pipe0(dev)=%02X:%02X:%02X:%02X:%02X Pipe1(base)=00:%02X:%02X:%02X:%02X ch=%u\\n",
                  pairedDev.rfAddr[0], pairedDev.rfAddr[1], pairedDev.rfAddr[2],
                  pairedDev.rfAddr[3], pairedDev.rfAddr[4],
                  pairedDev.rfAddr[1], pairedDev.rfAddr[2], pairedDev.rfAddr[3], pairedDev.rfAddr[4],
                  UNIFYING_CHANNELS[pairedDev.lastChannel]);
    if (pairedDev.rfAddr[0] < 0x01 || pairedDev.rfAddr[0] > 0x06) {
      Serial.printf("[NRF24] NOTE: Stored NVS slot 0x%02X is outside Unifying slots 0x01..0x06 (Pipe2 fallback 0x%02X open). Hold 'B' for 2s to re-pair cleanly on Slot 0x01!\\n",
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
        Serial.printf("[PAIR] SUCCESS! Pinned live on ch=%u | Pipe0(slot)=%02X:%02X:%02X:%02X:%02X + Pipe1(base)=00:%02X:%02X:%02X:%02X\\n",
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
        Serial.printf("[LIVE-STAT] total_rx=%lu pinned_ch=%u ble=%d adv=%d kbd=%d\\n",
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
#if ENABLE_USB_MOUSE_JIGGLER
  // Register USB HID Mouse descriptor before TinyUSB enumerates composite CDC + HID
  usbMouse.begin();
  USB.begin();
  lastMouseJiggleMs = millis();
#endif
  Serial.begin(115200);
  pinMode(ONBOARD_BOOT_BTN_GPIO, INPUT_PULLUP);
  setStatusLed(RGB_MAX_BRIGHTNESS, 14, 0); // Amber = Booting

  Serial.println("[BOOT] ESP32-S3-Zero + NRF24L01+ Unifying Bridge starting...");
  Serial.printf("[PINS] CE:%d CSN:%d SCK:%d MOSI:%d MISO:%d IRQ:%d\\n",
                NRF_CE_GPIO, NRF_CSN_GPIO, NRF_SCK_GPIO, NRF_MOSI_GPIO, NRF_MISO_GPIO, NRF_IRQ_GPIO);
#if ENABLE_USB_MOUSE_JIGGLER
  Serial.printf("[USB-HID] Mouse Jiggler ON: dx=%d dy=%d every %lu ms\\n",
                USB_JIGGLER_DX, USB_JIGGLER_DY, USB_JIGGLER_INTERVAL_MS);
#endif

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

#if ENABLE_USB_MOUSE_JIGGLER
  // Independent PC keep-awake jiggle over native USB-C (works regardless of BLE state)
  if (millis() - lastMouseJiggleMs >= USB_JIGGLER_INTERVAL_MS) {
    lastMouseJiggleMs = millis();
    usbMouse.move(USB_JIGGLER_DX, USB_JIGGLER_DY);
    Serial.printf("[USB-HID] Mouse jiggled (%d, %d)\\n", USB_JIGGLER_DX, USB_JIGGLER_DY);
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
  -DARDUINO_USB_MODE=${config.enableUsbMouseJiggler ? '0' : '1'}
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

  // Native USB-C OTG Y-Splitter Sketch (12 Mbps Full-Speed Hardware Host)
  const mainUsbSketch = `/**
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

#define BLE_DEVICE_NAME          "${config.bleDeviceName}"
#define BLE_TX_POWER_LEVEL       ${pwrMacro}
#define BLE_ONLY_WHEN_KBD_ACTIVE ${config.bleOnlyWhenDeviceActive ? '1' : '0'}
#define KBD_IDLE_DISCONNECT_MS   ${config.bleIdleDisconnectSec * 1000}UL
#define USB_D_MINUS_GPIO         19
#define USB_D_PLUS_GPIO          20
#define ONBOARD_RGB_LED_GPIO     21
#define ONBOARD_BOOT_BTN_GPIO    0
#define TRACKPAD_SPEED_SCALE     ${config.trackpadSpeedMultiplier.toFixed(2)}f
#define TRACKPAD_SCROLL_SCALE    ${(
    config.scrollMultiplier * (config.invertScroll ? -1 : 1)
  ).toFixed(2)}f
#define ENABLE_RGB_DIAGNOSTICS   ${config.enableRgbStatusLed ? '1' : '0'}
#define RGB_MAX_BRIGHTNESS       ${config.rgbBrightness}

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
  ; Using built-in ESP-IDF USB OTG Host stack (12 Mbps Full-Speed on GPIO 19/20)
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
