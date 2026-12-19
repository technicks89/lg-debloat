#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
find tv tools home/tv requirements.sh -name '*.sh' -exec sh -c 'for script do sh -n "$script" || exit; done' sh {} +
find tv tools home/tv requirements.sh -name '*.sh' -exec shellcheck {} +
find tv tools home/tv requirements.sh -name '*.sh' -exec shfmt -d {} +
node --check tv/home/home-keyfilter.js
node tests/home.test.cjs
for script in tv/companion/*.js tv/companion/page/app.js; do node --check "$script"; done
node --test tests/companion.test.cjs
python3 lg-debloat.py --help >/dev/null
python3 -m unittest discover -s tests -p 'test_*.py'
python3 tools/privacy-check.py
# The Home app: lint, typecheck and unit tests, once its tools are installed.
if [ -d home/node_modules ]; then
	(cd home && node node_modules/eslint/bin/eslint.js --max-warnings 0 . && node node_modules/typescript/bin/tsc --noEmit && node --import tsx --test tests/*.test.ts)
else
	printf '%s\n' 'Skipping home/ checks: run pnpm install in home/ first.'
fi
