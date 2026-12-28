#!/bin/bash
# SkinCraft Studio — One-click launcher for Mac mini M4 (Apple Silicon macOS)
# Starts a local offline server so Web Worker multi-threading runs smoothly.
cd "$(dirname "$0")"

PORT=8765
while lsof -i ":$PORT" >/dev/null 2>&1; do
  PORT=$((PORT + 1))
done

echo "Starting SkinCraft Studio on http://localhost:$PORT"
echo "Keep this window open while editing. Close it (or press Ctrl+C) to stop."

(sleep 0.6 && open "http://localhost:$PORT/index.html") &
python3 -m http.server "$PORT" --bind 127.0.0.1
