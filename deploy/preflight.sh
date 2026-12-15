#!/bin/sh
# Read-only diagnostic; never reads environment files, credentials or IP addresses.
set -eu
printf '\n== OS ==\n'
if [ -r /etc/os-release ]; then grep -E '^(PRETTY_NAME|ID|VERSION_ID)=' /etc/os-release || true; fi
uname -m
printf '\n== Init system ==\n'
ps -p 1 -o comm=
printf '\n== Memory (MiB) ==\n'
free -m
printf '\n== Disk ==\n'
df -h /
printf '\n== Cgroup memory limit (bytes; max means unlimited) ==\n'
for f in /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory/memory.limit_in_bytes; do
 if [ -r "$f" ]; then cat "$f"; fi
done
printf '\n== Node ==\n'
if command -v node >/dev/null 2>&1; then node --version; else printf 'Node not installed\n'; fi
printf '\n== Cloudflared ==\n'
if command -v cloudflared >/dev/null 2>&1; then cloudflared --version; else printf 'cloudflared not installed\n'; fi
printf '\n== Systemd ==\n'
if command -v systemctl >/dev/null 2>&1; then systemctl --version | head -n 1; else printf 'systemctl not installed\n'; fi
