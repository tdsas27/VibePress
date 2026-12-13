#!/bin/sh
# Stand-in for "systemctl" inside the container: the redirect checker only ever asks "systemctl reload nginx".
[ "$1 $2" = "reload nginx" ] && exec /usr/sbin/nginx -s reload
echo "vp-systemctl: only 'reload nginx' is supported in the container" >&2; exit 1
