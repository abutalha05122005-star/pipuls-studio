export type HeaderPinType = '3v3' | '5v' | 'gnd' | 'gpio' | 'eeprom';
export interface HeaderPin {
  pin: number;
  type: HeaderPinType;
  bcm: number | null;
  name: string;
  /** What the pin is usually used for. */
  fn: string;
  bus: 'I2C' | 'SPI' | 'UART' | 'PWM' | null;
}

const power = (pin: number, type: '3v3' | '5v' | 'gnd'): HeaderPin => ({
  pin,
  type,
  bcm: null,
  name: type === '3v3' ? '3.3V' : type === '5v' ? '5V' : 'GND',
  fn: type === 'gnd' ? 'Ground' : 'Power',
  bus: null
});
const gpio = (pin: number, bcm: number, fn: string, bus: HeaderPin['bus'] = null): HeaderPin => ({
  pin,
  type: bcm < 2 ? 'eeprom' : 'gpio',
  bcm,
  name: `GPIO ${bcm}`,
  fn,
  bus
});

/** The 40-pin header on every Raspberry Pi since the B+, in physical pin order. */
export const HEADER: HeaderPin[] = [
  power(1, '3v3'),
  power(2, '5v'),
  gpio(3, 2, 'I2C1 SDA', 'I2C'),
  power(4, '5v'),
  gpio(5, 3, 'I2C1 SCL', 'I2C'),
  power(6, 'gnd'),
  gpio(7, 4, 'GPCLK0, 1-Wire'),
  gpio(8, 14, 'UART TX', 'UART'),
  power(9, 'gnd'),
  gpio(10, 15, 'UART RX', 'UART'),
  gpio(11, 17, 'SPI1 CE1', 'SPI'),
  gpio(12, 18, 'PWM0, PCM CLK', 'PWM'),
  gpio(13, 27, 'General use'),
  power(14, 'gnd'),
  gpio(15, 22, 'General use'),
  gpio(16, 23, 'General use'),
  power(17, '3v3'),
  gpio(18, 24, 'General use'),
  gpio(19, 10, 'SPI0 MOSI', 'SPI'),
  power(20, 'gnd'),
  gpio(21, 9, 'SPI0 MISO', 'SPI'),
  gpio(22, 25, 'General use'),
  gpio(23, 11, 'SPI0 SCLK', 'SPI'),
  gpio(24, 8, 'SPI0 CE0', 'SPI'),
  power(25, 'gnd'),
  gpio(26, 7, 'SPI0 CE1', 'SPI'),
  gpio(27, 0, 'HAT EEPROM SDA'),
  gpio(28, 1, 'HAT EEPROM SCL'),
  gpio(29, 5, 'GPCLK1'),
  power(30, 'gnd'),
  gpio(31, 6, 'GPCLK2'),
  gpio(32, 12, 'PWM0', 'PWM'),
  gpio(33, 13, 'PWM1', 'PWM'),
  power(34, 'gnd'),
  gpio(35, 19, 'SPI1 MISO, PWM1', 'SPI'),
  gpio(36, 16, 'SPI1 CE2', 'SPI'),
  gpio(37, 26, 'General use'),
  gpio(38, 20, 'SPI1 MOSI', 'SPI'),
  power(39, 'gnd'),
  gpio(40, 21, 'SPI1 SCLK', 'SPI')
];
