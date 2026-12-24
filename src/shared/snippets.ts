import type { Snippet } from './types';

export const SNIPPET_CATEGORIES = ['System', 'Thermal & Power', 'Storage', 'Network', 'GPIO', 'Services', 'Tailscale', 'Security', 'Custom'];

const s = (id: string, category: string, title: string, command: string, description: string, sudo = false): Snippet => ({
  id: `builtin-${id}`,
  category,
  title,
  command,
  description,
  sudo,
  custom: false
});

export const BUILTIN_SNIPPETS: Snippet[] = [
  s('temp', 'Thermal & Power', 'SoC temperature', 'vcgencmd measure_temp', 'Current chip temperature'),
  s('throttled', 'Thermal & Power', 'Throttling and voltage', 'vcgencmd get_throttled', 'Under-voltage, frequency cap and throttling flags'),
  s('clock', 'Thermal & Power', 'CPU clock speed', 'vcgencmd measure_clock arm', 'Current ARM clock in Hz'),
  s('volts', 'Thermal & Power', 'Core voltage', 'vcgencmd measure_volts core', 'Current core rail voltage'),
  s('pinout', 'GPIO', 'Board pinout', 'pinout', 'Diagram of the board and its 40-pin header'),
  s('pinctrl', 'GPIO', 'Pin states', 'pinctrl get 2-27 || raspi-gpio get 2-27', 'Mode, pull and level of every GPIO pin'),
  s('df', 'Storage', 'Disk space', 'df -h', 'Space used on every mounted disk'),
  s('lsblk', 'Storage', 'Disks and partitions', 'lsblk', 'Tree of attached storage'),
  s('free', 'System', 'Memory and swap', 'free -h', 'Memory in use, free and cached'),
  s('top', 'System', 'Busiest processes', 'top -bn1 | head -n 20', 'Snapshot of load and the top processes'),
  s('dmesg', 'System', 'Recent kernel messages', 'dmesg -T | tail -n 30', 'Last 30 hardware and driver events', true),
  s('lsusb', 'System', 'USB devices', 'lsusb', 'Everything plugged into USB'),
  s('release', 'System', 'OS and kernel', 'uname -a && cat /etc/os-release', 'Distribution, version and kernel'),
  s('apt', 'System', 'Check for updates', 'apt-get update && apt list --upgradable', 'Refresh package lists and show pending updates', true),
  s('ip', 'Network', 'Interfaces and addresses', 'ip -br addr', 'Every network interface with its state and IP'),
  s('wifi', 'Network', 'Wi-Fi signal', 'iw dev wlan0 link || iwconfig wlan0', 'Network name, signal strength and bit rate'),
  s('failed', 'Services', 'Failed services', 'systemctl --failed', 'Services that crashed or did not start'),
  s('ts-status', 'Tailscale', 'Tailscale status', 'tailscale status', 'Every device on your tailnet'),
  s('ts-netcheck', 'Tailscale', 'Tailscale network check', 'tailscale netcheck', 'NAT type and nearest relay'),
  s('ts-ip', 'Tailscale', 'Tailscale address', 'tailscale ip', "This machine's Tailscale addresses"),
  s('ts-ssh', 'Tailscale', 'Turn on Tailscale SSH', 'tailscale set --ssh', 'Allow SSH sign-in through Tailscale', true),
  s('nmap', 'Security', 'Scan this machine', 'nmap -sV -T4 --top-ports 50 127.0.0.1', 'Open ports and the services behind them'),
  s('sockets', 'Security', 'Listening sockets', 'ss -tulnp', 'Every open TCP and UDP port with its process', true),
  s('routes', 'Security', 'Routes and neighbours', 'ip route && ip neigh', 'Routing table and nearby devices'),
  s('firewall', 'Security', 'Firewall rules', 'ufw status verbose || iptables -L -n -v', 'Active firewall rules', true)
];
