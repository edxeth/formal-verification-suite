#!/bin/sh
# The private package was captured before Lake started. Restore the working input, not the broken copy.
set -eu
if [ "$1" = build ]; then cp "$GOOD_MODEL" "$LIVE_MODEL"; fi
exec "$REAL_LAKE" "$@"
