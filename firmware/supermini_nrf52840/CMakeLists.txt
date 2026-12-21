# CMakeLists.txt — SuperMini nRF52840 Single-Chip Unifying Bridge
cmake_minimum_required(VERSION 3.20.0)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(nrf52840_unifying_ble_bridge)

target_sources(app PRIVATE
  src/main.c
)
