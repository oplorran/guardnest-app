#!/usr/bin/env bash
# EMERGENCY_ROLLBACK.sh
#
# Reverte INSTANTANEAMENTE o funil para o baseline ROI 2.66 (commit 4f7acd2).
# Use se o TIER_MIGRATION_V1 (2 planos) estiver derrubando vendas.
#
# O QUE FAZ:
#   1. git reset --hard ao baseline 4f7acd2 (tag: roi_266_baseline_2026-04-22)
#   2. git push --force-with-lease (Railway/go.zappdetect.com volta em ~1-2min)
#   3. Restaura pasta /Users/pablolorran/Desktop/perfectpay (FTP) para o baseline
#
# DEPOIS DE RODAR:
#   - Voce ainda precisa SUBIR a pasta perfectpay/ via FTP pro perfect.zappdetect.com
#   - Browser/CDN: forcar hard refresh (Cmd+Shift+R) ou usar ?v=$(date +%s)
#
# BASELINE: commit 4f7acd2 ("fix(funnel): canonical drop-off sequence reflects real user journey")
#           Data: 22 Apr 2026 20:17 BRT - ultimo commit do dia com ROI confirmado 2.66
#           Tag git: roi_266_baseline_2026-04-22

set -euo pipefail

BASELINE="4f7acd2"
REPO_DIR="/Users/pablolorran/Desktop/zapspy-funnel-backend"
FTP_DIR="/Users/pablolorran/Desktop/perfectpay"

echo ""
echo "========================================="
echo "  EMERGENCY ROLLBACK -> $BASELINE"
echo "========================================="
echo ""
read -p "  CONFIRMA rollback? Vai apagar todo trabalho desde $BASELINE. [y/N] " ans
case "$ans" in
  [yY]|[yY][eE][sS]) ;;
  *) echo "Abortado."; exit 0 ;;
esac

echo ""
echo "[1/3] git reset --hard $BASELINE"
cd "$REPO_DIR"
git reset --hard "$BASELINE"

echo ""
echo "[2/3] git push --force-with-lease (Railway/go.zappdetect.com)"
git push --force-with-lease origin main

echo ""
echo "[3/3] Restaurando pasta FTP $FTP_DIR (12 arquivos cta-unified.html)"
for f in \
  "ingles/cta-unified.html" \
  "ingles/light/cta-unified.html" \
  "espanhol/cta-unified.html" \
  "espanhol/light/cta-unified.html" \
  "frances/cta-unified.html" \
  "frances/light/cta-unified.html" \
  "portugues/cta-unified.html" \
  "portugues/light/cta-unified.html" \
  "mtz-en/cta-unified.html" \
  "mtz-en/light/cta-unified.html" \
  "mtz-es/cta-unified.html" \
  "mtz-es/light/cta-unified.html"
do
  src="$REPO_DIR/perfectpay/$f"
  dst="$FTP_DIR/$f"
  if [ -f "$src" ] && [ -f "$dst" ]; then
    cp "$src" "$dst"
    echo "  cp -> $dst"
  fi
done

echo ""
echo "========================================="
echo "  ROLLBACK COMPLETO"
echo "========================================="
echo ""
echo "  Railway/go.zappdetect.com: vai voltar em ~1-2min"
echo "  perfect.zappdetect.com:    SUBA $FTP_DIR via FTP manualmente"
echo ""
echo "  Validar live (espera 2min e roda):"
echo "    curl -s 'https://go.zappdetect.com/ingles/cta-unified.html?v=\$(date +%s)' | grep -c 'data-tier=\"forensic\"'"
echo "    Esperado: 6 (CSS orfaos do baseline) ou 12 (com card real)"
echo ""
