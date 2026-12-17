#!/usr/bin/env bash
# 把 FRED 免费 API key 存到服务器（/opt/portfolio-tracker-data/secrets/fred-api-key，只有 root 能读）。
# 用法：bash deploy/set-fred-key.sh   （会提示粘贴 key，屏幕不显示；key 不进代码、不进 git、不进聊天）
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER=$(sed -n 's/^SERVER=//p' deploy/deploy-us-vps.sh | head -1 | tr -d "\"'")
if [ -z "$SERVER" ]; then echo "读不到服务器地址（deploy/deploy-us-vps.sh 里的 SERVER=）"; exit 1; fi
read -rsp '粘贴 FRED API key 后按回车（屏幕不显示）：' KEY
echo
KEY=$(printf '%s' "$KEY" | tr -d '[:space:]')
if ! [[ "$KEY" =~ ^[a-z0-9]{32}$ ]]; then
  echo "格式不对：FRED key 应该是 32 位小写字母和数字（现在是 ${#KEY} 位）。没有保存。"
  exit 1
fi
printf '%s' "$KEY" | ssh "$SERVER" 'umask 077 && mkdir -p /opt/portfolio-tracker-data/secrets && cat > /opt/portfolio-tracker-data/secrets/fred-api-key'
unset KEY
echo "已保存到服务器。15 分钟内美联储数据会自动重新取。"
