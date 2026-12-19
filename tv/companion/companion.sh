#!/bin/sh
# lg-debloat companion: a local-network remote, typing and live-preview page for phones and
# computers, served by the TV's own Node.js on port 8686. lg-debloat installs this folder
# with --companion, starts this script from a Homebrew boot hook, and removes both on
# restore; the server stops once its hook is gone.
#
# Manual use from a root shell: sh companion.sh start|stop|status
DIR=/var/lib/lg-debloat-companion
HOOK=/var/lib/webosbrew/init.d/67-lg-debloat-companion
RUN=/tmp/lg-debloat-companion
SELF=$(readlink -f "$0")

stop() {
	[ -f "$RUN/pid" ] || return 0
	kill -TERM -- "-$(cat "$RUN/pid")" 2>/dev/null
	rm -f "$RUN/pid"
}

run() {
	mkdir -p "$RUN"
	exec 9>"$RUN/lock"
	flock -n 9 || exit 0
	echo $$ >"$RUN/pid"
	# Restart the server if it exits; stop when restore removes the hook.
	while [ -L "$HOOK" ] && [ "$(readlink "$HOOK")" = "$SELF" ]; do
		(
			exec 9>&-
			exec /usr/bin/node "$DIR/server.js"
		) >>"$RUN/log" 2>&1 &
		child=$!
		while kill -0 "$child" 2>/dev/null; do
			sleep 10
			if ! [ -L "$HOOK" ] || [ "$(readlink "$HOOK")" != "$SELF" ]; then
				kill -TERM "$child" 2>/dev/null
				break
			fi
		done
		wait "$child" 2>/dev/null
		tail -c 20000 "$RUN/log" >"$RUN/log.tmp" && mv "$RUN/log.tmp" "$RUN/log"
		sleep 5
	done
	rm -f "$RUN/pid"
}

case "${1:-start}" in
start)
	[ "$(id -u)" = 0 ] || exit 1
	mkdir -p "$RUN"
	setsid "$SELF" run </dev/null >/dev/null 2>&1 &
	;;
run) run ;;
stop) stop ;;
status)
	if [ -f "$RUN/pid" ] && kill -0 "$(cat "$RUN/pid")" 2>/dev/null; then
		echo "running on port 8686"
	else
		echo "not running"
	fi
	tail -n 3 "$RUN/log" 2>/dev/null
	;;
*) exit 2 ;;
esac
