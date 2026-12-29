#!/bin/bash
# ZCL: gets the Ubuntu server ready to receive internet usage records (NetFlow) from the firewall.
# Safe to run again. Raw records are kept 7 days (at most 10 GB); only the "librenms" user can read them.
# Undo:  sudo systemctl disable --now zcl-usage
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
DIR=/var/lib/zcl-usage; PORT=2055
FW=$(ip -4 route show default | awk '{print $3; exit}')
[ -n "$FW" ] || { echo "Could not find the firewall's address. Nothing was changed."; exit 1; }
command -v nfcapd >/dev/null || { echo "Installing the receiver, one moment..."; apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nfdump >/dev/null; }
# The package starts its own copy on the same port: ours replaces it
systemctl disable --now nfdump.service nfdump@default.service >/dev/null 2>&1 || true
[ -f /etc/nfdump/default.conf ] && echo "options=''" > /etc/nfdump/default.conf
install -d -o librenms -g librenms -m 750 "$DIR"
runuser -u librenms -- nfexpire -u "$DIR" -t 7d -s 10g >/dev/null 2>&1
runuser -u librenms -- nfexpire -r "$DIR" >/dev/null 2>&1
cat > /etc/systemd/system/zcl-usage.service <<U
[Unit]
Description=ZCL internet usage receiver (NetFlow from the firewall)
After=network-online.target
Wants=network-online.target
[Service]
User=librenms
Group=librenms
UMask=0027
ExecStart=/usr/bin/nfcapd -w $DIR -p $PORT -t 300 -e
Restart=on-failure
RestartSec=10
# Records are only accepted from the firewall
IPAddressDeny=any
IPAddressAllow=$FW localhost
[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload
systemctl enable zcl-usage >/dev/null 2>&1
systemctl restart zcl-usage
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow from "$FW" to any port $PORT proto udp >/dev/null; fi
sleep 3
if systemctl is-active -q zcl-usage && ss -lun | grep -q ":$PORT "; then echo "READY. Waiting for usage records from $FW on port $PORT."
else echo "NOT READY. Send this to Claude:"; journalctl -u zcl-usage -n 8 --no-pager; exit 1; fi
