/**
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
 *  - Re-pair trigger button on P0.17 (hold to GND for 2s).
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

#define BLE_DEVICE_NAME           "Logitech Bridge"
#define BLE_ONLY_WHEN_KBD_ACTIVE  0
#define KBD_IDLE_DISCONNECT_MS    30000UL
#define TRACKPAD_SPEED_SCALE      1.40f
#define TRACKPAD_SCROLL_SCALE     1.00f

/* Re-pair trigger pin (P0.17, internal pull-up, short to GND for 2s) */
#define PAIR_TRIGGER_PIN          17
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
      printk("[NVS] Loaded paired device PID=0x%04X ch=%u addr=%02X:%02X:%02X:%02X:%02X\n",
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
    printk("[NVS] Save failed: %d\n", err);
  } else {
    printk("[NVS] Saved paired device + 16-byte AES-128 key to flash.\n");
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

  printk("[PAIR] Scanning 11 official Unifying anchor channels for up to 25s...\n");
  printk("[PAIR] Turn K400 Plus OFF then ON (or hold pairing button) to pair.\n");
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

  printk("[PAIR] Complete (%s)! PID=0x%04X ch=%u addr=%02X:%02X:%02X:%02X:%02X\n",
         reason, paired_dev.device_pid, active_rf_channel,
         paired_dev.rf_addr[0], paired_dev.rf_addr[1], paired_dev.rf_addr[2],
         paired_dev.rf_addr[3], paired_dev.rf_addr[4]);
}

/* =============================================================================
 * 6. BLE 5.0 CONNECTION & LED STATUS CALLBACKS
 * ============================================================================= */
static void ble_connected_cb(struct bt_conn *conn, uint8_t err) {
  if (err) {
    printk("[BLE] Connection failed (err %u)\n", err);
    return;
  }
  active_ble_conn = bt_conn_ref(conn);
  ble_adv_running = false;
  (void)bt_hids_connected(&hids_obj, conn);
  printk("[BLE] Host connected.\n");
}

static void ble_disconnected_cb(struct bt_conn *conn, uint8_t reason) {
  (void)bt_hids_disconnected(&hids_obj, conn);
  if (active_ble_conn) {
    bt_conn_unref(active_ble_conn);
    active_ble_conn = NULL;
  }
  ble_adv_running = false;
  printk("[BLE] Host disconnected (reason 0x%02X).\n", reason);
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
    printk("[BLE] Advertising as \"%s\"\n", BLE_DEVICE_NAME);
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
    printk("[HID] bt_hids_init failed: %d\n", err);
    return err;
  }

  err = bt_enable(NULL);
  if (err) {
    printk("[BLE] bt_enable failed: %d\n", err);
    return err;
  }
  settings_load();

#if !BLE_ONLY_WHEN_KBD_ACTIVE
  ble_start_advertising();
#endif

  /* Open MPSL Timeslot session to share nRF52840 RADIO with BLE 5.0 Controller */
  err = mpsl_timeslot_session_open(mpsl_timeslot_cb, &mpsl_session_id);
  if (err) {
    printk("[MPSL] mpsl_timeslot_session_open failed: %d\n", err);
    return err;
  }

  if (!paired_dev.valid) {
    printk("[BOOT] No paired device in NVS -> starting automatic pairing!\n");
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

    /* 2. Detect 2-second hold on P0.17 -> GND to re-pair */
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
        printk("[PAIR] Entered stage %u on ch=%u (len=%u)\n",
               pevt.stage, pevt.rf_channel, pevt.len);
      } else if (pevt.evt_type == UNIFYING_PEVT_KA) {
        printk("[PAIR] Keep-alive stage %u served on ch=%u\n",
               pevt.stage, pevt.rf_channel);
      } else if (pevt.evt_type == UNIFYING_PEVT_DONE) {
        printk("[PAIR] Got final 4F 06 / 0F 06 / live frame on ch=%u\n",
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
        printk("[PAIR] Timed out after 25s (hold P0.17->GND for 2s to retry).\n");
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
          printk("[PAIR] No 40 01 / 5F 02 after 5s -> resuming Stage 1 sweep.\n");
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
