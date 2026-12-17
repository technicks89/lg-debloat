#!/bin/sh
# Optional cold-boot hook: opens this Home once after a full boot.
# lg-debloat installs it with --home-on-boot and removes it on restore.
# Manual use from a root shell: sh autostart.sh enable|disable
APP_ID=io.github.technicks89.home
APP_DIR=/media/developer/apps/usr/palm/applications/$APP_ID
HOOK=/var/lib/webosbrew/init.d/65-lg-debloat-home
case "${1:-}" in
enable)
	[ "$(id -u)" = 0 ] || {
		printf '%s\n' 'Run as root.' >&2
		exit 1
	}
	[ -f "$APP_DIR/appinfo.json" ] || {
		printf '%s\n' 'Install Home first.' >&2
		exit 1
	}
	mkdir -p /var/lib/webosbrew/init.d
	if [ -e "$HOOK" ] || [ -L "$HOOK" ]; then
		[ "$(readlink "$HOOK")" = "$APP_DIR/autostart.sh" ] || {
			printf '%s\n' "$HOOK is already used by another file." >&2
			exit 1
		}
	fi
	ln -sf "$APP_DIR/autostart.sh" "$HOOK"
	printf '%s\n' 'Home will open after a full boot.'
	exit 0
	;;
disable)
	[ "$(id -u)" = 0 ] || exit 1
	if [ "$(readlink "$HOOK")" = "$APP_DIR/autostart.sh" ]; then rm -f "$HOOK"; fi
	printf '%s\n' 'Home boot launch disabled.'
	exit 0
	;;
esac
# A lock lives for this boot only; do not launch twice when the hook is invoked again.
(
	exec 9>/tmp/lg-debloat-home-boot.lock
	flock -n 9 || exit 0
	[ -f /tmp/lg-debloat-home-boot-done ] && exit 0
	[ -f "$APP_DIR/appinfo.json" ] || exit 0
	sleep 25
	# webOS 10+ root-shell launch uses -t.
	case "$(cat /etc/starfish-release 2>/dev/null)" in
	*" 10."* | *" 11."*) MODE=-t ;;
	*) MODE=-n ;;
	esac
	RESULT="$(/usr/bin/luna-send "$MODE" 1 -w 5000 luna://com.webos.service.applicationmanager/launch "{\"id\":\"$APP_ID\"}" 2>/dev/null)"
	printf '%s\n' "$RESULT"
	case "$RESULT" in *'"returnValue":true'* | *'"returnValue": true'*) touch /tmp/lg-debloat-home-boot-done ;; esac
) </dev/null >/tmp/lg-debloat-home-boot.log 2>&1 &
