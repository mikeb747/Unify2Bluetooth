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
