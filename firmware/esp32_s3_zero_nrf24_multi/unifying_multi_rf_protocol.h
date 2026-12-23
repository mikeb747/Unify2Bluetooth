/**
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
