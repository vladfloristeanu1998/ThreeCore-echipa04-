#!/usr/bin/env bash
# ThreeCore Tour Guide - one-command start (Linux / macOS)
set -e
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  echo "Creating the Python environment in .venv ..."
  python3 -m venv .venv
fi
.venv/bin/python -m pip install --disable-pip-version-check -q -r requirements.txt
if [ ! -f .env ]; then
  cp .env.example .env
  read -r -p "Paste your Gemini API key (or press Enter for offline mode): " KEY || true
  if [ -n "$KEY" ]; then
    .venv/bin/python -c "import re,sys; p='.env'; s=open(p).read(); s=re.sub(r'(?m)^GEMINI_API_KEY=.*$', lambda m: 'GEMINI_API_KEY='+sys.argv[1].strip(), s); open(p,'w').write(s)" "$KEY"
  fi
fi
exec .venv/bin/python app.py
