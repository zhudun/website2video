#!/bin/bash
# First installation only. Never replace an existing app, unit or listener.
set -euo pipefail
root=/opt/website2video
unit=website2video@.service
if [[ $EUID -ne 0 || ! -d /run/systemd/system ]]; then
  echo 'This install requires root and systemd.'
  exit 1
fi
if [[ -e $root || -L $root || -e /var/lib/website2video || -e /etc/systemd/system/$unit ]] ||
    systemctl cat "$unit" >/dev/null 2>&1 || getent passwd website2video >/dev/null; then
  echo 'Existing installation or user found. Left unchanged.'
  exit 1
fi
listeners=$(ss -H -ltn 'sport = :8180')
if [[ -n $listeners ]]; then
  echo 'Port 8180 is occupied. Left unchanged.'
  exit 1
fi
umask 022
mkdir -m 755 "$root"
cp -R dist server shared.ts package.json assets node_modules "$root/"
chmod -R a+rX "$root"
install -m 755 "$(command -v node)" "$root/node"
printf 'CAPTURE_MODE=browser\n' > "$root/.env"
chmod 600 "$root/.env"
install -m 644 "deploy/$unit" "/etc/systemd/system/$unit"
systemctl daemon-reload
services=(website2video@app.service website2video@worker.service)
systemctl start "${services[@]}"
for attempt in {1..25}; do
  if curl -fs --max-time 2 http://127.0.0.1:8180/health >/dev/null; then break; fi
  sleep 1
done
if ! systemctl is-active --quiet "${services[0]}" || ! systemctl is-active --quiet "${services[1]}" ||
   ! curl -fsS --max-time 2 http://127.0.0.1:8180/health; then
  journalctl --no-pager -u "${services[0]}" -u "${services[1]}" -n 25
  exit 1
fi
echo
systemctl enable "${services[@]}"
node deploy/verify.ts
