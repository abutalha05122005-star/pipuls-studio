#!/bin/sh
# Starts a real OpenSSH server for the tests, on port 2222, for this machine only.
# It makes two throwaway users: one whose sudo asks for a password, and one whose sudo does not.
# Run as root inside a disposable container. Never run it on a machine you care about.
set -e
[ "$(id -u)" = 0 ] || { echo "run as root in a disposable container" >&2; exit 1; }
[ -n "$PIPULSE_TEST_CONTAINER" ] || { echo "set PIPULSE_TEST_CONTAINER=1 to confirm this is a disposable container" >&2; exit 1; }
dir=${1:-/tmp/pipulse-sshd}
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$dir" /run/sshd

for user in pitest pifree; do
  id "$user" >/dev/null 2>&1 || useradd -m -s /bin/bash "$user"
done
echo 'pitest:correct horse' | chpasswd
echo 'pifree:free pass' | chpasswd
echo 'pitest ALL=(ALL) ALL' > /etc/sudoers.d/pipulse-test
echo 'pifree ALL=(ALL) NOPASSWD: ALL' >> /etc/sudoers.d/pipulse-test
# On some systems, such as Kali, sudo does not look in /usr/local/bin.
echo 'Defaults:pitest secure_path="/opt/pipulse-test:/usr/sbin:/usr/bin:/sbin:/bin"' >> /etc/sudoers.d/pipulse-test
chmod 440 /etc/sudoers.d/pipulse-test

[ -f "$dir/host_key" ] || ssh-keygen -q -t ed25519 -N '' -f "$dir/host_key"
[ -f "$dir/client_key" ] || ssh-keygen -q -t ed25519 -N 'key phrase' -f "$dir/client_key"
# Nobody accepts this one.
[ -f "$dir/other_key" ] || ssh-keygen -q -t ed25519 -N '' -f "$dir/other_key"
install -d -m 700 -o pifree -g pifree /home/pifree/.ssh
install -m 600 -o pifree -g pifree "$dir/client_key.pub" /home/pifree/.ssh/authorized_keys
install -d -m 700 -o pitest -g pitest /home/pitest/.ssh
install -m 600 -o pitest -g pitest "$dir/client_key.pub" /home/pitest/.ssh/authorized_keys

# Stand-ins that print the same format as the tools on a Raspberry Pi. They hide the real ones on this machine.
install -m 755 "$here"/pi-tools/* /usr/local/bin/
# These replace the container's own tools for sudo too. pinctrl stays out, since sudo on Kali doesn't find it either.
install -d /opt/pipulse-test
for tool in systemctl journalctl tailscale; do ln -sf "/usr/local/bin/$tool" /opt/pipulse-test/; done

cat > "$dir/sshd_config" <<CONF
Port 2222
ListenAddress 127.0.0.1
HostKey $dir/host_key
PidFile $dir/sshd.pid
PasswordAuthentication yes
KbdInteractiveAuthentication no
UsePAM no
AllowUsers pitest pifree
Subsystem sftp internal-sftp
MaxSessions 50
MaxStartups 100:30:200
CONF
[ -f "$dir/sshd.pid" ] && kill "$(cat "$dir/sshd.pid")" 2>/dev/null || true
sleep 0.3
/usr/sbin/sshd -f "$dir/sshd_config" -E "$dir/sshd.log"
echo "sshd is listening on 127.0.0.1:2222"
