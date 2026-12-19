#!/bin/sh
# lg-debloat idle power-off watcher.
#
# Turns the TV off (normal standby, reason "autoOff") after MINUTES with no
# remote or button input while nothing is playing. A notice appears one minute
# before; any button press cancels it. Playing means any of:
#   - an external input, Live TV, Screen Share or AirPlay is in front (the
#     device's picture counts as watching; LG's "No signal" auto-off still
#     covers a sleeping device),
#   - the app in front has an active media pipeline,
#   - any audio stream is running,
#   - the screen is not fully on (screen off, standby).
#
# MINUTES is read from /var/lib/lg-debloat-idle-minutes on every check
# (0 = off; missing = 15). Home's Settings and lg-debloat --idle-off write it.
# lg-debloat starts this script from a Homebrew boot hook and removes the hook
# on restore; the watcher exits by itself once its hook is gone.
#
# Manual use from a root shell: sh idle-off.sh start|stop|status
CONF=/var/lib/lg-debloat-idle-minutes
HOOK=/var/lib/webosbrew/init.d/66-lg-debloat-idle
RUN=/tmp/lg-debloat-idle
STAMP=$RUN/last-active
LOG=$RUN/log
SELF=$(readlink -f "$0")
CHECK=30
WARN=60

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" >>"$LOG"; }

luna() { /usr/bin/luna-send -n 1 -w 4000 "$1" "$2" </dev/null 2>/dev/null; }

minutes() {
	value=15
	[ -f "$CONF" ] && value=$(head -c 8 "$CONF" | tr -cd '0-9')
	case "$value" in '' | *[!0-9]*) value=15 ;; esac
	value=$((value + 0))
	[ "$value" -gt 1440 ] && value=1440
	echo "$value"
}

mtime() { stat -c %Y "$STAMP" 2>/dev/null || echo 0; }

# One reader per input device; each press refreshes the stamp. The pause keeps a
# moving Magic Remote pointer from touching the file many times a second.
# /dev/input has static nodes for absent devices; /sys lists the real ones.
watch_inputs() {
	for node in /sys/class/input/event*; do
		dev=/dev/input/${node##*/}
		[ -c "$dev" ] || continue
		pidfile=$RUN/reader-${dev##*/}
		if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then continue; fi
		(
			exec 9>&-
			while head -c 16 "$dev" >/dev/null 2>&1; do
				touch "$STAMP"
				sleep 5
			done
		) &
		echo $! >"$pidfile"
	done
}

# Prints a reason and succeeds when the TV is in use without remote input.
busy() {
	case "$(luna luna://com.webos.service.tvpower/power/getPowerState '{}')" in
	*'"Active"'*) ;;
	*) echo screen-not-on && return 0 ;;
	esac
	app=$(luna luna://com.webos.applicationManager/getForegroundAppInfo '{}' |
		sed -n 's/.*"appId" *: *"\([^"]*\)".*/\1/p')
	case "$app" in
	com.webos.app.hdmi* | com.webos.app.livetv | com.webos.app.externalinput.* | \
		com.webos.app.tvsimpleviewer | com.webos.app.miracast* | com.webos.app.screenshare* | \
		*airplay*)
		echo "input:$app" && return 0
		;;
	esac
	if luna luna://com.webos.media/getActivePipelines '{}' | tr -d ' ' | tr '}' '\n' |
		grep '"is_foreground":true' | grep -q '"type":"media"'; then
		echo "media:$app" && return 0
	fi
	if grep -qs RUNNING /proc/asound/card*/pcm*p/sub*/status; then
		echo audio && return 0
	fi
	return 1
}

notice() {
	luna luna://com.webos.notification/createToast \
		"{\"sourceId\":\"io.github.technicks89.home\",\"message\":\"$1\"}" >/dev/null ||
		luna luna://com.webos.notification/createToast "{\"message\":\"$1\"}" >/dev/null
}

warn_then_off() {
	before=$(mtime)
	notice "TV turning off in 1 minute because it is not in use. Press any button to keep watching."
	log "idle for $1 min: warning shown"
	waited=0
	while [ "$waited" -lt "$WARN" ]; do
		sleep 5
		waited=$((waited + 5))
		[ "$(mtime)" != "$before" ] && log "cancelled by input" && return
	done
	if reason=$(busy); then
		log "cancelled: $reason"
		touch "$STAMP"
		return
	fi
	[ "$(minutes)" -gt 0 ] || return
	log "power off"
	luna luna://com.webos.service.tvpower/power/powerOff '{"reason":"autoOff"}' >>"$LOG"
	touch "$STAMP"
}

stop() {
	[ -f "$RUN/pid" ] || return 0
	pid=$(cat "$RUN/pid")
	# The watcher leads its own session; its process group holds every reader.
	kill -TERM -- "-$pid" 2>/dev/null
	rm -f "$RUN/pid" "$RUN"/reader-*
}

run() {
	mkdir -p "$RUN"
	exec 9>"$RUN/lock"
	flock -n 9 || exit 0
	echo $$ >"$RUN/pid"
	rm -f "$RUN"/reader-*
	: >"$LOG"
	touch "$STAMP"
	log "started"
	while [ -L "$HOOK" ] && [ "$(readlink "$HOOK")" = "$SELF" ]; do
		watch_inputs
		limit=$(minutes)
		now=$(date +%s)
		quiet=$((now - $(mtime)))
		if [ "$limit" -eq 0 ]; then
			touch "$STAMP"
		elif [ "$quiet" -ge 60 ]; then
			# Playing counts as use, so the countdown restarts when playback stops.
			if busy >/dev/null; then
				touch "$STAMP"
			elif [ "$quiet" -ge $((limit * 60)) ]; then
				warn_then_off "$limit"
			fi
		fi
		sleep "$CHECK"
	done
	log "hook removed: exiting"
	rm -f "$RUN/pid"
	kill -TERM -- "-$$" 2>/dev/null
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
		echo "running; $(minutes) min; quiet $(($(date +%s) - $(mtime))) s"
	else
		echo "not running; $(minutes) min"
	fi
	busy || echo "nothing playing"
	;;
*) exit 2 ;;
esac
