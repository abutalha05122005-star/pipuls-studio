#!/bin/sh
# Starts a real OpenSSH server for the tests, on port 2222, for this machine only.
# It makes three throwaway users: sudo asks the first for a password, asks the second for nothing, and refuses the third.
# Run as root inside a disposable container. Never run it on a machine you care about.
set -e
[ "$(id -u)" = 0 ] || { echo "run as root in a disposable container" >&2; exit 1; }
[ -n "$PIPULSE_TEST_CONTAINER" ] || { echo "set PIPULSE_TEST_CONTAINER=1 to confirm this is a disposable container" >&2; exit 1; }
dir=${1:-/tmp/pipulse-sshd}
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$dir" /run/sshd

for user in pitest pifree pinosudo; do
  id "$user" >/dev/null 2>&1 || useradd -m -s /bin/bash "$user"
done
# GitHub's machines have default access lists on /home, which would hide what the tests set with chmod.
if command -v setfacl >/dev/null; then setfacl -R -b /home/pitest /home/pifree; fi
echo 'pitest:correct horse' | chpasswd
echo 'pifree:free pass' | chpasswd
echo 'pinosudo:correct horse' | chpasswd
echo 'pitest ALL=(ALL) ALL' > /etc/sudoers.d/pipulse-test
echo 'pifree ALL=(ALL) NOPASSWD: ALL' >> /etc/sudoers.d/pipulse-test
# On some systems, such as Kali, sudo does not look in /usr/local/bin.
echo 'Defaults:pitest secure_path="/usr/sbin:/usr/bin:/sbin:/bin"' >> /etc/sudoers.d/pipulse-test
chmod 440 /etc/sudoers.d/pipulse-test

[ -f "$dir/host_key" ] || ssh-keygen -q -t ed25519 -N '' -f "$dir/host_key"
[ -f "$dir/client_key" ] || ssh-keygen -q -t ed25519 -N 'key phrase' -f "$dir/client_key"
# For tests/app. It has no passphrase, because the app can't save one on a Linux test machine.
[ -f "$dir/app_key" ] || ssh-keygen -q -t ed25519 -N '' -f "$dir/app_key"
install -d -m 700 -o pifree -g pifree /home/pifree/.ssh
install -m 600 -o pifree -g pifree "$dir/client_key.pub" /home/pifree/.ssh/authorized_keys

# Stand-ins that print the same format as the Raspberry Pi tools.
install -m 755 "$here"/pi-tools/* /usr/local/bin/

cat > "$dir/sshd_config" <<CONF
Port 2222
ListenAddress 127.0.0.1
HostKey $dir/host_key
PidFile $dir/sshd.pid
PasswordAuthentication yes
KbdInteractiveAuthentication no
UsePAM no
AllowUsers pitest pifree pinosudo
Subsystem sftp internal-sftp
# The second file holds the key for tests/app, so the two suites do not overwrite each other.
AuthorizedKeysFile .ssh/authorized_keys .ssh/authorized_keys2
MaxSessions 50
MaxStartups 100:30:200
CONF
[ -f "$dir/sshd.pid" ] && kill "$(cat "$dir/sshd.pid")" 2>/dev/null || true
sleep 0.3
/usr/sbin/sshd -f "$dir/sshd_config" -E "$dir/sshd.log"
echo "sshd is listening on 127.0.0.1:2222"
