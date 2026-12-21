/**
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
