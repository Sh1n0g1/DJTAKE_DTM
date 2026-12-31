#!/usr/bin/env bash
# 新しいUbuntuサーバーの下準備。rootで1回だけ実行する(もう一度実行しても壊れない)。
#   更新、スワップ4GB、ファイアウォール(22/80/443だけ)、Docker、nginx、certbot、自動の安全更新
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "rootで実行してください"; exit 1; }
. /etc/os-release; [ "$ID" = ubuntu ] || { echo "Ubuntu用です"; exit 1; }
! command -v cloud-init >/dev/null || timeout 300 cloud-init status --wait >/dev/null || true   # 作った直後の初期化とぶつからないようにする
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
apt-get -o DPkg::Lock::Timeout=300 update -q
apt-get -o DPkg::Lock::Timeout=300 -o Dpkg::Options::=--force-confold -yq upgrade
apt-get -yq install ca-certificates curl ufw nginx certbot python3-certbot-nginx unattended-upgrades

if [ -z "$(swapon --noheadings)" ]; then   # 書き出しが重なった時に、メモリ不足で止まりにくくする
  fallocate -l 4G /swapfile; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo 'vm.swappiness=10' > /etc/sysctl.d/60-djtk.conf; sysctl -q -p /etc/sysctl.d/60-djtk.conf
fi

if ! command -v docker >/dev/null; then   # https://docs.docker.com/engine/install/ubuntu/
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc; chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -q; apt-get -yq install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp   # SSHを許可してから有効にする
ufw default deny incoming; ufw --force enable
systemctl enable --now docker nginx unattended-upgrades
echo SETUP_DONE
