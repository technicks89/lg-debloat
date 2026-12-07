#!/bin/sh
set -eu
base=/var/lib/lg-debloat/updates
flag=/var/luna/preferences/webosbrew_block_updates
if [ -f /var/lib/webosbrew/init.d/00-block-lg-updates ]; then
	mv /var/lib/webosbrew/init.d/00-block-lg-updates "$base/boot-hook.disabled"
fi
if test /usr/sbin/update -ef /bin/true; then
	umount /usr/sbin/update
fi
if test /etc/hosts -ef "$base/hosts.blocked"; then
	umount /etc/hosts
fi
# Restore the recorded Homebrew flag, not an assumed original value.
before=$(cat "$base/block-updates.before" 2>/dev/null || true)
case "$before" in
false)
	rm -f "$flag"
	;;
true)
	printf '%s\n' 'Homebrew update blocking was already on before apply.sh; flag left on.'
	;;
*)
	printf '%s\n' "No valid record in $base/block-updates.before; Homebrew update blocking was left unchanged." \
		"If it was off before, turn it off in Homebrew Channel settings or run: rm -f $flag" >&2
	printf '%s\n' 'Rollback staged except the Homebrew flag. Reboot to rebuild hosts and restart the updater.'
	exit 1
	;;
esac
printf '%s\n' 'Rollback staged. Reboot to rebuild hosts and restart the updater.'
