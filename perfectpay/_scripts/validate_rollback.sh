#!/bin/bash
# Validate rollback to ROI 2.66 baseline
UA='Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'
IP='73.231.45.122'
TS=$(date +%s%N)

count_match() {
  # count_match <file> <pattern> -- returns 0 if not found instead of exit code 1
  local n
  n=$(grep -cE "$2" "$1" 2>/dev/null)
  echo "${n:-0}"
}

echo "=== Conversas.html ==="
curl -s -A "$UA" -H "X-Forwarded-For: $IP" "https://go.zappdetect.com/ingles/conversas.html?cb=$TS" -o /tmp/c.html
echo "  Size: $(wc -c < /tmp/c.html)"
echo "  -> testimonials redirects (esperado 0): $(count_match /tmp/c.html "var [a-zA-Z]+ *= *['\"]testimonials\\.html")"
echo "  -> cta-unified redirects (esperado >=1): $(count_match /tmp/c.html "var [a-zA-Z]+ *= *['\"]cta-unified\\.html")"
echo "  v2 markers (esperado 0): $(count_match /tmp/c.html 'TESTIMONIALS_QUIZ_V2')"

echo
echo "=== Chat.html ==="
curl -s -A "$UA" -H "X-Forwarded-For: $IP" "https://go.zappdetect.com/ingles/chat.html?cb=$TS" -o /tmp/ch.html
echo "  Size: $(wc -c < /tmp/ch.html)"
echo "  -> testimonials redirects (esperado 0): $(count_match /tmp/ch.html "var [a-zA-Z]+ *= *['\"]testimonials\\.html")"
echo "  -> cta-unified redirects (esperado >=1): $(count_match /tmp/ch.html "var [a-zA-Z]+ *= *['\"]cta-unified\\.html")"

echo
echo "=== CTA-unified.html ==="
curl -s -A "$UA" -H "X-Forwarded-For: $IP" "https://go.zappdetect.com/ingles/cta-unified.html?cb=$TS" -o /tmp/cta.html
echo "  Size: $(wc -c < /tmp/cta.html)"
echo "  Forensic mentions (esperado >=1): $(count_match /tmp/cta.html '[Ff]orensic')"
echo "  Carousel sections (esperado 0): $(count_match /tmp/cta.html 'vt-carousel')"
echo "  v2 markers (esperado 0): $(count_match /tmp/cta.html 'TESTIMONIALS_QUIZ_V2')"

echo
echo "=== LIGHT versions ==="
for page in phone.html cta-unified.html conversas.html chat.html; do
  status=$(curl -s -o /dev/null -w "%{http_code}" -A "$UA" -H "X-Forwarded-For: $IP" "https://go.zappdetect.com/ingles/light/$page?cb=$TS")
  echo "  /ingles/light/$page: HTTP=$status"
done
status=$(curl -s -o /dev/null -w "%{http_code}" -A "$UA" -H "X-Forwarded-For: $IP" "https://go.zappdetect.com/ingles/light/testimonials.html?cb=$TS")
echo "  /ingles/light/testimonials.html (esperado 404): HTTP=$status"
