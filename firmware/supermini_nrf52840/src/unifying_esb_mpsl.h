/**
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
#include <esb.h>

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

static inline void unifying_esb_queue_ack(uint8_t pipe, const uint8_t *data, uint8_t len) {
  if (!data || len == 0 || len > 32) {
    return;
  }
  struct esb_payload tx_ack = {
    .length = len,
    .pipe = pipe,
    .noack = false,
  };
  memcpy(tx_ack.data, data, len);
  (void)esb_write_payload(&tx_ack);
}

static inline void unifying_esb_init_prx(esb_event_handler_t handler) {
  struct esb_config cfg = ESB_DEFAULT_CONFIG;
  cfg.protocol = ESB_PROTOCOL_ESB_DPL;
  cfg.bitrate = ESB_BITRATE_2MBPS;
  cfg.mode = ESB_MODE_PRX;
  cfg.crc = ESB_CRC_16BIT;
  cfg.selective_auto_ack = false; /* Logitech DPL S1 ACK bit compatibility */
  cfg.event_handler = handler;
  (void)esb_init(&cfg);
}

static inline void unifying_esb_apply_pairing_pipes(
    uint8_t stage, uint8_t rf_ch,
    const uint8_t *pipe0_ack22, const uint8_t *pipe1_ack22) {
  uint8_t base0[4];
  uint8_t base1[4];
  uint8_t prefixes[8] = { 0 };
  uint8_t num_pipes = 1;

  if (stage == 1) {
    memcpy(base0, UNIFYING_PAIRING_ADDR, 4);
    prefixes[0] = UNIFYING_PAIRING_ADDR[4];
    num_pipes = 1;
  } else if (stage == 2) {
    /* Pipe 0: assigned Slot 1 (E7:A4:3C:71:01); Pipe 1: Pairing addr (BB:0A:DC:A5:75) */
    memcpy(base0, UNIFYING_NEW_SLOT1_ADDR, 4);
    prefixes[0] = UNIFYING_NEW_SLOT1_ADDR[4];
    memcpy(base1, UNIFYING_PAIRING_ADDR, 4);
    prefixes[1] = UNIFYING_PAIRING_ADDR[4];
    (void)esb_set_base_address_1(base1);
    num_pipes = 2;
  } else {
    memcpy(base0, UNIFYING_NEW_SLOT1_ADDR, 4);
    prefixes[0] = UNIFYING_NEW_SLOT1_ADDR[4];
    num_pipes = 1;
  }

  (void)esb_set_base_address_0(base0);
  (void)esb_set_prefixes(prefixes, num_pipes);
  (void)esb_set_rf_channel(rf_ch);

  esb_flush_tx();
  if (num_pipes >= 2 && pipe1_ack22) {
    unifying_esb_queue_ack(1, pipe1_ack22, 22);
  }
  if (pipe0_ack22) {
    unifying_esb_queue_ack(0, pipe0_ack22, 22);
  }
}

static inline void unifying_esb_apply_live_pipes(
    const struct unifying_paired_state *dev, uint8_t rf_ch) {
  uint8_t base0[4];
  uint8_t prefixes[8] = { 0 };

  /* Pipe 0: Assigned Slot (:01); Pipe 1: Receiver Base wake-up (:00) */
  memcpy(base0, dev->rf_addr, 4);
  prefixes[0] = dev->rf_addr[4];
  prefixes[1] = 0x00;

  (void)esb_set_base_address_0(base0);
  (void)esb_set_base_address_1(base0);
  (void)esb_set_prefixes(prefixes, 2);
  (void)esb_set_rf_channel(rf_ch);
  esb_flush_tx();
}

/* Implemented in src/main.c via bt_hids_inp_rep_send() */
void unifying_bt_hids_notify(struct bt_conn *conn, uint8_t report_id,
                             const uint8_t *data, uint8_t len);
