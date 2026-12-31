#!/bin/bash
# ZCL: sends Wazuh's summary to the Command Centre every 5 minutes. Run on the Wazuh server. Safe to run again; it then asks nothing and keeps the key.
# It makes an account in Wazuh that can only read four kinds of lists, and a Linux user of its own to run as.
# Undo:  sudo rm -r /etc/cron.d/zcl-security /etc/zcl-security.json /var/lib/zcl-security
set -euo pipefail
stop() { echo "$1"; exit 1; }
[ "$(id -u)" = 0 ] || stop "Run this with sudo."
SITE=${ZCL_SITE:-https://zcl-dashboard.github.io/command}; C=/etc/zcl-security.json; H=https://127.0.0.1:9200
ADMIN=$(grep '^WAZUH_INDEXER_ADMIN_PASSWORD=' /etc/wazuh-indexer/export/credentials.env | cut -d= -f2-) || true
[ -n "$ADMIN" ] || stop "The Wazuh password file was not found. Is this the Wazuh server? Nothing was changed."
install -d -m 755 /opt/zcl; T=$(mktemp); trap 'rm -f "$T"; stty echo 2>/dev/null || true' EXIT
curl -fsS "$SITE/zcl-security.py?$(date +%s)" -o "$T" || stop "Could not download it. Try again."
python3 -m py_compile "$T" || stop "It did not download properly. Try again."
install -m 644 "$T" /opt/zcl/zcl-security.py
KEY=$(python3 -c 'import json;print(json.load(open("/etc/zcl-security.json"))["key"])' 2>/dev/null) || KEY=
if [ -z "$KEY" ]; then
  read -rsp "Paste the security key, then press Enter (it stays hidden): " KEY; echo; KEY=$(tr -d '[:space:]' <<<"$KEY")
  [[ $KEY =~ ^zcw-[0-9a-f]{64}$ ]] || stop "That is not a full key. Nothing was changed. Copy it again and retry."
  printf %s "$KEY" | python3 /opt/zcl/zcl-security.py --key || stop "The Command Centre refused the key. Nothing was changed."
fi
api() { local r; r=$(printf 'user = "admin:%s"' "$ADMIN" | curl -ksS -m 30 -K - -X PUT "$H/_plugins/_security/api/$1" -H 'Content-Type: application/json' -d "$2" -o /dev/null -w '%{http_code}'); [[ $r == 20* ]] || stop "Wazuh did not accept the read-only account ($1, $r). Send this to Claude."; }
PW="Zcl.$(openssl rand -hex 20)"
api roles/zcl_reader '{"cluster_permissions":["cluster_composite_ops_ro"],"index_permissions":[{"index_patterns":["wazuh-findings-v5-*",".ds-wazuh-findings-v5-*","wazuh-metrics-agents*",".ds-wazuh-metrics-agents*","wazuh-states-vulnerabilities*","wazuh-states-inventory-system*"],"allowed_actions":["read"]}]}'
api internalusers/zcl_reader "{\"password\":\"$PW\"}"
api rolesmapping/zcl_reader '{"users":["zcl_reader"]}'
id zclsec >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin zclsec
install -d -o zclsec -g zclsec -m 750 /var/lib/zcl-security
touch "$C"; chown root:zclsec "$C"; chmod 640 "$C"; printf '{"user":"zcl_reader","password":"%s","key":"%s"}\n' "$PW" "$KEY" > "$C"
echo '*/5 * * * * zclsec /usr/bin/python3 /opt/zcl/zcl-security.py 2>&1 | /usr/bin/logger -t zcl-security' > /etc/cron.d/zcl-security
echo; sudo -u zclsec python3 /opt/zcl/zcl-security.py --look; echo; sudo -u zclsec python3 /opt/zcl/zcl-security.py && echo "READY. The Security tab is updated every 5 minutes."
