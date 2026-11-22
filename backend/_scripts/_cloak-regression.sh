#!/usr/bin/env bash
# Regressão do cloaker: varre domínios × funis × cenários e classifica a resposta.
# Uso: BYPASS=<token> bash _cloak-regression.sh
# Classifica: WHITE (blog CyberShield) | OFFER (funil) | OTHER
set -u

BYPASS="${BYPASS:-}"
US_RES="73.162.100.50"          # residencial US (passa)
DC_IP="34.120.0.12"             # Google Cloud (deve cair por datacenter)
UA_IPHONE='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
UA_INAPP='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 [FBAN/FBIOS;FBAV/450.0]'
UA_BOT='facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'
UA_DESK='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
TMP=$(mktemp)

classify() { # $1=file
  python3 - "$1" <<'PY'
import sys, re
h=open(sys.argv[1],errors='replace').read()
n=len(h)
white = ('CyberShield' in h) and ('rel="canonical"' in h or "rel='canonical'" in h)
fp = 'cloak-fp.js' in h
offer_tag = 'data-cf-where="offer"' in h
pix=sorted(set(re.findall(r'\b(20173\d{9,11}|72629\d{9,11}|15677\d{9,11})\b',h)))
# OFFER = marcador de oferta injetado, OU pixel de compra, OU página grande do funil.
# WHITE = blog CyberShield sem nada disso. (A white "turbinada" dos bots tem SEO
# extra e fica ~53k, mas sem pixel e sem offer-tag — continua WHITE.)
offer = offer_tag or bool(pix) or (n>100000)
label = 'OFFER' if offer else ('WHITE' if white else 'OTHER')
print(f"{label}|{n}|fp={'Y' if fp else 'N'}|pix={','.join(pix) if pix else '-'}")
PY
}

hit() { # $1=label $2=url $3=ua $4=xff $5=extra_header
  local code
  code=$(/usr/bin/curl -sk -A "$3" \
    ${4:+-H "X-Forwarded-For: $4"} \
    -H 'Accept: text/html,application/xhtml+xml' -H 'Accept-Language: en-US,en' \
    ${5:+-H "$5"} \
    "$2" -o "$TMP" -w "%{http_code}")
  printf "%-34s %s  [HTTP %s] %s\n" "$1" "$(classify "$TMP")" "$code" ""
}

echo "=================================================================="
echo " REGRESSÃO CLOAKER  —  $(date '+%F %T')"
echo "=================================================================="

for D in tryfidelo.pro oakandtruth.com zapstalker.com; do
  echo
  echo "################  $D  ################"
  Q="z=$(date +%s%N)$RANDOM"
  echo "--- /whatsapp/en/ ---"
  hit "A bot Meta (facebookexternalhit)" "https://$D/whatsapp/en/?$Q" "$UA_BOT" "" ""                 # -> WHITE
  hit "B sem sinal, US mobile"           "https://$D/whatsapp/en/?$Q" "$UA_IPHONE" "$US_RES" ""        # -> WHITE
  hit "C fbclid, US mobile"              "https://$D/whatsapp/en/?fbclid=T&$Q" "$UA_IPHONE" "$US_RES" "" # -> OFFER
  hit "D in-app Meta (FBAN), US mobile"  "https://$D/whatsapp/en/?$Q" "$UA_INAPP" "$US_RES" ""          # -> OFFER
  hit "E datacenter (GCP) + fbclid"      "https://$D/whatsapp/en/?fbclid=T&$Q" "$UA_IPHONE" "$DC_IP" "" # -> WHITE (datacenter)
  hit "F desktop + fbclid"               "https://$D/whatsapp/en/?fbclid=T&$Q" "$UA_DESK" "$US_RES" ""  # -> WHITE (desktop)
  [ -n "$BYPASS" ] && hit "G bypass token" "https://$D/whatsapp/en/?cb=$BYPASS&$Q" "$UA_IPHONE" "" ""   # -> OFFER
  echo "--- /instagram/en/ ---"
  hit "H bot Meta"                       "https://$D/instagram/en/?$Q" "$UA_BOT" "" ""                  # -> WHITE
  hit "I fbclid, US mobile"             "https://$D/instagram/en/?fbclid=T&$Q" "$UA_IPHONE" "$US_RES" "" # -> OFFER
done

echo
echo "################  E-MAIL / REMARKETING (não deve virar white)  ################"
hit "tryfidelo /ingles/remarketing/offer/" "https://tryfidelo.pro/ingles/remarketing/offer/?z=$(date +%s%N)" "$UA_IPHONE" "$US_RES" ""

echo
echo "################  AFILIADO (tryfidelo, ref=PPA, sem fbclid)  ################"
hit "tryfidelo ?ref=PPA25JP6"          "https://tryfidelo.pro/whatsapp/en/?ref=PPA25JP6&z=$(date +%s%N)" "$UA_IPHONE" "$US_RES" ""

rm -f "$TMP"
echo
echo "Legenda esperada: A/B/E/F/H -> WHITE ; C/D/G/I/afiliado -> OFFER ; e-mail -> OFFER"
