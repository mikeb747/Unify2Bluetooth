/**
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
