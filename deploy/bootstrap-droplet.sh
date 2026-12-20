#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# One-time setup of a fresh Ubuntu 22.04/24.04 server (DigitalOcean Droplet) for TrustDesk.
# Run as root:   bash deploy/bootstrap-droplet.sh
#
# Installs Docker Engine + Compose from Docker's apt repository, enables a firewall
# (SSH, HTTP, HTTPS only), automatic security updates, fail2ban for SSH, a 2 GB swap file
# (Docker builds on 1-2 GB droplets need it), Docker log rotation, and a non-root `deploy`
# user that can run Docker. Safe to re-run.
# ---------------------------------------------------------------------------
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root (sudo bash deploy/bootstrap-droplet.sh)." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
if [ "${ID:-}" != "ubuntu" ]; then
  echo "This script supports Ubuntu only (found: ${ID:-unknown})." >&2
  exit 1
fi

echo "==> System packages"
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl git ufw fail2ban unattended-upgrades

echo "==> Docker Engine and Compose plugin"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if [ ! -f /etc/docker/daemon.json ]; then
  cat > /etc/docker/daemon.json <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" }
}
JSON
fi
systemctl enable --now docker
systemctl restart docker
docker compose version

echo "==> Firewall (SSH, HTTP, HTTPS)"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
# Note: only Caddy publishes ports (80/443). The API and PostgreSQL are not published, so
# Docker's own iptables rules do not expose them either.

echo "==> Automatic security updates and SSH brute-force protection"
dpkg-reconfigure -f noninteractive unattended-upgrades
systemctl enable --now fail2ban

echo "==> Swap"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> deploy user"
if ! id deploy >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" deploy
fi
usermod -aG docker deploy
if [ -f /root/.ssh/authorized_keys ] && [ ! -f /home/deploy/.ssh/authorized_keys ]; then
  install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
  install -m 600 -o deploy -g deploy /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
fi
install -d -m 700 -o deploy -g deploy /var/backups/trustdesk

echo
echo "Done. Next, as the deploy user:"
echo "  ssh deploy@<server-ip>"
echo "  git clone https://github.com/<you>/trustdesk-capstone.git && cd trustdesk-capstone"
echo "  cp .env.example .env && nano .env    # secrets, DOMAIN, LLM settings"
echo "  ./deploy/deploy.sh"
