export type WiringTopology =
  | 's3_standalone_ble_test'
  | 'nrf52840_single_chip'
  | 'nrf24_rf_emulator'
  | 'edge_pads_soft_host'
  | 'usbc_native_otg';

export interface S3ZeroPad {
  id: string;
  label: string;
  gpio: number | null;
  side: 'left' | 'right' | 'front_bottom' | 'back_inner' | 'internal';
  index: number;
  category: 'power' | 'ground' | 'gpio' | 'uart' | 'strapping' | 'internal_usb' | 'onboard_led';
  functions: string;
  isStrapping?: boolean;
  strappingWarning?: string;
  canAssignUsbData?: boolean;
}

export interface Nrf52Pad {
  id: string;
  label: string;
  pinCode: string;
  side: 'left' | 'right';
  index: number;
  category: 'power' | 'ground' | 'reset' | 'gpio' | 'pair_btn';
  functions: string;
}

export interface BridgeConfig {
  topology: WiringTopology;
  // Single-chip nRF52840 SuperMini options (Zero NRF24L01+, Zero Logitech Dongle)
  nrf52PowerSource: 'usb_c_only' | 'lipo_battery_3v7';
  nrf52PairTriggerPin: 'P0.17' | 'P0.06' | 'P0.20';
  // Direct 4-wire USB-A Dongle GPIO pins (ESP32-S3-Zero)
  dMinusGpio: number;
  dPlusGpio: number;
  pullDownMode: 'internal_plus_external_15k' | 'internal_only';
  // Dongle-less NRF24L01+ 2.4GHz SPI Radio GPIO pins (ESP32-S3-Zero)
  nrfCeGpio: number;
  nrfCsnGpio: number;
  nrfSckGpio: number;
  nrfMosiGpio: number;
  nrfMisoGpio: number;
  nrfIrqGpio: number;
  nrfUseDecouplingCap: boolean;
  // Shared BLE & Xiaomi Pad 7 tuning
  bleDeviceName: string;
  bleTxPowerDbm: -3 | 0 | 3 | 6 | 9;
  trackpadSpeedMultiplier: number;
  scrollMultiplier: number;
  invertScroll: boolean;
  enableRgbStatusLed: boolean;
  rgbBrightness: number;
  enableDeepSleepIdle: boolean;
  idleTimeoutMinutes: number;
}

export const DEFAULT_BRIDGE_CONFIG: BridgeConfig = {
  topology: 'nrf24_rf_emulator',
  nrf52PowerSource: 'usb_c_only',
  nrf52PairTriggerPin: 'P0.17',
  dMinusGpio: 1,
  dPlusGpio: 2,
  pullDownMode: 'internal_plus_external_15k',
  nrfCeGpio: 9,
  nrfCsnGpio: 10,
  nrfSckGpio: 12,
  nrfMosiGpio: 11,
  nrfMisoGpio: 13,
  nrfIrqGpio: 8,
  nrfUseDecouplingCap: true,
  bleDeviceName: 'Logitech K400+ Bridge',
  bleTxPowerDbm: 3,
  trackpadSpeedMultiplier: 1.4,
  scrollMultiplier: 1.0,
  invertScroll: false,
  enableRgbStatusLed: true,
  rgbBrightness: 24,
  enableDeepSleepIdle: false,
  idleTimeoutMinutes: 15,
};

export const NRF52840_SUPERMINI_PINS: Nrf52Pad[] = [
  // Left Header (Top to Bottom: 0..11) — Pro Micro / nice!nano V2 footprint
  { id: 'P0.06', label: '006', pinCode: 'P0.06', side: 'left', index: 0, category: 'gpio', functions: 'P0.06 (TX) · General Purpose I/O / Optional Pairing Switch' },
  { id: 'P0.08', label: '008', pinCode: 'P0.08', side: 'left', index: 1, category: 'gpio', functions: 'P0.08 (RX) · General Purpose I/O' },
  { id: 'GND_L1', label: 'GND', pinCode: 'GND', side: 'left', index: 2, category: 'ground', functions: 'Ground · Short to RST twice rapidly to enter UF2 drag-and-drop bootloader' },
  { id: 'GND_L2', label: 'GND', pinCode: 'GND', side: 'left', index: 3, category: 'ground', functions: 'Ground · Optional momentary button return for re-pairing K400 Plus' },
  { id: 'P0.17', label: '017', pinCode: 'P0.17', side: 'left', index: 4, category: 'pair_btn', functions: 'P0.17 · Optional Re-Pair Trigger (Short to GND 2s; auto-pairs on first boot without button)' },
  { id: 'P0.20', label: '020', pinCode: 'P0.20', side: 'left', index: 5, category: 'gpio', functions: 'P0.20 · General Purpose I/O' },
  { id: 'P0.22', label: '022', pinCode: 'P0.22', side: 'left', index: 6, category: 'gpio', functions: 'P0.22 · General Purpose I/O' },
  { id: 'P0.24', label: '024', pinCode: 'P0.24', side: 'left', index: 7, category: 'gpio', functions: 'P0.24 · General Purpose I/O' },
  { id: 'P1.00', label: '100', pinCode: 'P1.00', side: 'left', index: 8, category: 'gpio', functions: 'P1.00 · General Purpose I/O' },
  { id: 'P0.11', label: '011', pinCode: 'P0.11', side: 'left', index: 9, category: 'gpio', functions: 'P0.11 · General Purpose I/O' },
  { id: 'P1.04', label: '104', pinCode: 'P1.04', side: 'left', index: 10, category: 'gpio', functions: 'P1.04 · General Purpose I/O' },
  { id: 'P1.06', label: '106', pinCode: 'P1.06', side: 'left', index: 11, category: 'gpio', functions: 'P1.06 · General Purpose I/O' },

  // Right Header (Top to Bottom: 0..11)
  { id: 'RAW', label: 'RAW', pinCode: '5V RAW', side: 'right', index: 0, category: 'power', functions: 'RAW +5V VBUS (USB-C Power Input / External 5V)' },
  { id: 'GND_R', label: 'GND', pinCode: 'GND', side: 'right', index: 1, category: 'ground', functions: 'Common Ground' },
  { id: 'RST', label: 'RST', pinCode: 'RESET', side: 'right', index: 2, category: 'reset', functions: 'Reset Pin · Double-tap short to adjacent GND to mount NICENANO UF2 USB drive' },
  { id: 'VCC', label: 'VCC', pinCode: '3.3V', side: 'right', index: 3, category: 'power', functions: 'Regulated 3.3V Rail (Internal Low-Quiescent LDO)' },
  { id: 'P0.31', label: '031', pinCode: 'P0.31', side: 'right', index: 4, category: 'gpio', functions: 'P0.31 · AIN7 · General Purpose I/O' },
  { id: 'P0.29', label: '029', pinCode: 'P0.29', side: 'right', index: 5, category: 'gpio', functions: 'P0.29 · AIN5 · General Purpose I/O' },
  { id: 'P0.02', label: '002', pinCode: 'P0.02', side: 'right', index: 6, category: 'gpio', functions: 'P0.02 · AIN0 · General Purpose I/O' },
  { id: 'P1.15', label: '115', pinCode: 'P1.15', side: 'right', index: 7, category: 'gpio', functions: 'P1.15 · General Purpose I/O' },
  { id: 'P1.13', label: '113', pinCode: 'P1.13', side: 'right', index: 8, category: 'gpio', functions: 'P1.13 · General Purpose I/O' },
  { id: 'P1.11', label: '111', pinCode: 'P1.11', side: 'right', index: 9, category: 'gpio', functions: 'P1.11 · General Purpose I/O' },
  { id: 'P0.10', label: '010', pinCode: 'P0.10', side: 'right', index: 10, category: 'gpio', functions: 'P0.10 · NFC2 · General Purpose I/O' },
  { id: 'P0.09', label: '009', pinCode: 'P0.09', side: 'right', index: 11, category: 'gpio', functions: 'P0.09 · NFC1 · General Purpose I/O' },
];

export const S3_ZERO_PADS: S3ZeroPad[] = [
  // Left Castellated Edge (Top to Bottom: indices 0..8)
  {
    id: '5V',
    label: '5V',
    gpio: null,
    side: 'left',
    index: 0,
    category: 'power',
    functions: 'USB-C VBUS +5V Direct Rail (For USB-A Dongle ONLY — NEVER connect to NRF24L01+ VCC!)',
    canAssignUsbData: false,
  },
  {
    id: 'GND',
    label: 'GND',
    gpio: null,
    side: 'left',
    index: 1,
    category: 'ground',
    functions: 'Common Ground (Connects to NRF24L01+ Square Pin 1 GND or USB-A Pin 4)',
    canAssignUsbData: false,
  },
  {
    id: '3V3',
    label: '3V3',
    gpio: null,
    side: 'left',
    index: 2,
    category: 'power',
    functions: 'Onboard 3.3V Regulated LDO Output (Powers NRF24L01+ Pin 2 VCC — Add 10µF–47µF cap to GND)',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO1',
    label: '1',
    gpio: 1,
    side: 'left',
    index: 3,
    category: 'gpio',
    functions: 'GPIO 1 · ADC1_CH0 · Clean General Purpose I/O (Default USB-A D- in Dongle Mode)',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO2',
    label: '2',
    gpio: 2,
    side: 'left',
    index: 4,
    category: 'gpio',
    functions: 'GPIO 2 · ADC1_CH1 · Clean General Purpose I/O (Default USB-A D+ in Dongle Mode)',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO3',
    label: '3',
    gpio: 3,
    side: 'left',
    index: 5,
    category: 'strapping',
    functions: 'GPIO 3 · ADC1_CH2 · JTAG Source Strapping Pin',
    isStrapping: true,
    strappingWarning: 'GPIO 3 is an ESP32-S3 JTAG strapping pin sampled during reset. Avoid external pull-ups on this pad.',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO4',
    label: '4',
    gpio: 4,
    side: 'left',
    index: 6,
    category: 'gpio',
    functions: 'GPIO 4 · ADC1_CH3 · Touch4 · Clean General Purpose I/O',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO5',
    label: '5',
    gpio: 5,
    side: 'left',
    index: 7,
    category: 'gpio',
    functions: 'GPIO 5 · ADC1_CH4 · Touch5 · Clean General Purpose I/O',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO6',
    label: '6',
    gpio: 6,
    side: 'left',
    index: 8,
    category: 'gpio',
    functions: 'GPIO 6 · ADC1_CH5 · Touch6 · Clean General Purpose I/O',
    canAssignUsbData: true,
  },

  // Right Castellated Edge (Top to Bottom: indices 0..8)
  {
    id: 'TX',
    label: 'TX',
    gpio: 43,
    side: 'right',
    index: 0,
    category: 'uart',
    functions: 'GPIO 43 · U0TXD Hardware Serial Console TX (Outputs boot log)',
    isStrapping: true,
    strappingWarning: 'GPIO 43 (U0TXD) pulses during ROM bootloader startup. Avoid assigning to radio or USB data.',
    canAssignUsbData: false,
  },
  {
    id: 'RX',
    label: 'RX',
    gpio: 44,
    side: 'right',
    index: 1,
    category: 'uart',
    functions: 'GPIO 44 · U0RXD Hardware Serial Console RX',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO13',
    label: '13',
    gpio: 13,
    side: 'right',
    index: 2,
    category: 'gpio',
    functions: 'GPIO 13 · Native Hardware FSPIQ (MISO) · Default NRF24L01+ Pin 7 MISO',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO12',
    label: '12',
    gpio: 12,
    side: 'right',
    index: 3,
    category: 'gpio',
    functions: 'GPIO 12 · Native Hardware FSPICLK (SCK) · Default NRF24L01+ Pin 5 SCK',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO11',
    label: '11',
    gpio: 11,
    side: 'right',
    index: 4,
    category: 'gpio',
    functions: 'GPIO 11 · Native Hardware FSPID (MOSI) · Default NRF24L01+ Pin 6 MOSI',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO10',
    label: '10',
    gpio: 10,
    side: 'right',
    index: 5,
    category: 'gpio',
    functions: 'GPIO 10 · Native Hardware FSPICS0 (CSN) · Default NRF24L01+ Pin 4 CSN',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO9',
    label: '9',
    gpio: 9,
    side: 'right',
    index: 6,
    category: 'gpio',
    functions: 'GPIO 9 · FSPIHD · Default NRF24L01+ Pin 3 CE (Chip Enable)',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO8',
    label: '8',
    gpio: 8,
    side: 'right',
    index: 7,
    category: 'gpio',
    functions: 'GPIO 8 · Interrupt-Capable I/O · Default NRF24L01+ Pin 8 IRQ (Active-Low RX Interrupt)',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO7',
    label: '7',
    gpio: 7,
    side: 'right',
    index: 8,
    category: 'gpio',
    functions: 'GPIO 7 · ADC1_CH6 · Clean General Purpose I/O',
    canAssignUsbData: true,
  },

  // Front Bottom Through-Hole Pads (Next to GPIO 7/8/9 on front right)
  {
    id: 'GPIO16',
    label: '16',
    gpio: 16,
    side: 'front_bottom',
    index: 0,
    category: 'gpio',
    functions: 'GPIO 16 · Front Inner Through-Hole Pad · XTAL_32K_N',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO15',
    label: '15',
    gpio: 15,
    side: 'front_bottom',
    index: 1,
    category: 'gpio',
    functions: 'GPIO 15 · Front Inner Through-Hole Pad · XTAL_32K_P',
    canAssignUsbData: true,
  },
  {
    id: 'GPIO14',
    label: '14',
    gpio: 14,
    side: 'front_bottom',
    index: 2,
    category: 'gpio',
    functions: 'GPIO 14 · Front Inner Through-Hole Pad · ADC2_CH3',
    canAssignUsbData: true,
  },

  // Back Surface Gold Test Pads (Top to Bottom: 45, 42, 41, 40, 39, 38, 18, 17)
  {
    id: 'GPIO45',
    label: '45',
    gpio: 45,
    side: 'back_inner',
    index: 0,
    category: 'strapping',
    functions: 'GPIO 45 · Back SMD Pad · VDD_SPI Flash Voltage Strapping Pin (Must stay 0V at boot)',
    isStrapping: true,
    strappingWarning: 'CRITICAL: GPIO 45 selects 1.8V vs 3.3V internal Flash/PSRAM voltage (`ESP32-S3FH4R2`). Pulling high at boot prevents flash boot.',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO42',
    label: '42',
    gpio: 42,
    side: 'back_inner',
    index: 1,
    category: 'gpio',
    functions: 'GPIO 42 · Back SMD Pad · MTMS',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO41',
    label: '41',
    gpio: 41,
    side: 'back_inner',
    index: 2,
    category: 'gpio',
    functions: 'GPIO 41 · Back SMD Pad · MTDI',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO40',
    label: '40',
    gpio: 40,
    side: 'back_inner',
    index: 3,
    category: 'gpio',
    functions: 'GPIO 40 · Back SMD Pad · MTDO',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO39',
    label: '39',
    gpio: 39,
    side: 'back_inner',
    index: 4,
    category: 'gpio',
    functions: 'GPIO 39 · Back SMD Pad · MTCK',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO38',
    label: '38',
    gpio: 38,
    side: 'back_inner',
    index: 5,
    category: 'gpio',
    functions: 'GPIO 38 · Back SMD Pad · General Purpose I/O',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO18',
    label: '18',
    gpio: 18,
    side: 'back_inner',
    index: 6,
    category: 'gpio',
    functions: 'GPIO 18 · Back SMD Pad · ADC2_CH7',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO17',
    label: '17',
    gpio: 17,
    side: 'back_inner',
    index: 7,
    category: 'gpio',
    functions: 'GPIO 17 · Back SMD Pad · ADC2_CH6',
    canAssignUsbData: false,
  },

  // Internal Silicon Routes on ESP32-S3-Zero
  {
    id: 'GPIO19',
    label: '19 (USB-C D-)',
    gpio: 19,
    side: 'internal',
    index: 0,
    category: 'internal_usb',
    functions: 'GPIO 19 · Routed directly to Onboard USB-C Connector Pin A7/B7 (Native USB OTG D-)',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO20',
    label: '20 (USB-C D+)',
    gpio: 20,
    side: 'internal',
    index: 1,
    category: 'internal_usb',
    functions: 'GPIO 20 · Routed directly to Onboard USB-C Connector Pin A6/B6 (Native USB OTG D+)',
    canAssignUsbData: false,
  },
  {
    id: 'GPIO21',
    label: '21 (RGB LED)',
    gpio: 21,
    side: 'internal',
    index: 2,
    category: 'onboard_led',
    functions: 'GPIO 21 · Onboard WS2812 Addressable RGB Status LED (Between B and R buttons)',
    canAssignUsbData: false,
  },
];

export interface Nrf24HeaderPin {
  pinNumber: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  name: 'GND' | 'VCC (3.3V)' | 'CE' | 'CSN' | 'SCK' | 'MOSI' | 'MISO' | 'IRQ';
  row: 0 | 1 | 2 | 3;
  col: 0 | 1; // 0 = inner column (closer to crystal/chip), 1 = outer edge column
  isSquarePad?: boolean;
  hexColor: string;
  wireColorName: string;
  configKey?: 'nrfCeGpio' | 'nrfCsnGpio' | 'nrfSckGpio' | 'nrfMosiGpio' | 'nrfMisoGpio' | 'nrfIrqGpio';
  targetPadId: (cfg: BridgeConfig) => string;
  targetLabel: (cfg: BridgeConfig) => string;
  electricalNote: (cfg: BridgeConfig) => string;
}

/**
 * Exact 2x4 pinout of the DKJNA / standard black-PCB NRF24L01+ module (Component Side Top View,
 * PCB Meander Antenna on LEFT, 16MHz Crystal on TOP, 2x4 Header on RIGHT,
 * Square Pad at BOTTOM-RIGHT = Pin 1 GND)
 */
export const NRF24_HEADER_PINS: Nrf24HeaderPin[] = [
  {
    pinNumber: 1,
    name: 'GND',
    row: 3,
    col: 1,
    isSquarePad: true,
    hexColor: '#ef4444',
    wireColorName: 'Red',
    targetPadId: () => 'GND',
    targetLabel: () => 'Pad GND (Top-Left #2)',
    electricalNote: () =>
      'Square solder pad at BOTTOM-RIGHT of the NRF24L01+ header (opposite the crystal). Connect to ESP32-S3-Zero GND + negative (−ve, shorter/striped) leg of 10µF–47µF capacitor.',
  },
  {
    pinNumber: 2,
    name: 'VCC (3.3V)',
    row: 3,
    col: 0,
    hexColor: '#ea580c',
    wireColorName: 'Orange',
    targetPadId: () => '3V3',
    targetLabel: () => 'Pad 3V3 (Top-Left #3)',
    electricalNote: (cfg) =>
      `CRITICAL: 3.3V ONLY (1.9V–3.6V max). NEVER wire to 5V! Bottom-left inner pin next to the square GND pad. ${
        cfg.nrfUseDecouplingCap
          ? 'Solder a 10µF–47µF capacitor directly across Pin 2 (VCC / +ve) and Pin 1 (GND / −ve) to prevent 2.4GHz TX/ACK brownouts.'
          : 'Strongly recommended to add a 10µF–47µF decoupling cap across Pin 1 & Pin 2.'
      }`,
  },
  {
    pinNumber: 3,
    name: 'CE',
    row: 2,
    col: 1,
    hexColor: '#3b82f6',
    wireColorName: 'Blue',
    configKey: 'nrfCeGpio',
    targetPadId: (cfg) => `GPIO${cfg.nrfCeGpio}`,
    targetLabel: (cfg) => `Pad GPIO ${cfg.nrfCeGpio}`,
    electricalNote: () =>
      'Chip Enable: Held HIGH to listen continuously on the active Logitech Unifying 2.4 GHz channel at 2 Mbps GFSK.',
  },
  {
    pinNumber: 4,
    name: 'CSN',
    row: 2,
    col: 0,
    hexColor: '#eab308',
    wireColorName: 'Yellow',
    configKey: 'nrfCsnGpio',
    targetPadId: (cfg) => `GPIO${cfg.nrfCsnGpio}`,
    targetLabel: (cfg) => `Pad GPIO ${cfg.nrfCsnGpio}`,
    electricalNote: () =>
      'SPI Chip Select (Active-Low). Default GPIO 10 uses ESP32-S3 native hardware FSPICS0.',
  },
  {
    pinNumber: 5,
    name: 'SCK',
    row: 1,
    col: 1,
    hexColor: '#22c55e',
    wireColorName: 'Green',
    configKey: 'nrfSckGpio',
    targetPadId: (cfg) => `GPIO${cfg.nrfSckGpio}`,
    targetLabel: (cfg) => `Pad GPIO ${cfg.nrfSckGpio}`,
    electricalNote: () =>
      'SPI Clock (4 MHz). Default GPIO 12 maps directly to ESP32-S3 native hardware FSPICLK.',
  },
  {
    pinNumber: 6,
    name: 'MOSI',
    row: 1,
    col: 0,
    hexColor: '#fdba74',
    wireColorName: 'Light Orange',
    configKey: 'nrfMosiGpio',
    targetPadId: (cfg) => `GPIO${cfg.nrfMosiGpio}`,
    targetLabel: (cfg) => `Pad GPIO ${cfg.nrfMosiGpio}`,
    electricalNote: () =>
      'SPI Master-Out Slave-In. Default GPIO 11 maps to ESP32-S3 native FSPID for zero-overhead FIFO writes (Auto-ACK pairing payloads).',
  },
  {
    pinNumber: 7,
    name: 'MISO',
    row: 0,
    col: 1,
    hexColor: '#a86434',
    wireColorName: 'Brown',
    configKey: 'nrfMisoGpio',
    targetPadId: (cfg) => `GPIO${cfg.nrfMisoGpio}`,
    targetLabel: (cfg) => `Pad GPIO ${cfg.nrfMisoGpio}`,
    electricalNote: () =>
      'SPI Master-In Slave-Out. Default GPIO 13 maps to ESP32-S3 native FSPIQ to clock in 10–22 byte K400 Plus RF payloads.',
  },
  {
    pinNumber: 8,
    name: 'IRQ',
    row: 0,
    col: 0,
    hexColor: '#ef4444',
    wireColorName: 'Red',
    configKey: 'nrfIrqGpio',
    targetPadId: (cfg) => `GPIO${cfg.nrfIrqGpio}`,
    targetLabel: (cfg) => `Pad GPIO ${cfg.nrfIrqGpio}`,
    electricalNote: () =>
      'Active-Low RX_DR Hardware Interrupt. Triggers Core 1 ISR within <25 µs of a K400 Plus keypress or trackpad movement.',
  },
];

export interface UsbDongleContact {
  pinNumber: 1 | 2 | 3 | 4;
  signal: 'VBUS (+5V)' | 'D- (Data -)' | 'D+ (Data +)' | 'GND (Ground)';
  standardColor: string;
  hexColor: string;
  targetPadLabel: (cfg: BridgeConfig) => string;
  electricalNote: (cfg: BridgeConfig) => string;
}

export const USB_UNIFYING_CONTACTS: UsbDongleContact[] = [
  {
    pinNumber: 1,
    signal: 'VBUS (+5V)',
    standardColor: 'Red',
    hexColor: '#ef4444',
    targetPadLabel: () => 'Pad 5V (Top-Left #1)',
    electricalNote: (cfg) =>
      cfg.topology === 'edge_pads_soft_host'
        ? 'Draws ~32 mA from the 5V pad, fed directly by the USB-C power cable plugged into the ESP32-S3-Zero.'
        : 'Connected to 5V pad; inject +5V power here (or via USB-C OTG Y-splitter) to power both board and dongle.',
  },
  {
    pinNumber: 2,
    signal: 'D- (Data -)',
    standardColor: 'White',
    hexColor: '#f8fafc',
    targetPadLabel: (cfg) =>
      cfg.topology === 'edge_pads_soft_host'
        ? `Pad GPIO ${cfg.dMinusGpio}`
        : 'USB-C Receptacle D- (Internal GPIO 19)',
    electricalNote: (cfg) =>
      cfg.topology === 'edge_pads_soft_host'
        ? `3.3V differential USB line polled by Core 1 at 240 MHz on GPIO ${cfg.dMinusGpio}.${
            cfg.pullDownMode === 'internal_plus_external_15k'
              ? ' Add a 15 kΩ pull-down resistor to GND for rock-solid Full-Speed idle signaling.'
              : ' Uses internal ESP32-S3 ~45 kΩ pull-down resistor enabled in software.'
          }`
        : 'Uses native ESP32-S3 USB-OTG hardware PHY on GPIO 19 inside the USB-C port (built-in 15 kΩ pull-downs).',
  },
  {
    pinNumber: 3,
    signal: 'D+ (Data +)',
    standardColor: 'Green',
    hexColor: '#10b981',
    targetPadLabel: (cfg) =>
      cfg.topology === 'edge_pads_soft_host'
        ? `Pad GPIO ${cfg.dPlusGpio}`
        : 'USB-C Receptacle D+ (Internal GPIO 20)',
    electricalNote: (cfg) =>
      cfg.topology === 'edge_pads_soft_host'
        ? `Full-Speed (12 Mbps) D+ line polled by Core 1 on GPIO ${cfg.dPlusGpio}. Keep D- and D+ wire lengths equal and under 25 mm.`
        : 'Uses native ESP32-S3 USB-OTG hardware PHY on GPIO 20 inside the USB-C port.',
  },
  {
    pinNumber: 4,
    signal: 'GND (Ground)',
    standardColor: 'Black',
    hexColor: '#94a3b8',
    targetPadLabel: () => 'Pad GND (Top-Left #2)',
    electricalNote: () =>
      'Common reference ground between ESP32-S3-Zero, USB-C power source, and Logitech Unifying Receiver metal shield.',
  },
];

export interface K400TestEvent {
  id: string;
  label: string;
  category: 'keyboard' | 'trackpad' | 'media';
  k400PhysicalAction: string;
  // USB Dongle Mode values
  unifyingUsbEndpoint: string;
  unifyingRawHex: string;
  // Dongle-less NRF24L01+ 2.4GHz ESB RF Mode values
  nrf24FrameType: string;
  nrf24RawRfHex: string;
  nrf24DecryptionNote: string;
  // Shared BLE Output to Xiaomi Pad 7
  bleReportId: '0x01 (Keyboard)' | '0x02 (Mouse/Trackpad)' | '0x03 (Consumer Media)';
  bleOutputHex: string;
  xiaomiPad7Behavior: string;
  latencyUs: number;
}

export const K400_TEST_EVENTS: K400TestEvent[] = [
  {
    id: 'typing_chord',
    label: '6KRO Keyboard Chord (Ctrl + C)',
    category: 'keyboard',
    k400PhysicalAction: 'Holding Left Ctrl + C on K400 Plus',
    unifyingUsbEndpoint: 'EP 0x81 (Boot Keyboard · Interface 0)',
    unifyingRawHex: '01 00 06 00 00 00 00 00',
    nrf24FrameType: 'Frame 0xD3 (22-Byte AES-128 Encrypted Keyboard)',
    nrf24RawRfHex: '00 D3 7A 4E 91 C2 08 5B 11 9F 00 04 1A 22 ... 6B',
    nrf24DecryptionNote:
      'Bytes 2..9 are XORed with AES-128-ECB(DerivedKey, 16-byte Counter Block) using ESP32-S3 hardware mbedtls (~18 µs), yielding clean 01 00 06 00 00 00 00 00.',
    bleReportId: '0x01 (Keyboard)',
    bleOutputHex: '01 01 00 06 00 00 00 00 00',
    xiaomiPad7Behavior: 'Sends standard 8-byte BLE HID keyboard chord (Ctrl+C) directly to Xiaomi HyperOS.',
    latencyUs: 1920,
  },
  {
    id: 'yellow_left_click',
    label: 'Top-Left Yellow Click Button',
    category: 'trackpad',
    k400PhysicalAction: 'Dedicated yellow left-click thumb button at top-left corner of K400 Plus',
    unifyingUsbEndpoint: 'EP 0x82 (HID Mouse · Interface 1)',
    unifyingRawHex: '02 01 00 00 00 00 00',
    nrf24FrameType: 'Frame 0xC2 (10-Byte Unencrypted Mouse/Trackpad)',
    nrf24RawRfHex: '00 C2 01 00 00 00 00 00 00 3D',
    nrf24DecryptionNote:
      'Logitech Unifying sends 0xC2 mouse & trackpad frames unencrypted; ESP32 verifies trailing checksum byte 0x3D and forwards immediately.',
    bleReportId: '0x02 (Mouse/Trackpad)',
    bleOutputHex: '02 01 00 00 00',
    xiaomiPad7Behavior: 'Triggers primary pointer tap/drag at current HyperOS cursor position without touching the trackpad.',
    latencyUs: 1680,
  },
  {
    id: 'trackpad_glide',
    label: 'Trackpad Diagonal Glide (+X, -Y)',
    category: 'trackpad',
    k400PhysicalAction: 'Single-finger swipe across K400 Plus 3.5-inch touch surface (12-bit signed X/Y deltas)',
    unifyingUsbEndpoint: 'EP 0x82 (HID Mouse · Interface 1)',
    unifyingRawHex: '02 00 18 F4 FF 00 00',
    nrf24FrameType: 'Frame 0xC2 (10-Byte Unencrypted 12-Bit X/Y)',
    nrf24RawRfHex: '00 C2 00 00 18 F4 FF 00 00 33',
    nrf24DecryptionNote:
      'Core 1 unpacks 12-bit signed dX (+24) and dY (-12) from bytes 4..6, multiplies by configured scaling factor, and queues BLE notification.',
    bleReportId: '0x02 (Mouse/Trackpad)',
    bleOutputHex: '02 00 21 EF 00',
    xiaomiPad7Behavior: 'Applies configured speed multiplier and updates Xiaomi Pad 7 144Hz pointer smoothly.',
    latencyUs: 1740,
  },
  {
    id: 'two_finger_scroll',
    label: 'Two-Finger Vertical Scroll',
    category: 'trackpad',
    k400PhysicalAction: 'Two fingers sliding vertically on K400 Plus trackpad (Unifying wheel delta byte)',
    unifyingUsbEndpoint: 'EP 0x82 (HID Mouse · Interface 1)',
    unifyingRawHex: '02 00 00 00 00 FE 00',
    nrf24FrameType: 'Frame 0xC2 (10-Byte Trackpad Wheel Byte 7)',
    nrf24RawRfHex: '00 C2 00 00 00 00 00 FE 00 40',
    nrf24DecryptionNote:
      'Byte 7 carries signed vertical scroll delta (-2 = 0xFE); Byte 8 carries horizontal pan delta.',
    bleReportId: '0x02 (Mouse/Trackpad)',
    bleOutputHex: '02 00 00 00 FE',
    xiaomiPad7Behavior: 'Scrolls active Xiaomi Pad 7 window or split-screen app via standard HID Wheel axis.',
    latencyUs: 1710,
  },
  {
    id: 'media_vol_up',
    label: 'Volume Up (Top-Right Media Key)',
    category: 'media',
    k400PhysicalAction: 'Dedicated Volume Up key above trackpad on K400 Plus',
    unifyingUsbEndpoint: 'EP 0x82 (HID Consumer · Report 0x03)',
    unifyingRawHex: '03 E9 00',
    nrf24FrameType: 'Frame 0xC3 (10-Byte Multimedia / Consumer Key)',
    nrf24RawRfHex: '00 C3 E9 00 00 00 00 00 00 54',
    nrf24DecryptionNote:
      'Bytes 2..3 carry standard 16-bit little-endian HID Consumer Usage ID 0x00E9 (Volume Up).',
    bleReportId: '0x03 (Consumer Media)',
    bleOutputHex: '03 E9 00',
    xiaomiPad7Behavior: 'Sends HID Consumer Usage 0x00E9 (Volume Increment), raising Xiaomi Pad 7 Dolby Atmos speakers.',
    latencyUs: 1690,
  },
  {
    id: 'media_vol_mute',
    label: 'Mute Audio Key',
    category: 'media',
    k400PhysicalAction: 'Dedicated Mute key next to Volume Down above trackpad',
    unifyingUsbEndpoint: 'EP 0x82 (HID Consumer · Report 0x03)',
    unifyingRawHex: '03 E2 00',
    nrf24FrameType: 'Frame 0xC3 (10-Byte Multimedia / Consumer Key)',
    nrf24RawRfHex: '00 C3 E2 00 00 00 00 00 00 5B',
    nrf24DecryptionNote:
      'Bytes 2..3 carry HID Consumer Usage 0x00E2 (Mute), forwarded straight to Report ID 0x03.',
    bleReportId: '0x03 (Consumer Media)',
    bleOutputHex: '03 E2 00',
    xiaomiPad7Behavior: 'Sends HID Consumer Usage 0x00E2 (Mute), toggling Xiaomi HyperOS system audio mute.',
    latencyUs: 1650,
  },
  {
    id: 'android_home',
    label: 'F1 / Android Home Key',
    category: 'media',
    k400PhysicalAction: 'Top-left Home icon key (F1 without Fn)',
    unifyingUsbEndpoint: 'EP 0x82 (HID Consumer · Report 0x03)',
    unifyingRawHex: '03 23 02',
    nrf24FrameType: 'Frame 0xC3 (10-Byte Multimedia / Consumer Key)',
    nrf24RawRfHex: '00 C3 23 02 00 00 00 00 00 18',
    nrf24DecryptionNote:
      'Bytes 2..3 carry 0x0223 (AC Home), mapped cleanly to Xiaomi HyperOS home launcher.',
    bleReportId: '0x03 (Consumer Media)',
    bleOutputHex: '03 23 02',
    xiaomiPad7Behavior: 'Sends HID Usage 0x0223 (AC Home), returning Xiaomi Pad 7 to the HyperOS home screen.',
    latencyUs: 1700,
  },
  {
    id: 'android_back',
    label: 'F2 / Android Back Navigation',
    category: 'media',
    k400PhysicalAction: 'Top-row Back arrow key (F2 without Fn)',
    unifyingUsbEndpoint: 'EP 0x82 (HID Consumer · Report 0x03)',
    unifyingRawHex: '03 24 02',
    nrf24FrameType: 'Frame 0xC3 (10-Byte Multimedia / Consumer Key)',
    nrf24RawRfHex: '00 C3 24 02 00 00 00 00 00 17',
    nrf24DecryptionNote:
      'Bytes 2..3 carry 0x0224 (AC Back), triggering Android universal Back gesture.',
    bleReportId: '0x03 (Consumer Media)',
    bleOutputHex: '03 24 02',
    xiaomiPad7Behavior: 'Sends HID Usage 0x0224 (AC Back), triggering universal Android Back navigation on Xiaomi Pad 7.',
    latencyUs: 1680,
  },
];

export interface UnifyingPairingStep {
  step: number;
  title: string;
  direction: 'K400 Plus → S3-Zero (nRF24)' | 'S3-Zero (nRF24) → K400 Plus (Auto-ACK)';
  channel: string;
  packetHex: string;
  description: string;
}

export const UNIFYING_PAIRING_STEPS: UnifyingPairingStep[] = [
  {
    step: 1,
    title: 'Step 1 · Pairing Request & RF Address Assignment',
    direction: 'K400 Plus → S3-Zero (nRF24)',
    channel: 'Ch 5 (2405 MHz) · Addr BB:0A:DC:A5:75',
    packetHex: '00 5F 01 ... [WPID 40 4D = K400 Plus] ...',
    description:
      'Hold the onboard B (BOOT / GPIO 0) button on ESP32-S3-Zero for 2s (LED turns Magenta), then switch your K400 Plus OFF and ON. K400 broadcasts Pairing Req #1; S3-Zero replies via ESB Auto-ACK payload assigning a new 5-byte working RF address.',
  },
  {
    step: 2,
    title: 'Step 2 · Device Capabilities & Nonce Exchange',
    direction: 'S3-Zero (nRF24) → K400 Plus (Auto-ACK)',
    channel: 'New Working Channel · Assigned 5-Byte Addr',
    packetHex: '01 5F 02 [DevNonce 4B] [Serial 4B] [CryptoFlags]',
    description:
      'Both switch to the newly assigned 5-byte RF address. K400 sends its 4-byte device nonce and hardware serial; S3-Zero responds with its 4-byte dongle nonce and confirms AES-128 keyboard encryption support.',
  },
  {
    step: 3,
    title: 'Step 3 · 16-Byte AES-128 Key Derivation & NVS Save',
    direction: 'K400 Plus → S3-Zero (nRF24)',
    channel: 'Working Channel · Persisted to ESP32 NVS Flash',
    packetHex: '01 5F 03 [Encrypted Key Material 16B] -> NVS',
    description:
      'Using the Lekensteyn / decrazyo Unifying key schedule (permuting the 16-byte key material with the exchanged nonces), ESP32-S3 derives the exact 16-byte AES-128 key and saves it permanently to internal flash—zero Logitech dongle needed ever again.',
  },
];
