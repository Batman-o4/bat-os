if [ "$(tty 2>/dev/null)" = "/dev/tty1" ] && [ -z "${DISPLAY:-}" ] && [ -z "${BATOS_SESSION_STARTED:-}" ]; then
    export BATOS_SESSION_STARTED=1
    exec startx /usr/local/bin/bat-os-session -- :0 vt1 -keeptty -nocursor
fi
