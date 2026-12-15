# Phase 6 — GardaPay sandbox on NAT VPS
This is a deployment template, not a deployed service. Assumes Linux x86_64, Debian 12 or Ubuntu 22.04/24.04, working systemd, root/sudo access, adequate free RAM/disk and a supported Node.js 22 (at least 22.13) installed at /usr/local/bin/node. Check actual OS and cgroup constraints first; do not change firewall/SSH, swap or distro blindly. Other NAT/container setups may lack systemd or memory-controller support. Use official Node.js distributions and verify release checksums. No Docker, npm dependencies, nginx, or database daemon needed.

## Preflight
Run sh deploy/preflight.sh from cloned repo, or cat /etc/os-release; uname -m; ps -p 1 -o comm=; free -m; df -h /; node --version. Do not send SSH credentials, API keys or tunnel token. If memory is tight, run tests on PC, not simultaneously with service on VPS. MemoryHigh 160M, MemoryMax 224M and old-space 96M are initial caps, not measured consumption; check systemctl status and MemoryCurrent, adjust after measurements. Cloudflared and OS need their own headroom; 512 MB is not a guaranteed capacity.

## Install service
After preflight and Node installation (verify /usr/local/bin/node --version and node:sqlite support), use a dedicated unprivileged account. The commands below assume fresh installation, repo accessible via git, and sudo. For private repo use authorized read-only deploy credentials; never embed them in clone URL. Do not overwrite an existing /opt/gardapay, environment or database.
```sh
sudo useradd --system --user-group --home-dir /var/lib/gardapay --no-create-home --shell /usr/sbin/nologin gardapay
sudo git clone https://github.com/dimaskurniawan-dev/gardapay.git /opt/gardapay
sudo install -d -m 0700 /etc/gardapay
sudo install -m 0600 /opt/gardapay/deploy/gardapay.env.example /etc/gardapay/gardapay.env
sudoedit /etc/gardapay/gardapay.env
sudo install -m 0644 /opt/gardapay/deploy/gardapay.service /etc/systemd/system/gardapay.service
sudo systemctl daemon-reload
sudo systemctl enable --now gardapay
curl --fail http://127.0.0.1:3001/health
sudo systemctl status gardapay --no-pager
sudo systemctl show gardapay -p MemoryCurrent -p MemoryPeak
```
Set distinct random 64-character hex keys privately. For initial independent staging, use fresh keys and empty database. Existing local Droply orders reference the original gateway database and must not be pointed at a fresh instance expecting history to exist. If migrating sandbox history, transfer a verified SQLite snapshot securely with original keys; stop writes on old gateway and reconcile outstanding events before cutover. Never transfer a live WAL database by copying only its main file. Keep mock and webhook off until explicitly configured. Service binds loopback; no public firewall opening. Unit file assumes /usr/local/bin/node; adjust ExecStart in both units if necessary. No secrets in unit files. Code root-owned, mutable data service-owned.

## Private initial access
From Windows CMD use SSH local forwarding: ssh -N -L 3001:127.0.0.1:3001 -p YOUR_SSH_PORT YOUR_USER@YOUR_VPS_HOST . Stop the local GardaPay first to free port 3001. Keep ssh running; open http://127.0.0.1:3001/admin, exact PUBLIC_ORIGIN. Do not use wildcard local bind. Droply local can call the tunnel at its configured local origin if keys match, but VPS cannot call your PC's localhost webhook. Leave webhook disabled in this stage; polling works for new sandbox orders. Old local invoices stay on old database.

## Cloudflare named tunnel
Official guide: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/ . Need a domain/zone managed by Cloudflare and outbound 7844 TCP/UDP plus HTTPS/DNS. Install official cloudflared for actual OS/architecture. Create remotely-managed tunnel in dashboard, install connector using displayed service command privately, map chosen hostname (example pay.example.com) to http://127.0.0.1:3001. Configure Cloudflare Access default-deny on entire sandbox hostname BEFORE publishing route; allow only authorized testers with verified identities. Do not expose unprotected sandbox API or dashboard. Change PUBLIC_ORIGIN to exact https://hostname and restart GardaPay. Use Cloudflare Access identity login for browser; merchant server-to-server integration through Access needs separate service credentials and adapter headers (not yet implemented); do not disable Access to make it work. Droply deployed webhook endpoint needs reachable HTTPS URL and matching HMAC secret; not PC localhost. For this phase keep Droply on SSH-forwarded local staging or use a separate staging setup until Access integration and origin changes are coordinated. Never share tunnel token or store it in git.
Check cloudflared service status and tunnel health. Confirm browser admin requires Access AND GardaPay session. No Quick Tunnel for sensitive data. Tunnel is networking, not full security.

## Backup and maintenance
Manual backup:
```sh
sudo install -m 0644 /opt/gardapay/deploy/gardapay-backup.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start gardapay-backup.service
sudo journalctl -u gardapay-backup.service -n 20 --no-pager
```
Backups in /var/lib/gardapay/backups. Optional timer: install gardapay-backup.timer in /etc/systemd/system, daemon-reload, enable --now gardapay-backup.timer. Check disk and RAM first. No auto-delete; arrange encrypted offsite copy and retention, verify restore separately. Timer may overlap gateway load; disable if memory insufficient. Updates: verify release/tests, backup, stop service, git pull --ff-only as owner, review unit changes, restart. Keep old DB and backup safe; never overwrite env. Check journalctl -u gardapay -n 30 --no-pager (redact secrets before sharing). If startup fails, inspect logs; no destructive reset.
Payment remains sandbox. Actual script not installed. VPS access, OS, domain, tunnel and capacity are unverified.
